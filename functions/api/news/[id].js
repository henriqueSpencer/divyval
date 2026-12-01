import { json } from "../../_lib/http.js";
import { patch } from "../../_lib/db.js";

// PATCH /api/news/{id} — { read?: bool, saved?: bool } (marca lida/não lida, salva/remove dos salvos).
export async function onRequestPatch(context) {
  const id = parseInt(context.params.id, 10);
  if (!(id > 0)) return json({ error: "id inválido" }, 400);
  const b = await context.request.json().catch(() => ({}));
  const upd = {};
  if (typeof b.read === "boolean") upd.read_at = b.read ? new Date().toISOString() : null;
  if (typeof b.saved === "boolean") upd.saved = b.saved;
  if (!Object.keys(upd).length) return json({ error: "nada para atualizar" }, 400);
  const rows = await patch(context.env, "news_item", `id=eq.${id}`, upd);
  if (!rows.length) return json({ error: "não encontrada" }, 404);
  return json({ ok: true });
}
