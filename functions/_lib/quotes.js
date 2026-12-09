// Cotações e histórico. Preço: brapi.dev/api/quote/list (1 request, sem token, ~todas as ações
// da B3, campo `close`). Histórico do gráfico: Yahoo chart per-ticker, sob demanda.

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

const BRAPI_LIST = "https://brapi.dev/api/quote/list?limit=10000";

// Mapa {ticker: preço} de toda a B3, com cache de 15 min no edge (caches.default).
export async function getPrices(context) {
  let cache = null;
  const cacheKey = new Request("https://divyval.internal/prices-v1");
  try {
    cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) return hit.json();
  } catch (_) {
    /* Cache API pode não existir no dev local — segue sem cache */
  }
  const r = await fetch(BRAPI_LIST, { headers: { "User-Agent": UA } });
  if (!r.ok) return {};
  const j = await r.json();
  const map = {};
  for (const s of j.stocks || [])
    if (s.close != null) map[s.stock] = Math.round(s.close * 100) / 100;
  if (cache) {
    const res = new Response(JSON.stringify(map), {
      headers: { "content-type": "application/json", "Cache-Control": "max-age=900" },
    });
    context.waitUntil(cache.put(cacheKey, res));
  }
  return map;
}

// Fallback p/ tickers ilíquidos ausentes da brapi (ex.: USIM6, CGAS3): busca o preço no Yahoo
// (chart per-ticker, o mesmo endpoint do histórico), em paralelo, com cache de 15 min. Os que o
// Yahoo também não tiver ficam sem preço (—). Nunca inventa valor.
export async function getMissingPrices(tickers, context) {
  if (!tickers || !tickers.length) return {};
  const keyStr = tickers.slice().sort().join(",");
  let cache = null;
  const cacheKey = new Request("https://divyval.internal/yprices/" + encodeURIComponent(keyStr));
  try {
    cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) return hit.json();
  } catch (_) {}
  const out = {};
  // lotes pequenos p/ não estourar o rate limit do Yahoo a partir do edge
  for (let i = 0; i < tickers.length; i += 6) {
    await Promise.all(
      tickers.slice(i, i + 6).map(async (t) => {
        try {
          const r = await fetch(
            `https://query1.finance.yahoo.com/v8/finance/chart/${t.toUpperCase()}.SA?range=5d&interval=1d`,
            { headers: { "User-Agent": UA } }
          );
          if (!r.ok) return;
          const j = await r.json();
          const p = j?.chart?.result?.[0]?.meta?.regularMarketPrice;
          if (p != null) out[t] = Math.round(p * 100) / 100;
        } catch (_) {}
      })
    );
  }
  if (cache) {
    const res = new Response(JSON.stringify(out), {
      headers: { "content-type": "application/json", "Cache-Control": "max-age=900" },
    });
    context.waitUntil(cache.put(cacheKey, res));
  }
  return out;
}

// Série de fechamento p/ o gráfico. Diária por padrão (cache de 30 min por ticker+range); os ranges
// curtos são intradiários: "1d" = pregão de hoje a cada 5 min, "5d" = 5 pregões a cada 30 min (cache 5 min).
// O range vem da query string: só passa o que está na lista (o resto cai em 5y).
const HIST_RANGES = { "1d": "5m", "5d": "30m", "1mo": "1d", "3mo": "1d", "6mo": "1d", "1y": "1d", "2y": "1d", "5y": "1d", "10y": "1d", max: "1d" };
export async function getHistory(ticker, range, context) {
  if (!Object.prototype.hasOwnProperty.call(HIST_RANGES, range)) range = "5y";
  const interval = HIST_RANGES[range];
  const ttl = interval === "1d" ? 1800 : 300;
  const sym = ticker.toUpperCase() + ".SA";
  let cache = null;
  const cacheKey = new Request(`https://divyval.internal/hist/${sym}/${range}`);
  try {
    cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) return (await hit.json()).series;
  } catch (_) {}
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=${interval}`;
  const r = await fetch(u, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error("yahoo " + r.status);
  const j = await r.json();
  const res = j?.chart?.result?.[0];
  const ts = res?.timestamp || [];
  const cl = res?.indicators?.quote?.[0]?.close || [];
  const series = [];
  for (let i = 0; i < ts.length; i++)
    if (cl[i] != null) series.push([ts[i] * 1000, Math.round(cl[i] * 100) / 100]);
  if (cache && series.length) {
    const body = new Response(JSON.stringify({ series }), {
      headers: { "content-type": "application/json", "Cache-Control": "max-age=" + ttl },
    });
    context.waitUntil(cache.put(cacheKey, body));
  }
  return series;
}
