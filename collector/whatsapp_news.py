#!/usr/bin/env python3
"""Coletor de notícias do WhatsApp → DIVYVAL (/api/news-ingest).

Lê, em modo SOMENTE LEITURA, o banco local do WhatsApp Desktop para macOS (ChatStorage.sqlite),
filtra UM grupo e envia as mensagens recentes para o app. Nada se conecta ao WhatsApp: é só um
arquivo no disco, então não há risco para a conta. Só biblioteca padrão do Python.

Idempotente: cada execução reenvia a janela dos últimos N dias e o servidor faz upsert por
(source, ext_id) — rodar duas vezes não duplica, e mensagem editada é atualizada.

Uso:
  python3 collector/whatsapp_news.py --list-groups        # descobre o nome/JID do grupo
  python3 collector/whatsapp_news.py --dry-run            # mostra o que enviaria
  python3 collector/whatsapp_news.py                      # envia os últimos 3 dias

O servidor só guarda os últimos 3 dias (o que passar disso é ignorado/apagado, salvo o que foi
marcado com estrela). PDFs e outros documentos do grupo são enviados junto, até max_file_mb cada
(padrão 40); o servidor recusa o que estouraria o orçamento do storage (850 MB do 1 GB gratuito).

Config em collector/config.local.json (fora do git) — veja config.example.json.
O esquema do banco não é documentado pelo WhatsApp: se uma atualização do app renomear colunas,
é aqui (SQL abaixo) que se ajusta.
"""
import argparse
import base64
import json
import mimetypes
import re
import sqlite3
import subprocess
import tempfile
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import dedupe

HERE = Path(__file__).resolve().parent
WA_DIR = Path.home() / "Library/Group Containers/group.net.whatsapp.WhatsApp.shared"
DB_PATH = WA_DIR / "ChatStorage.sqlite"
MEDIA_ROOT = WA_DIR / "Message"     # ZMEDIALOCALPATH é relativo a esta pasta ("Media/<jid>/…")
APPLE_EPOCH = 978307200          # ZMESSAGEDATE conta segundos desde 2001-01-01 UTC
# ZMESSAGETYPE: 0 texto · 1 imagem · 2 vídeo · 3 áudio · 7 link com prévia · 8 documento
# (os demais — 6/10/12/14 — são avisos do sistema e mensagens apagadas, sem conteúdo)
KIND = {0: "text", 1: "image", 2: "video", 3: "audio", 7: "link", 8: "doc"}
URL_RE = re.compile(r"https?://[^\s<>\"']+")
TITLE_MAX = 160


def connect():
    if not DB_PATH.exists():
        sys.exit(f"Banco do WhatsApp Desktop não encontrado em:\n  {DB_PATH}")
    uri = "file:" + urllib.parse.quote(str(DB_PATH)) + "?mode=ro"
    return sqlite3.connect(uri, uri=True, timeout=15)


def load_config():
    p = HERE / "config.local.json"
    if not p.exists():
        sys.exit(f"Crie {p} a partir de config.example.json.")
    cfg = json.loads(p.read_text(encoding="utf-8"))
    u = urllib.parse.urlsplit(cfg.get("api_url", ""))
    local = u.hostname in ("localhost", "127.0.0.1", "::1")
    # a senha do app vai em Basic Auth: nunca em texto claro pela rede (http só no dev local)
    if u.scheme != "https" and not (u.scheme == "http" and local):
        sys.exit("api_url precisa ser https:// (http:// só para localhost).")
    if not cfg.get("password") and not local:
        cfg["password"] = keychain_password()
    return cfg


KEYCHAIN_SERVICE = "divyval-news-collector"


