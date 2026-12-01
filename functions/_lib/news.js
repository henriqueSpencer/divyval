// Notícias — helpers compartilhados pelas rotas /api/news*.
// A fonte (WhatsApp local, e-mail, RSS…) só entrega o item cru; aqui ele ganha os tickers citados,
// validados contra o universo do app (ações da tabela `stocks` + FIIs de FII_UNIVERSE) — então
// "HOJE11" ou "COPOM4" num texto qualquer não viram ticker.
import { sel } from "./db.js";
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

export const KINDS = new Set(["text", "link", "image", "doc"]);
export const clip = (s, n) => (s == null ? null : String(s).slice(0, n));
