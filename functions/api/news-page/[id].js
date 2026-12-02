import { json } from "../../_lib/http.js";
import { sel } from "../../_lib/db.js";

// GET /api/news-page/{id} — "modo leitura" do link de uma notícia: busca a página no servidor e devolve
// só o TEXTO do artigo, para abrir no painel lateral. Existe porque quase nenhum portal deixa ser embutido
// em iframe (X-Frame-Options / frame-ancestors) — conferido em dez/2026: Globo, Valor, Times Brasil, Itaú.
// Resposta: { ok, site, url, title, paragraphs:[{t:"p"|"h", text}], reason? }  (sempre 200; ok=false + reason
// quando não deu — paywall, página montada por JavaScript, site que bloqueia datacenter, etc.)
//
// Segurança:
//  · NÃO é um proxy aberto: recebe o id da notícia e só busca a URL gravada naquele item.
//  · Só http(s), sem IP literal / localhost / nomes internos; redirecionamentos seguidos à mão (máx. 5),
//    validando cada salto (encurtadores como tinyurl e nomos.to redirecionam).
//  · O HTML do site NUNCA chega ao navegador: sai daqui texto puro, que o front escapa. Scripts, estilos,
//    iframes e atributos da página são descartados.
//  · Limites: 10 s por salto, 3 MB de HTML, 250 blocos / 80 mil caracteres.
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";
const MAX_HTML = 3 * 1024 * 1024, MAX_BLOCKS = 250, MAX_CHARS = 80000, TTL = 6 * 3600;

function safeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (_) { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return null;
  if (/^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return null;      // IP literal (v4/v6)
  if (u.port && !["80", "443"].includes(u.port)) return null;
  return u;
}

async function fetchHtml(start) {
  let u = start;
  for (let hop = 0; hop < 6; hop++) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
    let r;
    try {
      r = await fetch(u.href, {
        redirect: "manual", signal: ctl.signal,
        headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml", "accept-language": "pt-BR,pt;q=0.9,en;q=0.6" },
      });
    } finally { clearTimeout(timer); }
    if (r.status >= 300 && r.status < 400) {
      const next = safeUrl(new URL(r.headers.get("location") || "", u).href);
      if (!next) return { reason: "redirecionamento inválido" };
      u = next;
      continue;
    }
    if (!r.ok) return { reason: `o site respondeu ${r.status}` };
    if (!/text\/html|application\/xhtml/i.test(r.headers.get("content-type") || "")) return { reason: "o link não é uma página de texto" };
    const buf = await r.arrayBuffer();
    if (buf.byteLength > MAX_HTML) return { reason: "página grande demais" };
    const cs = /charset=([\w-]+)/i.exec(r.headers.get("content-type") || "");
    let html;
    try { html = new TextDecoder(cs ? cs[1] : "utf-8").decode(buf); } catch (_) { html = new TextDecoder().decode(buf); }
    return { html, url: u };
  }
  return { reason: "redirecionamentos demais" };
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”" };
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 32))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d || 32))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const text = (frag) => decode(frag.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
const meta = (html, prop) => {
  const m = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, "i").exec(html)
    || new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, "i").exec(html);
  return m ? decode(m[1]).trim() : "";
};

// Heurística simples (sem biblioteca): tira o que não é conteúdo, escolhe o maior <article> (senão <main>,
// senão a página toda) e fica com parágrafos, subtítulos e itens de lista com texto de verdade.
function extract(html) {
  let h = html.replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|form|nav|header|footer|aside|figure|button|select|template)\b[\s\S]*?<\/\1>/gi, " ");
  const arts = [...h.matchAll(/<article\b[\s\S]*?<\/article>/gi)].map((m) => m[0]).sort((a, b) => b.length - a.length);
  const main = /<main\b[\s\S]*?<\/main>/i.exec(h);
  const scopes = [arts[0], main && main[0], h].filter(Boolean);
  let best = [];
  for (const scope of scopes) {
    const out = [], seen = new Set();
    let chars = 0;
    for (const m of scope.matchAll(/<(p|h2|h3|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
      const tag = m[1].toLowerCase(), t = text(m[2]);
      const min = tag === "p" || tag === "blockquote" ? 60 : tag === "li" ? 80 : 12;
      if (t.length < min || t.length > 4000 || seen.has(t)) continue;
      seen.add(t);
      out.push({ t: tag === "h2" || tag === "h3" ? "h" : "p", text: t });
      chars += t.length;
      if (out.length >= MAX_BLOCKS || chars >= MAX_CHARS) break;
    }
    while (out.length && out[out.length - 1].t === "h") out.pop();      // subtítulo solto no fim é rodapé
    const size = (l) => l.filter((x) => x.t === "p").reduce((a, x) => a + x.text.length, 0);
    if (size(out) > size(best)) best = out;
    if (size(best) >= 600) break;                                       // o recorte mais específico já serviu
  }
  return best;
}

export async function onRequestGet(context) {
  const id = parseInt(context.params.id, 10);
  if (!(id > 0)) return json({ ok: false, reason: "id inválido" }, 400);
  const rows = await sel(context.env, `news_item?select=id,url&id=eq.${id}`);
  const start = rows[0] && safeUrl(rows[0].url || "");
  if (!start) return json({ ok: false, reason: "esta notícia não tem link" });

  const key = new Request("https://divyval.internal/news-page-v1/" + encodeURIComponent(start.href));
  let cache = null;
  try {
    cache = caches.default;
    const hit = await cache.match(key);
    if (hit) {                                   // o cabeçalho "public" é só do cache interno; ao navegador vai private
      const res = json(await hit.json());
      res.headers.set("cache-control", "private, max-age=3600");
      return res;
    }
  } catch (_) { /* sem Cache API no dev */ }

  let out;
  try {
    const got = await fetchHtml(start);
    if (!got.html) out = { ok: false, reason: got.reason };
    else {
      const paragraphs = extract(got.html);
      const body = paragraphs.filter((p) => p.t === "p").reduce((a, p) => a + p.text.length, 0);
      const title = meta(got.html, "og:title") || text((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(got.html) || [])[1] || "");
      out = body >= 300
        ? { ok: true, paragraphs }
        : { ok: false, reason: "não achei o texto do artigo (página montada por JavaScript, paywall ou conteúdo que não é texto)" };
      Object.assign(out, { site: got.url.hostname.replace(/^www\./, ""), url: got.url.href, title: title.slice(0, 300) });
    }
  } catch (e) {
    out = { ok: false, reason: e && e.name === "AbortError" ? "o site demorou demais para responder" : "não consegui acessar o site" };
  }
  const res = json(out);
  res.headers.set("cache-control", `private, max-age=${out.ok ? 3600 : 300}`);
  if (cache && out.ok) {
    const store = json(out);
    store.headers.set("cache-control", `public, max-age=${TTL}`);       // só no cache do edge (chave interna)
    context.waitUntil(cache.put(key, store));
  }
  return res;
}