def keychain_password():
    """Senha do app guardada no Keychain do macOS (não em arquivo). Para gravar, uma vez:
         security add-generic-password -U -s divyval-news-collector -a divyval -w
       (o comando pergunta a senha sem mostrá-la)."""
    r = subprocess.run(["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
                       capture_output=True, text=True, timeout=30)
    if r.returncode != 0 or not r.stdout.strip():
        sys.exit("Senha do app não encontrada no Keychain. Grave com:\n"
                 f"  security add-generic-password -U -s {KEYCHAIN_SERVICE} -a divyval -w")
    return r.stdout.strip()


def local_file(rel):
    """Caminho do arquivo de mídia, garantidamente DENTRO da pasta de mídia do WhatsApp. O caminho vem do
    banco (dado não confiável): sem esta checagem, um valor como "../../.ssh/id_rsa" faria o coletor
    enviar um arquivo qualquer do disco para o servidor."""
    if not rel:
        return None
    try:
        f = (MEDIA_ROOT / rel).resolve()
        f.relative_to(MEDIA_ROOT.resolve())
    except (ValueError, OSError):
        return None
    return f if f.is_file() else None


def clean_title(s):
    s = s.replace("*", "")                         # negrito do WhatsApp (pode fechar no meio da linha)
    s = re.sub(r"^[_~+\s]+|[_~\s]+$", "", s)      # itálico/tachado nas pontas e o prefixo "++ "
    return re.sub(r"\s+", " ", s)


def split_title(text, preview_title):
    """Devolve (titulo, corpo). A 1ª linha vira título quando é curta (manchete); senão usa o
    título da prévia do link, e por último um recorte do começo do texto."""
    text = (text or "").strip()
    lines = text.split("\n")
    first = lines[0].strip() if lines else ""
    if first and len(first) <= TITLE_MAX and not URL_RE.fullmatch(first):
        t = clean_title(first)
        if t:
            return t, "\n".join(lines[1:]).strip()
    if preview_title:
        return clean_title(preview_title), text
    if first:
        t = clean_title(first)
        return (t[:110].rstrip() + "…") if len(t) > 110 else t, text
    return None, text


def fetch_items(con, jid, since_apple, source):
    rows = con.execute(
        """
        SELECT m.ZSTANZAID, m.ZMESSAGETYPE, m.ZMESSAGEDATE, m.ZTEXT, i.ZTITLE,
               i.ZAUTHORNAME, i.ZMEDIALOCALPATH, i.ZFILESIZE, i.ZMOVIEDURATION
        FROM ZWAMESSAGE m
        JOIN ZWACHATSESSION s ON s.Z_PK = m.ZCHATSESSION
        LEFT JOIN ZWAMEDIAITEM i ON i.Z_PK = m.ZMEDIAITEM
        WHERE s.ZCONTACTJID = ? AND m.ZMESSAGEDATE >= ? AND m.ZMESSAGETYPE IN (0, 1, 2, 3, 7, 8)
          AND m.ZSTANZAID IS NOT NULL
        ORDER BY m.ZMESSAGEDATE
        """,
        (jid, since_apple),
    ).fetchall()
    items = []
    for stanza, mtype, mdate, text, media_title, fname, lpath, fsize, dur in rows:
        kind = KIND[mtype]
        extra = {}
        if kind in ("image", "video", "audio"):   # mídia: a legenda é o texto; o arquivo vai junto
            text, media_title = media_title or text, None
            extra = {"file_size": fsize, "_path": lpath, "_name": kind}
        if kind in ("image", "video", "audio") and not (text or "").strip():
            # sem legenda: a mídia é o conteúdo (não se omite nada do grupo). Áudio/vídeo levam a duração.
            title, body = (None if kind == "image" else f"{'Áudio' if kind == 'audio' else 'Vídeo'} · {int(dur or 0) // 60}:{int(dur or 0) % 60:02d}"), None
            extra["_bare"] = True           # sem legenda: o dedupe compara pelo arquivo
        elif kind == "doc":
            # o nome original do arquivo fica em ZAUTHORNAME (às vezes em ZTEXT); o do disco é um UUID
            name = (fname or text or media_title or "").strip()
            title = clean_title(re.sub(r"\.[A-Za-z0-9]{2,5}$", "", name).replace("_", " ")) or "Documento"
            body = None
            extra = {"file_size": fsize, "_path": lpath, "_name": name}
        else:
            if not (text or "").strip():
                continue
            title, body = split_title(text, media_title if kind == "link" else None)
        m = URL_RE.search(text or "")
        items.append({
            "source": source,
            "ext_id": stanza,
            "kind": kind,
            "published_at": datetime.fromtimestamp(mdate + APPLE_EPOCH, timezone.utc).isoformat(),
            "title": title,
            "body": body or None,
            "url": m.group(0).rstrip(".,;)") if m else None,
            **extra,
        })
    return items


def call(cfg, method, path, data, ctype, timeout=60):
    req = urllib.request.Request(
        cfg["api_url"].rstrip("/") + path, data=data, method=method,
        headers={"content-type": ctype, "user-agent": "divyval-news-collector"},
    )
    if cfg.get("password"):
        req.add_header("authorization", "Basic " + base64.b64encode((":" + cfg["password"]).encode()).decode())
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def post(cfg, items):
    # chaves com "_" (caminho local do arquivo) são só do coletor: não vão para o servidor
    clean = [{k: v for k, v in it.items() if not k.startswith("_")} for it in items]
    return call(cfg, "POST", "/api/news-ingest", json.dumps({"items": clean}).encode("utf-8"), "application/json")


def upload_files(cfg, items, need):
    """Envia os documentos que o servidor disse não ter ainda (need_file), até max_file_mb cada."""
    by_ext = {it["ext_id"]: it for it in items}
    limit = float(cfg.get("max_file_mb", 40)) * 1024 * 1024
    ok = big = missing = failed = full = 0
    # do menor p/ o maior: se o orçamento do servidor acabar, ficam de fora os mais pesados
    need = sorted(need, key=lambda n: (by_ext.get(n["ext_id"]) or {}).get("file_size") or 0)
    for n in need:
        it = by_ext.get(n["ext_id"])
        if full:                             # servidor já avisou que o espaço acabou: não adianta insistir
            full += 1
            continue
        f = local_file(it.get("_path")) if it else None
        if not f:                            # ainda não baixado pelo WhatsApp Desktop (ou caminho inválido)
            missing += 1
            continue
        if f.stat().st_size > limit:
            big += 1
            continue
        ctype = mimetypes.guess_type(it.get("_name") or f.name)[0] or mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        try:
            data = to_m4a(f) if it["kind"] == "audio" else None
            call(cfg, "PUT", f"/api/news-file/{n['id']}", data or f.read_bytes(), ctype, timeout=300)
            ok += 1
        except urllib.error.HTTPError as e:
            if e.code == 507:                # orçamento de armazenamento do servidor esgotado
                full += 1
            else:
                failed += 1
                print(f"  falhou o envio de {it['title'][:60]}: {e}")
        except Exception as e:               # um arquivo com problema não derruba os outros; a próxima execução tenta de novo
            failed += 1
            print(f"  falhou o envio de {it['title'][:60]}: {e}")
    print(f"arquivos: {ok} enviados · {big} acima de {cfg.get('max_file_mb', 40)} MB · {missing} sem arquivo local · {failed} com erro"
          + (f" · {full} sem espaço no servidor" if full else ""))
    return ok


def to_m4a(f):
    """Áudio do WhatsApp é Ogg Opus, que o Safari/iPhone não toca em versões antigas → converte p/ M4A (AAC)
    com o afconvert do macOS. Se a conversão falhar, devolve None e o original é enviado como está."""
    try:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "a.m4a"
            subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", "40000", str(f), str(out)],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120, check=True)
            return out.read_bytes()
    except Exception:
        return None


def make_thumb(pdf, tmp):
    """JPEG da 1ª página via Quick Look (qlmanage) + sips — ferramentas do próprio macOS."""
    subprocess.run(["qlmanage", "-t", "-s", "640", "-o", tmp, str(pdf)],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=40, check=True)
    png = Path(tmp) / (pdf.name + ".png")
    if not png.is_file():
        return None
    jpg = Path(tmp) / (pdf.name + ".jpg")
    subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "70", str(png), "--out", str(jpg)],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=40, check=True)
    data = jpg.read_bytes()
    png.unlink()
    jpg.unlink()
    return data


