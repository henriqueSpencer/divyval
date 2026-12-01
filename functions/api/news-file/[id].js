import { json } from "../../_lib/http.js";
import { sel, patch } from "../../_lib/db.js";
import { storage, MAX_FILE } from "../../_lib/news.js";

// Arquivo (PDF etc.) de uma notícia do tipo documento — guardado no Supabase Storage (bucket privado
// `news-files`, objeto = id da notícia) e servido SÓ por aqui, atrás da auth do app.
//   PUT /api/news-file/{id}  — corpo = bytes do arquivo (coletor). Idempotente (sobrescreve).
//   GET /api/news-file/{id}  — abre o arquivo no navegador (inline).
async function item(env, raw) {
  const id = parseInt(raw, 10);
  if (!(id > 0)) return null;
  const rows = await sel(env, `news_item?select=id,kind,title,file_path,file_type&id=eq.${id}`);
  return rows[0] || null;
}

export async function onRequestPut(context) {
  const { env, request, params } = context;
  const it = await item(env, params.id);
  if (!it || it.kind !== "doc") return json({ error: "documento não encontrado" }, 404);
  if (+request.headers.get("content-length") > MAX_FILE) return json({ error: "arquivo acima do limite" }, 413);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return json({ error: "corpo vazio" }, 400);
  if (buf.byteLength > MAX_FILE) return json({ error: "arquivo acima do limite" }, 413);
  const type = (request.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
  const path = String(it.id);
  const r = await storage(env, path, { method: "POST", headers: { "content-type": type, "x-upsert": "true" }, body: buf });
  if (!r.ok) return json({ error: `storage ${r.status}: ${await r.text()}` }, 502);
  await patch(env, "news_item", `id=eq.${it.id}`, { file_path: path, file_size: buf.byteLength, file_type: type });
  return json({ ok: true, size: buf.byteLength });
}

export async function onRequestGet(context) {
  const { env, params } = context;
  const it = await item(env, params.id);
  if (!it || !it.file_path) return new Response("Arquivo não disponível", { status: 404 });
  const r = await storage(env, it.file_path);
  if (!r.ok) return new Response("Arquivo não disponível", { status: 404 });
  const type = it.file_type || "application/octet-stream";
  const ext = type === "application/pdf" ? ".pdf" : "";
  const name = encodeURIComponent((it.title || "documento").slice(0, 120) + ext);
  return new Response(r.body, {
    headers: {
      "content-type": type,
      "content-disposition": `inline; filename*=UTF-8''${name}`,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
}
