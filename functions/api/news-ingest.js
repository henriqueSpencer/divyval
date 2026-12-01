import { json } from "../_lib/http.js";
import { validTickers, extractTickers, KINDS, clip } from "../_lib/news.js";

// POST /api/news-ingest — porta de entrada única de notícias (coletor do WhatsApp, e depois e-mail/RSS).
// Body: { items: [{ source, ext_id, kind, published_at, author?, title?, body?, url? }] } (até 500).
// Idempotente: upsert por (source, ext_id) — reenviar o mesmo lote não duplica e NÃO mexe em
// read_at/saved (essas colunas não vão no payload). Auth = a do app (o coletor usa Basic).
export async function onRequestPost(context) {
  const env = context.env;
  const body = await context.request.json().catch(() => null);
  const items = body && Array.isArray(body.items) ? body.items : null;
  if (!items) return json({ error: "body deve ser { items: [...] }" }, 400);
  if (items.length > 500) return json({ error: "máximo de 500 itens por chamada" }, 400);
  if (!items.length) return json({ ok: true, received: 0 });

  const valid = await validTickers(env);
  const rows = [];
  for (const it of items) {
    const source = clip(it.source, 80), ext_id = clip(it.ext_id, 200);
    const when = new Date(it.published_at);
    if (!source || !ext_id || isNaN(when)) return json({ error: "item sem source/ext_id/published_at válido" }, 400);
    const title = clip(it.title, 400), text = clip(it.body, 60000);
    rows.push({
      source, ext_id,
      kind: KINDS.has(it.kind) ? it.kind : "text",
      published_at: when.toISOString(),
      author: clip(it.author, 120),
      title, body: text,
      url: clip(it.url, 2000),
      tickers: extractTickers(`${title || ""}\n${text || ""}`, valid),
    });
  }

  const key = env.SUPABASE_SERVICE_KEY || env.SUPABASE_KEY;
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/news_item?on_conflict=source,ext_id`, {
    method: "POST",
    headers: {
      apikey: key, Authorization: "Bearer " + key, "content-type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify(rows),
  });
  if (!r.ok) return json({ error: `supabase ${r.status}: ${await r.text()}` }, 502);
  return json({ ok: true, received: rows.length });
}
