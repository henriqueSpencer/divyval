import { json } from "../_lib/http.js";
import { validTickers, extractTickers, KINDS, HAS_FILE, HAS_THUMB, clip, cutoffIso, purgeOld } from "../_lib/news.js";

// POST /api/news-ingest — porta de entrada única de notícias (coletor do WhatsApp, e depois e-mail/RSS).
// Body: { items: [{ source, ext_id, kind, published_at, author?, title?, body?, url?, file_size?,
//   dup_group? }] } (até 500). dup_group = ext_id da versão mais antiga da mesma notícia (collector/dedupe.py).
// Idempotente: upsert por (source, ext_id) — reenviar o mesmo lote não duplica e NÃO mexe em
// read_at/saved/file_path (essas colunas não vão no payload). Auth = a do app (o coletor usa Basic).
// Itens mais velhos que a retenção (KEEP_DAYS) são ignorados, e cada chamada dispara a limpeza.
// Resposta: { received, skipped_old, need_file:[{id, ext_id}], need_thumb:[…] } — documentos ainda sem
// arquivo / sem capa no storage; o coletor envia em PUT /api/news-file/{id} e …/{id}?thumb=1.
export async function onRequestPost(context) {
  const env = context.env;
  const body = await context.request.json().catch(() => null);
  const items = body && Array.isArray(body.items) ? body.items : null;
  if (!items) return json({ error: "body deve ser { items: [...] }" }, 400);
  if (items.length > 500) return json({ error: "máximo de 500 itens por chamada" }, 400);
  if (!items.length) return json({ ok: true, received: 0, skipped_old: 0, need_file: [] });
  const cutoff = cutoffIso();
  let skipped = 0;

  const valid = await validTickers(env);
  const rows = [];
  for (const it of items) {
    const source = clip(it.source, 80), ext_id = clip(it.ext_id, 200);
    const when = new Date(it.published_at);
    if (!source || !ext_id || isNaN(when)) return json({ error: "item sem source/ext_id/published_at válido" }, 400);
    if (when.toISOString() < cutoff) { skipped++; continue; }
    const title = clip(it.title, 400), text = clip(it.body, 60000);
    rows.push({
      source, ext_id,
      kind: KINDS.has(it.kind) ? it.kind : "text",
      published_at: when.toISOString(),
      author: clip(it.author, 120),
      title, body: text,
      url: clip(it.url, 2000),
      dup_group: clip(it.dup_group, 200) || null,   // sempre no payload: se deixou de ser repetida, volta a null
      file_size: Number.isFinite(+it.file_size) && +it.file_size > 0 ? Math.round(+it.file_size) : null,
      tickers: extractTickers(`${title || ""}\n${text || ""}`, valid),
    });
  }

  const key = env.SUPABASE_SERVICE_KEY || env.SUPABASE_KEY;
  if (!rows.length) { await purgeOld(env); return json({ ok: true, received: 0, skipped_old: skipped, need_file: [] }); }
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/news_item?on_conflict=source,ext_id&select=id,ext_id,kind,file_path,thumb_path`, {
    method: "POST",
    headers: {
      apikey: key, Authorization: "Bearer " + key, "content-type": "application/json",
      Prefer: "resolution=merge-duplicates,return=representation",
    },
    body: JSON.stringify(rows),
  });
  if (!r.ok) return json({ error: `supabase ${r.status}: ${await r.text()}` }, 502);
  const saved = await r.json();
  await purgeOld(env);
  return json({
    ok: true, received: rows.length, skipped_old: skipped,
    need_file: saved.filter((x) => HAS_FILE.has(x.kind) && !x.file_path).map((x) => ({ id: x.id, ext_id: x.ext_id })),
    need_thumb: saved.filter((x) => HAS_THUMB.has(x.kind) && !x.thumb_path).map((x) => ({ id: x.id, ext_id: x.ext_id })),
  });
}