def upload_thumbs(cfg, items, need):
    """Capa (1ª página) dos documentos que o servidor ainda não tem (need_thumb) — vale também p/ os
    arquivos grandes demais para subir: a capa é leve."""
    by_ext = {it["ext_id"]: it for it in items}
    ok = failed = 0
    with tempfile.TemporaryDirectory() as tmp:
        for n in need:
            it = by_ext.get(n["ext_id"])
            f = local_file(it.get("_path")) if it else None
            if not f:
                continue
            try:
                data = make_thumb(f, tmp)
                if data:
                    call(cfg, "PUT", f"/api/news-file/{n['id']}?thumb=1", data, "image/jpeg")
                    ok += 1
            except Exception:                # sem capa o card mostra um marcador; tenta de novo na próxima
                failed += 1
    print(f"capas: {ok} enviadas · {failed} com erro")


def group_signature(cfg):
    """Impressão digital barata do grupo: (id e data da mensagem mais recente, nº de mídias já baixadas entre
    as 300 últimas). O agente compara com a da última coleta para saber se chegou algo — uma consulta local
    de ~0,1 s, sem falar com o servidor. As mídias baixadas entram porque o arquivo de um PDF pode terminar
    de baixar depois que a mensagem já apareceu. De propósito NÃO usa janela de tempo: uma janela desliza, e
    cada mensagem antiga que saísse dela mudaria a assinatura e dispararia uma coleta à toa."""
    con = connect()
    try:
        return con.execute(
            """SELECT max(Z_PK), max(ZMESSAGEDATE), count(ZMEDIALOCALPATH) FROM (
                 SELECT m.Z_PK, m.ZMESSAGEDATE, i.ZMEDIALOCALPATH
                 FROM ZWAMESSAGE m JOIN ZWACHATSESSION s ON s.Z_PK = m.ZCHATSESSION
                 LEFT JOIN ZWAMEDIAITEM i ON i.Z_PK = m.ZMEDIAITEM
                 WHERE s.ZCONTACTJID = ? AND m.ZMESSAGETYPE IN (0, 1, 2, 3, 7, 8)
                 ORDER BY m.ZMESSAGEDATE DESC LIMIT 300)""",
            (cfg["group_jid"],),
        ).fetchone()
    finally:
        con.close()


