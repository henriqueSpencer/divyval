"""Agrupa notícias que são a MESMA história enviada mais de uma vez (repost ou fontes diferentes).

Nada é descartado: cada item só ganha `dup_group` (o ext_id do membro mais antigo do grupo) e a tela
mostra o grupo junto, com o contador de versões. É heurística, calibrada no grupo real (dez/2026), e
conservadora de propósito — o erro caro é juntar coisas diferentes, não deixar de juntar:
  · boletins recorrentes ("Morning Call", "Research & News", "Minério de ferro opera em alta de X%")
    têm título igual ou quase todo dia, mas NÃO são repetição → título idêntico só agrupa se o corpo
    também for quase igual, e os NÚMEROS do título precisam bater ("0,78%" ≠ "0,49%", "(1º)" ≠ "(2)");
  · títulos parecidos de assuntos diferentes ("IBOVESPA | Análise Técnica" × "DOLFUT | Análise Técnica",
    "Citi … Vivara" × "Citi … Weg") ficam abaixo do corte de 0,7.
"""
import re
import unicodedata
from datetime import datetime

STOP = set("que para com uma por dos das nos nas mais sobre como diz apos ate entre sem tem foi ser "
           "esta sao pelo pela seu sua aos the and for".split())
NEAR_HOURS = 18        # versões de fontes diferentes saem no mesmo ciclo de notícias
REPOST_HOURS = 48      # o mesmo texto reenviado pode voltar no dia seguinte


def _plain(s):
    s = unicodedata.normalize("NFKD", (s or "").lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"https?://\S+", " ", s)


def _words(s):
    return {w for w in re.findall(r"[a-z][a-z0-9]{2,}", _plain(s)) if w not in STOP}


def _nums(s):
    """Números do texto, normalizados ("22,00" = "22"; "1º" = "1")."""
    out = set()
    # dígitos colados em letras são código, não quantidade (BBAS3, Ba1, WSPZ26) — ficam de fora
    for n in re.findall(r"(?<![a-z0-9])\d+(?:[.,]\d+)*(?![a-z0-9])", _plain(s)):
        n = n.replace(".", "").rstrip("0").rstrip(",") if "," in n else n.replace(".", "")
        out.add(n or "0")
    return out


def _jac(a, b):
    u = len(a | b)
    return len(a & b) / u if u else 0.0


def _same(a, b):
    gap = abs(a["t"] - b["t"]) / 3600
    if gap > REPOST_HOURS:
        return False
    # mídia sem legenda reenviada: mesmo tipo e mesmo tamanho em bytes = o mesmo arquivo (não há texto p/ comparar)
    if a["fs"] and a["fs"] == b["fs"] and a["kind"] == b["kind"]:
        return True
    jt = _jac(a["tw"], b["tw"]) if min(len(a["tw"]), len(b["tw"])) >= 3 else 0.0
    jb = _jac(a["bw"], b["bw"]) if min(len(a["bw"]), len(b["bw"])) >= 8 else 0.0
    if jt >= 0.95:                               # mesmo título: repost só se números e corpo também batem
        return a["tn"] == b["tn"] and (jb >= 0.8 or (not a["bw"] and not b["bw"]))
    if gap > NEAR_HOURS:
        return False
    if jt >= 0.7:                                # mesma manchete com outras palavras (fontes diferentes):
        return a["tn"] <= b["tn"] or b["tn"] <= a["tn"]     # uma pode trazer números a mais, nunca conflitantes
    return jb >= 0.8 and _jac(a["bn"], b["bn"]) >= 0.6      # mesmo texto com título diferente


def assign_groups(items):
    """Preenche it["dup_group"] (None se o item é único). Documentos (PDF) ficam de fora."""
    feats = []
    for it in items:
        it["dup_group"] = None
        if it.get("kind") == "doc":
            continue
        title, body = it.get("title") or "", it.get("body") or ""
        feats.append({
            "it": it, "kind": it.get("kind"),
            # só mídia SEM legenda: boletins reusam a mesma imagem de capa com texto diferente a cada dia
            "fs": it.get("file_size") if it.get("_bare") else None,
            "t": datetime.fromisoformat(it["published_at"]).timestamp(),
            "tw": _words(title), "tn": _nums(title),
            "bw": _words(title + " " + body[:800]), "bn": _nums(body[:800]),
        })
    parent = list(range(len(feats)))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for i in range(len(feats)):
        for j in range(i + 1, len(feats)):
            if _same(feats[i], feats[j]):
                parent[find(j)] = find(i)
    groups = {}
    for i, f in enumerate(feats):
        groups.setdefault(find(i), []).append(f)
    for members in groups.values():
        if len(members) > 1:
            key = min(members, key=lambda f: f["t"])["it"]["ext_id"]
            for f in members:
                f["it"]["dup_group"] = key
    return items
