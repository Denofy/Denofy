/** Prepared replies: where the team chooses one, and where administrators write them. */
import { tr } from "../i18n.ts";
import { get, notFound, post, type Ctx, type Form } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import { logAction } from "../forum.ts";
import { all, below, MAX_TEXT, MAX_TITLE, mayUse, MOST, one } from "../prepared.ts";
import { field, problem } from "../views/layout.ts";
import { adder, adminPage } from "../views/admin.ts";

/** Stands above a text field. With the script one click inserts the text, without it the button does. */
export function preparedField(c: Ctx): Raw | false {
  const list = mayUse(c.access) ? all() : [];
  return list.length > 0 && html`<div class="prepared"><label for="f-prepared">Prepared replies</label> <select id="f-prepared" name="prepared" data-prepared><option value="">Choose…</option>${list.map((p) =>
    html`<option value="${p.id}" data-text="${p.body}">${p.title}</option>`)}</select> <button class="btn quiet small" name="insert" value="1" formnovalidate>Insert</button></div>`;
}
/** The text with the chosen reply in it, if that is what the button was for. Then the form is shown again. */
export function withPrepared(c: Ctx, f: Form, body: string): string | undefined {
  const p = f.has("insert") && mayUse(c.access) ? one(f.int("prepared")) : undefined;
  return p && below(body, p.body);
}

const form = (p: Partial<Row>, action: string, id: string) => html`<form method="post" action="${action}" class="panel form">${field({ label: tr("Title"), name: "title", id: `t-${id}`, value: p.title, hint: tr("Only the team sees it, when choosing."), attrs: `required maxlength="${MAX_TITLE}"` })}
  <div class="field"><label for="b-${id}">Text</label><textarea id="b-${id}" name="body" rows="5" maxlength="${MAX_TEXT}" required aria-describedby="hb-${id}">${"\n"}${p.body ?? ""}</textarea><small id="hb-${id}">You can use Markdown.</small></div>
  ${field({ label: tr("Position"), name: "position", id: `p-${id}`, type: "number", value: p.position ?? 0, attrs: 'min="0" max="999"' })}<button class="btn">Save</button></form>`;
const page = (c: Ctx, error = "", v: Partial<Row> = {}) => {
  const list = all();
  return adminPage(c, "Prepared replies", html`${problem(error)}<p>Texts that the team needs again and again. Everybody in the team can insert them into a post or a message with one click and change them there before sending. Prepared reasons for warnings are under <a href="/admin/warnings">Warnings</a>.</p>
    ${list.length < MOST && adder(tr("New prepared reply"), (error && !v.id) || !list.length, form(v.id ? {} : v, "/admin/replies", "new"))}
    ${list.map((p) => { const mine = v.id === p.id; return html`<details class="panel fold"${mine && raw(" open")}><summary>${p.title}</summary>${form(mine ? v : p, `/admin/replies/${p.id}`, String(p.id))}
      <form method="post" action="/admin/replies/${p.id}/delete" data-confirm="Delete this prepared reply?"><button class="act bad">Delete</button></form></details>`; })}`);
};
async function save(c: Ctx, id?: number) {
  const me = c.needAdmin();
  if (id && !one(id)) throw notFound();
  const f = await c.form(), v = { title: f.str("title", 200), body: f.text("body"), position: Math.min(Math.max(0, f.int("position")), 999) };
  const error = !v.title || !v.body.trim() ? "Enter a title and a text." : v.title.length > MAX_TITLE || v.body.length > MAX_TEXT ? "This text is too long." : !id && all().length >= MOST ? "There can't be more than 50 prepared replies." : "";
  if (error) return c.html(page(c, error, { ...v, id }), 422);
  if (id) db.run("UPDATE prepared_replies SET title = ?, body = ?, position = ? WHERE id = ?", v.title, v.body, v.position, id);
  else db.run("INSERT INTO prepared_replies (title, body, position) VALUES (?, ?, ?)", v.title, v.body, v.position);
  logAction(me.id, "Prepared reply saved", v.title, "/admin/replies");
  return c.redirect("/admin/replies", "Saved.");
}
get("/admin/replies", (c) => { c.needAdmin(); return c.html(page(c)); });
post("/admin/replies", (c) => save(c));
post("/admin/replies/:id", (c) => save(c, c.id));
post("/admin/replies/:id/delete", (c) => {
  const me = c.needAdmin(), p = one(c.id);
  if (!p) throw notFound();
  db.run("DELETE FROM prepared_replies WHERE id = ?", p.id);
  logAction(me.id, "Prepared reply deleted", p.title, "/admin/replies");
  return c.redirect("/admin/replies", "Prepared reply deleted.");
});
