import { json } from "../_lib/http.js";
import { sel } from "../_lib/db.js";

// GET /api/news — feed de notícias, mais recentes primeiro.
//   limit (≤100, padrão 50) · before=<ISO> (paginação por cursor em published_at)
//   q=<texto> (título ou corpo, ilike) · tickers=PETR4,VALE3 (cita QUALQUER um)
//   unread=1 · saved=1 · kind=doc (PDFs/documentos; ficam fora do feed padrão p/ não afogar as notícias)
// Resposta: { items:[…], more:bool, dups:[…] }
export async function onRequestGet(context) {
  const u = new URL(context.request.url).searchParams;
  const limit = Math.min(100, Math.max(1, parseInt(u.get("limit") || "50", 10) || 50));
  const SELECT = "select=id,source,kind,published_at,author,title,body,url,tickers,read_at,saved,file_path,file_size,file_type,thumb_path,dup_group";
  const p = [
    SELECT,
    "order=published_at.desc,id.desc",
    `limit=${limit + 1}`,
  ];
  const kind = u.get("kind");
  // documentos têm tela própria (grade de capas); só se misturam às notícias na lista de salvos
  if (kind === "doc") p.push("kind=eq.doc");
  else if (u.get("saved") !== "1") p.push("kind=neq.doc");
  const before = u.get("before");
  if (before && !isNaN(new Date(before))) p.push(`published_at=lt.${encodeURIComponent(new Date(before).toISOString())}`);
  if (u.get("unread") === "1") p.push("read_at=is.null");
  if (u.get("saved") === "1") p.push("saved=is.true");
  const tk = (u.get("tickers") || "").toUpperCase().split(",").map((s) => s.trim()).filter((s) => /^[A-Z0-9]{4,7}$/.test(s));
  if (u.has("tickers")) {
    if (!tk.length) return json({ items: [], more: false });   // filtro pedido, lista vazia ⇒ nada
    p.push(`tickers=ov.${encodeURIComponent("{" + tk.join(",") + "}")}`);
  }
  // busca: tira o que tem significado na sintaxe do PostgREST (vírgula, parênteses, curingas, aspas)
  const q = (u.get("q") || "").replace(/[,()*%"\\]/g, " ").trim().slice(0, 80);
  if (q) {
    const pat = encodeURIComponent(`*${q}*`);
    p.push(`or=(title.ilike.${pat},body.ilike.${pat})`);
  }
  const rows = await sel(context.env, "news_item?" + p.join("&"));
  const more = rows.length > limit;
  const items = more ? rows.slice(0, limit) : rows;
  // Versões repetidas (dup_group) que ficaram FORA desta página/filtro: vão em `dups`, p/ a tela sempre
  // conseguir mostrar "N versões" e abrir as outras — repetida nunca some por causa de paginação ou filtro.
  const keys = [...new Set(items.map((r) => r.dup_group).filter(Boolean))].slice(0, 60);
  let dups = [];
  if (keys.length) {
    const have = new Set(items.map((r) => r.id));
    const inList = encodeURIComponent("(" + keys.map((k) => `"${k.replace(/["\\]/g, "")}"`).join(",") + ")");
    dups = (await sel(context.env, `news_item?${SELECT}&dup_group=in.${inList}&order=published_at.desc&limit=200`))
      .filter((r) => !have.has(r.id));
  }
  return json({ items, more, dups });
}
