// Notícias — helpers compartilhados pelas rotas /api/news*.
// A fonte (WhatsApp local, e-mail, RSS…) só entrega o item cru; aqui ele ganha os tickers citados,
// validados contra o universo do app (ações da tabela `stocks` + FIIs de FII_UNIVERSE) — então
// "HOJE11" ou "COPOM4" num texto qualquer não viram ticker.
import { sel, del } from "./db.js";
import { FII_UNIVERSE } from "./fii_data.js";

const TICKER_RE = /\b([A-Z]{4}(?:11|[3-8]))\b/g;

export async function validTickers(env) {
  const rows = await sel(env, "stocks?select=ticker");
  const set = new Set(Object.keys(FII_UNIVERSE));
  for (const r of rows) set.add(r.ticker);
  return set;
}

export function extractTickers(text, valid) {
  const out = new Set();
  for (const m of String(text || "").matchAll(TICKER_RE)) if (valid.has(m[1])) out.add(m[1]);
  return [...out].sort();
}

// Retenção: o grupo manda ~150 itens e centenas de MB de PDF por dia, então nada fica guardado além de
// KEEP_DAYS — exceto o que o usuário SALVOU (estrela), que sobrevive com o arquivo. A limpeza roda a cada
// ingestão (sem cron): se o coletor parar, o feed não esvazia sozinho.
export const KEEP_DAYS = 3;
export const BUCKET = "news-files";
export const MAX_FILE = 40 * 1024 * 1024;          // teto do servidor por arquivo (o bucket tem o mesmo limite)
// Orçamento do bucket: o free tier do Supabase dá 1 GB. Com o teto em 40 MB (entram os jornais do dia) um
// dia pesado pode passar disso, então o PUT recusa (507) o que estouraria o orçamento — o item fica só
// com a capa, como os "grandes demais". O coletor envia do menor p/ o maior, p/ caber o máximo de arquivos.
export const STORAGE_BUDGET = 850 * 1024 * 1024;
export const cutoffIso = () => new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();

// Supabase Storage (bucket privado) — só a Function fala com ele, com a service key.
export function storage(env, path, init = {}) {
  const key = env.SUPABASE_SERVICE_KEY || env.SUPABASE_KEY;
  return fetch(`${env.SUPABASE_URL}/storage/v1/object/${BUCKET}${path ? "/" + path : ""}`, {
    ...init,
    headers: { apikey: key, Authorization: "Bearer " + key, ...(init.headers || {}) },
  });
}

export async function purgeOld(env) {
  const f = `published_at=lt.${encodeURIComponent(cutoffIso())}&saved=is.false`;
  const old = await sel(env, `news_item?select=file_path,thumb_path&or=(file_path.not.is.null,thumb_path.not.is.null)&${f}`);
  if (old.length) {
    const r = await storage(env, "", {
      method: "DELETE", headers: { "content-type": "application/json" },
      body: JSON.stringify({ prefixes: old.flatMap((o) => [o.file_path, o.thumb_path]).filter(Boolean) }),
    });
    if (!r.ok) throw new Error(`storage delete: ${r.status} ${await r.text()}`);   // não apaga a linha sem apagar o arquivo
  }
  await del(env, "news_item", f);
}

export const KINDS = new Set(["text", "link", "image", "doc", "audio", "video"]);
export const HAS_FILE = new Set(["doc", "image", "audio", "video"]);   // tipos que têm arquivo no storage
export const HAS_THUMB = new Set(["doc", "video"]);                    // capa (1ª página / quadro do vídeo)
export const clip = (s, n) => (s == null ? null : String(s).slice(0, n));