def collect(cfg, days=3, on_phase=None):
    """Uma coleta completa: lê o banco, envia os itens e depois arquivos e capas. Devolve um resumo
    só com números. `on_phase("files")` avisa quando o texto já está no servidor (o agente usa isso
    para a página recarregar a lista sem esperar o upload dos PDFs)."""
    con = connect()
    try:
        now_apple = datetime.now(timezone.utc).timestamp() - APPLE_EPOCH
        items = fetch_items(con, cfg["group_jid"], now_apple - days * 86400, cfg.get("source", "whatsapp"))
    finally:
        con.close()
    dedupe.assign_groups(items)          # marca as versões repetidas da mesma notícia (nada é descartado)
    sent, need, need_t = 0, [], []
    for i in range(0, len(items), 200):
        r = post(cfg, items[i:i + 200])
        sent += r.get("received", 0)
        need += r.get("need_file", [])
        need_t += r.get("need_thumb", [])
    print(f"enviados: {sent} → {cfg['api_url']}")
    if on_phase:
        on_phase("files")
    files = upload_files(cfg, items, need) if need else 0
    if need_t:
        upload_thumbs(cfg, items, need_t)
    return {"items": sent, "files": files}


def main():
    ap = argparse.ArgumentParser(description="WhatsApp Desktop (local, só leitura) → DIVYVAL notícias")
    ap.add_argument("--list-groups", action="store_true", help="lista os grupos mais ativos (30 dias) e sai")
    ap.add_argument("--days", type=float, default=3, help="janela a reenviar, em dias (padrão 3)")
    ap.add_argument("--dry-run", action="store_true", help="não envia; mostra um resumo")
    a = ap.parse_args()

    con = connect()
    now_apple = datetime.now(timezone.utc).timestamp() - APPLE_EPOCH

    if a.list_groups:
        for name, jid, n, avg in con.execute(
            """SELECT s.ZPARTNERNAME, s.ZCONTACTJID, count(*), round(avg(length(m.ZTEXT)))
               FROM ZWACHATSESSION s JOIN ZWAMESSAGE m ON m.ZCHATSESSION = s.Z_PK
               WHERE s.ZCONTACTJID LIKE '%@g.us' AND m.ZMESSAGEDATE > ?
               GROUP BY s.Z_PK ORDER BY 3 DESC LIMIT 25""",
            (now_apple - 30 * 86400,),
        ):
            print(f"{n:>6} msgs · texto médio {int(avg or 0):>5} · {jid} · {name}")
        return

    cfg = load_config()
    items = fetch_items(con, cfg["group_jid"], now_apple - a.days * 86400, cfg.get("source", "whatsapp"))
    kinds = {}
    for it in items:
        kinds[it["kind"]] = kinds.get(it["kind"], 0) + 1
    print(f"{len(items)} itens nos últimos {a.days:g} dias: {kinds}")
    if a.dry_run:
        for it in items[-8:]:
            print(f"  {it['published_at'][:16]} [{it['kind']}] {(it['title'] or '')[:90]}")
        return
    con.close()
    collect(cfg, a.days)


if __name__ == "__main__":
    main()
