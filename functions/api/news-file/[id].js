import { json } from "../../_lib/http.js";
import { sel, patch } from "../../_lib/db.js";
import { storage, MAX_FILE, STORAGE_BUDGET, HAS_FILE } from "../../_lib/news.js";

// Arquivo (PDF etc.) de uma notícia do tipo documento — guardado no Supabase Storage (bucket privado
// `news-files`, objeto = id da notícia) e servido SÓ por aqui, atrás da auth do app.
//   PUT /api/news-file/{id}  — corpo = bytes do arquivo (coletor). Idempotente (sobrescreve).
//   GET /api/news-file/{id}  — abre o arquivo no navegador (inline).
//   …?thumb=1 (PUT/GET)      — capa: JPEG da 1ª página, gerado no Mac pelo coletor (objeto thumb/{id}).
const MAX_THUMB = 1024 * 1024;
// ⚠️ Os arquivos vêm de um grupo de WhatsApp = conteúdo NÃO confiável, servido da MESMA origem do app.
// Um .html enviado no grupo e servido inline rodaria script com a sessão do usuário (XSS armazenado).
// Por isso o tipo NUNCA vem do cliente: é decidido aqui pelos bytes. Só PDF de verdade (%PDF-) abre
// inline; qualquer outra coisa sai como download (octet-stream + attachment). Capa só se for JPEG.
const PDF = "application/pdf", BIN = "application/octet-stream";
const startsWith = (buf, sig) => { const b = new Uint8Array(buf, 0, Math.min(sig.length, buf.byteLength)); return sig.every((v, i) => b[i] === v); };
const isPdf = (buf) => startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d]);
const isJpeg = (buf) => startsWith(buf, [0xff, 0xd8, 0xff]);
const isPng = (buf) => startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isOgg = (buf) => startsWith(buf, [0x4f, 0x67, 0x67, 0x53]);                      // "OggS"
const isMp4 = (buf) => buf.byteLength > 12 && startsWith(buf.slice(4, 8), [0x66, 0x74, 0x79, 0x70]);   // "ftyp" no byte 4
// Tipos que podem abrir inline: PDF, imagem raster, áudio e vídeo (nenhum executa script na origem).
// SVG e HTML ficam de fora. O tipo sai dos bytes + do tipo do item (áudio e vídeo dividem o contêiner MP4).
const INLINE = new Set([PDF, "image/jpeg", "image/png", "audio/mp4", "audio/ogg", "video/mp4"]);
const EXT = { [PDF]: ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "audio/mp4": ".m4a", "audio/ogg": ".ogg", "video/mp4": ".mp4" };
function sniff(buf, kind) {
  if (kind === "image") return isJpeg(buf) ? "image/jpeg" : isPng(buf) ? "image/png" : null;
  if (kind === "audio") return isMp4(buf) ? "audio/mp4" : isOgg(buf) ? "audio/ogg" : null;
  if (kind === "video") return isMp4(buf) ? "video/mp4" : null;
  return isPdf(buf) ? PDF : BIN;                 // documento: PDF abre inline; o resto vira download
}
async function item(env, raw) {
  const id = parseInt(raw, 10);
  if (!(id > 0)) return null;
  const rows = await sel(env, `news_item?select=id,kind,title,file_path,file_type,thumb_path&id=eq.${id}`);
  return rows[0] || null;
}

export async function onRequestPut(context) {
  const { env, request, params } = context;
  const it = await item(env, params.id);
  if (!it || !HAS_FILE.has(it.kind)) return json({ error: "item sem arquivo" }, 404);
  if (new URL(request.url).searchParams.get("thumb") === "1") {
    const img = await request.arrayBuffer();
    if (!img.byteLength || img.byteLength > MAX_THUMB) return json({ error: "capa vazia ou grande demais" }, 400);
    if (!isJpeg(img)) return json({ error: "capa precisa ser JPEG" }, 415);
    const tp = `thumb/${it.id}`;
    const tr = await storage(env, tp, { method: "POST", headers: { "content-type": "image/jpeg", "x-upsert": "true" }, body: img });
    if (!tr.ok) return json({ error: `storage ${tr.status}: ${await tr.text()}` }, 502);
    await patch(env, "news_item", `id=eq.${it.id}`, { thumb_path: tp });
    return json({ ok: true, size: img.byteLength });
  }
  if (+request.headers.get("content-length") > MAX_FILE) return json({ error: "arquivo acima do limite" }, 413);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return json({ error: "corpo vazio" }, 400);
  if (buf.byteLength > MAX_FILE) return json({ error: "arquivo acima do limite" }, 413);
  const used = (await sel(env, `news_item?select=file_size&file_path=not.is.null&id=neq.${it.id}`))
    .reduce((a, r) => a + (+r.file_size || 0), 0);
  if (used + buf.byteLength > STORAGE_BUDGET) return json({ error: "orçamento de armazenamento esgotado", used }, 507);
  const type = sniff(buf, it.kind);
  if (!type) return json({ error: `arquivo não é ${it.kind} em formato aceito` }, 415);
  const path = String(it.id);
  const r = await storage(env, path, { method: "POST", headers: { "content-type": type, "x-upsert": "true" }, body: buf });
  if (!r.ok) return json({ error: `storage ${r.status}: ${await r.text()}` }, 502);
  await patch(env, "news_item", `id=eq.${it.id}`, { file_path: path, file_size: buf.byteLength, file_type: type });
  return json({ ok: true, size: buf.byteLength });
}

export async function onRequestGet(context) {
  const { env, params, request } = context;
  const it = await item(env, params.id);
  const range = request.headers.get("range");
  if (new URL(request.url).searchParams.get("thumb") === "1") {
    const t = it && it.thumb_path ? await storage(env, it.thumb_path) : null;
    if (!t || !t.ok) return new Response("Capa não disponível", { status: 404 });
    return new Response(t.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
  }
  if (!it || !it.file_path) return new Response("Arquivo não disponível", { status: 404 });
  // Range repassado ao storage: sem resposta 206 o Safari não toca áudio/vídeo e ninguém consegue avançar
  const r = await storage(env, it.file_path, range ? { headers: { range } } : {});
  if (!r.ok) return new Response("Arquivo não disponível", { status: r.status === 416 ? 416 : 404 });
  const inline = INLINE.has(it.file_type);
  const name = encodeURIComponent((it.title || "documento").slice(0, 120) + (EXT[it.file_type] || ""));
  const pass = {};
  for (const h of ["content-range", "content-length"]) if (r.headers.get(h)) pass[h] = r.headers.get(h);
  return new Response(r.body, {
    status: r.status === 206 ? 206 : 200,
    headers: {
      ...pass,
      "accept-ranges": "bytes",
      "content-type": inline ? it.file_type : BIN,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${name}`,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
}
