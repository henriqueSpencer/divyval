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
  python3 collector/whatsapp_news.py --days 45            # carga inicial

Config em collector/config.local.json (fora do git) — veja config.example.json.
O esquema do banco não é documentado pelo WhatsApp: se uma atualização do app renomear colunas,
é aqui (SQL abaixo) que se ajusta.
"""
import argparse
import base64
import json
import re
import sqlite3
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
DB_PATH = Path.home() / "Library/Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite"
APPLE_EPOCH = 978307200          # ZMESSAGEDATE conta segundos desde 2001-01-01 UTC
# ZMESSAGETYPE: 0 texto · 1 imagem · 7 link com prévia · 8 documento (os demais são ignorados)
KIND = {0: "text", 1: "image", 7: "link", 8: "doc"}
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
    return json.loads(p.read_text(encoding="utf-8"))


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
        SELECT m.ZSTANZAID, m.ZMESSAGETYPE, m.ZMESSAGEDATE, m.ZTEXT, i.ZTITLE
        FROM ZWAMESSAGE m
        JOIN ZWACHATSESSION s ON s.Z_PK = m.ZCHATSESSION
        LEFT JOIN ZWAMEDIAITEM i ON i.Z_PK = m.ZMEDIAITEM
        WHERE s.ZCONTACTJID = ? AND m.ZMESSAGEDATE >= ? AND m.ZMESSAGETYPE IN (0, 1, 7, 8)
          AND m.ZSTANZAID IS NOT NULL
        ORDER BY m.ZMESSAGEDATE
        """,
        (jid, since_apple),
    ).fetchall()
    items = []
    for stanza, mtype, mdate, text, media_title in rows:
        kind = KIND[mtype]
        if kind == "image":                 # imagem: o conteúdo é a legenda; sem legenda não há o que ler
            text, media_title = media_title, None
            if not (text or "").strip():
                continue
        if kind == "doc":
            title = clean_title(text or media_title or "")
            if not title:                   # PDF sem nome de arquivo: nada a mostrar enquanto não há o arquivo
                continue
            body = None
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
        })
    return items


def post(cfg, items):
    req = urllib.request.Request(
        cfg["api_url"].rstrip("/") + "/api/news-ingest",
        data=json.dumps({"items": items}).encode("utf-8"),
        headers={"content-type": "application/json", "user-agent": "divyval-news-collector"},
        method="POST",
    )
    if cfg.get("password"):
        req.add_header("authorization", "Basic " + base64.b64encode((":" + cfg["password"]).encode()).decode())
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))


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
    sent = 0
    for i in range(0, len(items), 200):
        sent += post(cfg, items[i:i + 200]).get("received", 0)
    print(f"enviados: {sent} → {cfg['api_url']}")


if __name__ == "__main__":
    main()
