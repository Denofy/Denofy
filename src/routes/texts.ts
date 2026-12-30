/** Changing single texts of the interface, for every language. */
import { get, HttpError, post, type Ctx } from "../http.ts";
import { FULL } from "../admin-menu.ts";
import { html } from "../html.ts";
import { languages, tr } from "../i18n.ts";
import * as O from "../own-texts.ts";
import { logAction } from "../forum.ts";
import { settings } from "../settings.ts";
import { field, pager, problem, select } from "../views/layout.ts";
import { adminPage } from "./admin.ts";

const PER_PAGE = 20;
function page(c: Ctx, code: string, q: string, only: boolean, error = "", wrong?: { key: string; text: string }) {
  const mine = O.changed(code), find = q.toLowerCase();
  const list = !find && !only ? [] : O.keys().filter((k) => (!only || mine.has(k)) && (!find || [k, O.shipped(code, k), mine.get(k) ?? ""].some((x) => x.toLowerCase().includes(find))));
  const shown = wrong ? [wrong.key] : list.slice((c.page - 1) * PER_PAGE, c.page * PER_PAGE);
  return adminPage(c, tr("Texts of the interface"), html`${problem(error)}<p>Change words of the forum, for example to call topics something else. Your version stays when Denofy is updated.</p>
    <form class="panel form inline" action="/admin/texts">${select(tr("Language"), "language", [...languages.values()].map((l): [string, string] => [l.code, l.name]), code)}
      ${field({ label: tr("Part of the text"), name: "q", type: "search", value: q, attrs: 'maxlength="100"' })}<button class="btn">Search</button></form>
    <p><a href="/admin/texts?language=${code}&amp;only=1">Everything you changed</a> (${String(mine.size)})</p>
    ${shown.map((key, i) => { const now = wrong?.text ?? mine.get(key) ?? "", old = O.shipped(code, key); return html`<form method="post" action="/admin/texts" class="panel form"><input type="hidden" name="language" value="${code}"><input type="hidden" name="q" value="${q}">${only && html`<input type="hidden" name="only" value="1">`}<input type="hidden" name="page" value="${c.page}"><input type="hidden" name="key" value="${key}">
      <p class="pre">${old}</p>${old !== key && html`<p class="hint pre">${key}</p>`}
      <div class="field"><label for="t-${i}">Your version</label><textarea id="t-${i}" name="text" rows="${Math.min(6, Math.ceil(old.length / 70) + 1)}" maxlength="${O.MAX}" aria-describedby="h-${i}">${"\n"}${now}</textarea><small id="h-${i}">Leave empty for the original.</small></div><button class="btn small">Save</button></form>`; })}
    ${(find || only) && !shown.length ? html`<p class="empty panel">Nothing found. Words that change with a number can't be changed here.</p>` : ""}${!wrong && pager(c, c.page, Math.ceil(list.length / PER_PAGE))}`);
}
const code = (s: string) => languages.has(s) ? s : settings().language;
get("/admin/texts", (c) => { c.needAdmin([FULL]); return c.html(page(c, code(c.q("language")), c.q("q").trim().slice(0, 100), c.q("only") === "1")); });
post("/admin/texts", async (c) => {
  const me = c.needAdmin([FULL]), f = await c.form(), l = code(f.str("language")), key = f.text("key"), text = f.text("text").trim(), q = f.str("q", 100), only = f.has("only");
  if (!O.keys().includes(key)) throw new HttpError(422, "This text doesn't exist.");
  const error = O.change(l, key, text);
  if (error) return c.html(page(c, l, q, only, error, { key, text }), 422);
  logAction(me.id, "Text of the interface changed", `${languages.get(l)!.name}: ${key.slice(0, 100)}`, `/admin/texts?${new URLSearchParams({ language: l, q: key.slice(0, 100) })}`);
  return c.redirect(`/admin/texts?${new URLSearchParams({ language: l, q, ...(only ? { only: "1" } : {}), page: String(f.int("page") || 1) })}`, text ? "Saved." : "The original is back.");
});
O.load();
