#!/usr/bin/env python3
"""Agente local do coletor de notícias — fica parado no Mac e roda a coleta quando:
  · a página do DIVYVAL pede (botão "Atualizar" / ao abrir a aba Notícias), ou
  · passou `interval_min` (padrão 60) desde a última coleta (para o celular não ficar defasado).
Por decisão do usuário NÃO há coleta automática mais frequente que isso (ele não quer nada pesando no Mac).
Existe um modo opcional, DESLIGADO por padrão: `watch_sec` > 0 no config faz o agente conferir o banco local
nesse intervalo e coletar quando chega mensagem nova.

Superfície de ataque — é um servidor HTTP na máquina do usuário, então é mínimo de propósito:
  · escuta SÓ em 127.0.0.1 (nunca na rede);
  · duas rotas: POST /refresh (dispara a coleta) e GET /status (só números e horários);
  · NENHUMA rota recebe dado: o corpo da requisição é ignorado, não há parâmetros. O máximo que um
    chamador consegue é "rode a coleta de sempre" — e nem isso mais que 1× por minuto;
  · a resposta nunca contém conteúdo de mensagem, caminho de arquivo, config ou senha;
  · `Origin` precisa estar na lista permitida (config `allowed_origins`): um site qualquer aberto no
    navegador NÃO consegue chamar (o navegador envia o Origin real e não deixa a página forjá-lo);
  · `Host` precisa ser 127.0.0.1/localhost na porta do agente (barra DNS rebinding);
  · requisição sem `Origin` (curl, outro programa local) é recusada no POST.
A senha do app fica no Keychain (ver whatsapp_news.keychain_password), lida só na hora de enviar.

Rodar à mão:  python3 collector/agent.py        (instalar como serviço: collector/install.sh)
"""
import json
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import whatsapp_news as wn

MIN_GAP = 60                      # segundos entre o fim de uma coleta e o início da próxima
DEFAULT_ORIGINS = ["https://divyval.pages.dev", "http://localhost:8788", "http://127.0.0.1:8788"]

cfg = wn.load_config()
PORT = int(cfg.get("agent_port", 8791))
ORIGINS = set(cfg.get("allowed_origins", DEFAULT_ORIGINS))
INTERVAL = max(5, float(cfg.get("interval_min", 60))) * 60
WATCH = float(cfg.get("watch_sec", 0))                 # 0 = desligado (padrão): só botão e coleta de hora em hora
WATCH = max(20, WATCH) if WATCH > 0 else 0
HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}

lock = threading.Lock()
state = {"running": False, "phase": None, "started": 0.0, "ended": 0.0, "last": None, "sig": None}   # last: {at, ok, items, files}


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def run_collect():
    try:
        c = wn.load_config()
        sig = wn.group_signature(c)       # tirada ANTES de coletar: o que chegar durante a coleta dispara outra
        r = wn.collect(c, on_phase=lambda p: state.__setitem__("phase", p))
        state["sig"] = sig
        last = {"at": now_iso(), "ok": True, "items": r["items"], "files": r["files"]}
    except BaseException as e:    # inclui o sys.exit() do coletor (config/banco/senha ausentes)
        print(f"coleta falhou: {type(e).__name__}: {e}", file=sys.stderr)
        last = {"at": now_iso(), "ok": False}          # o motivo fica só no log local, não vai p/ a página
    with lock:
        state.update(running=False, phase=None, last=last, ended=time.time())


def trigger():
    """Dispara uma coleta em segundo plano, se não houver uma rodando nem uma recém-terminada."""
    with lock:
        if state["running"]:
            return "running"
        if time.time() - state["ended"] < MIN_GAP:      # conta do FIM da última (uma coleta pode levar minutos)
            return "recent"
        state.update(running=True, phase="items", started=time.time())
    threading.Thread(target=run_collect, daemon=True).start()
    return "started"


def public_state():
    with lock:
        return {"running": state["running"], "phase": state["phase"], "last": state["last"]}


class Handler(BaseHTTPRequestHandler):
    server_version = "divyval-news-agent"
    sys_version = ""

    def log_message(self, *a):    # sem log por requisição
        pass

    def allowed(self):
        """(ok, origin) — Host local e Origin na lista. Sem Origin só passa em GET."""
        if self.headers.get("Host", "") not in HOSTS:
            return False, None
        origin = self.headers.get("Origin")
        if origin is None:
            return self.command == "GET", None
        return origin in ORIGINS, origin

    def reply(self, code, body=None, origin=None):
        data = json.dumps(body).encode() if body is not None else b""
        self.send_response(code)
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):         # preflight (CORS + Private/Local Network Access do Chrome)
        ok, origin = self.allowed()
        if not ok or not origin or self.path not in ("/refresh", "/status"):
            return self.reply(403)
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        ok, origin = self.allowed()
        if not ok or self.path != "/status":
            return self.reply(403 if not ok else 404)
        self.reply(200, public_state(), origin)

    def do_POST(self):
        ok, origin = self.allowed()
        if not ok or self.path != "/refresh":
            return self.reply(403 if not ok else 404)
        result = trigger()        # o corpo da requisição nunca é lido
        self.reply(200, {"result": result, **public_state()}, origin)


def scheduler():
    """Coleta quando chega mensagem nova no grupo (compara a impressão digital do banco local com a da
    última coleta) e, de qualquer forma, a cada INTERVAL. Usa relógio de parede (não monotônico): ao
    acordar do repouso, o atraso conta."""
    while True:
        due = time.time() - state["started"] >= INTERVAL
        if WATCH and not due and not state["running"]:
            try:
                due = wn.group_signature(cfg) != state["sig"]
            except BaseException:         # banco indisponível agora: a coleta periódica cobre
                pass
        if due:
            trigger()
        time.sleep(WATCH or 60)


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)     # loopback apenas
    threading.Thread(target=scheduler, daemon=True).start()
    print(f"agente de notícias em http://127.0.0.1:{PORT} · origens: {sorted(ORIGINS)} · "
          f"coleta a cada {INTERVAL / 60:g} min" + (f" · olha o grupo a cada {WATCH:g} s" if WATCH else ""))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
