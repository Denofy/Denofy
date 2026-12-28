/** Admin, Widgets: small boxes beside and below the content. Works without JavaScript, which only adds dragging. */
import { cleanSetting, sentSetting } from "../extension.ts";
import { db } from "../db.ts";
import { logAction } from "../forum.ts";
import type { WidgetType } from "../hooks.ts";
import { html, raw, type Raw } from "../html.ts";
import { get, HttpError, notFound, post, type Ctx } from "../http.ts";
import { tr, trPairs } from "../i18n.ts";
import { field, problem, select } from "../views/layout.ts";
import { adder, adminPage } from "../views/admin.ts";
import { headingOf, optionOf, types } from "../views/widgets.ts";
import * as W from "../widgets.ts";
import { settingInput } from "./extensions.ts";

const nameOf = (w: W.Widget, t?: WidgetType) => w.title || (t ? headingOf(t, w.values) || tr(t.label) : w.type);

const pagesOf = (t: WidgetType) => Object.entries(W.PAGES).filter(([k]) => !t.pages || t.pages.includes(k as W.PageKind));

const listPage = (c: Ctx, error = "") => {
  const known = types(), all = W.all(), groups = new Map(db.all("SELECT id, name FROM groups").map((g) => [Number(g.id), tr(g.name)]));
  const rows = (place: W.Place) => {
    const list = all.filter((w) => w.place === place);
    return html`<h2>${tr(W.PLACES[place])}</h2><div class="panel tree zone"><ul data-zone="${place}">${list.map((w, i) => {
      const t = known.get(w.type), name = nameOf(w, t), arrow = (to: string, sign: string, label: string, may: boolean) => may ? html`<button class="act" name="to" value="${to}" title="${label}" aria-label="${label}: ${name}">${sign}</button>` : html`<span class="act off" aria-hidden="true">${sign}</span>`;
      const about = [t ? t.label && tr(t.label) !== name && tr(t.label) : tr("Its extension is off"), w.pages.length ? w.pages.map((p) => tr(W.PAGES[p])).join(", ") : tr("On no page"), w.groups.length > 0 && w.groups.map((g) => groups.get(g)).filter(Boolean).join(", ")].filter(Boolean).join(" · ");
      return html`<li data-widget="${w.id}"><div class="node"><span class="widget-name"><a href="/admin/widgets/${w.id}">${name}</a>${!w.on && html` <span class="tag">Off</span>`}<small>${about}</small></span>
        <span class="node-acts"><form method="post" action="/admin/widgets/${w.id}/move">${arrow("up", "↑", tr("Move up"), i > 0)}${arrow("down", "↓", tr("Move down"), i < list.length - 1)}</form>
        <form method="post" action="/admin/widgets/${w.id}/switch"><button class="act" name="on" value="${w.on ? 0 : 1}">${w.on ? tr("Switch off") : tr("Switch on")}<span class="sr">: ${name}</span></button></form><a class="act" href="/admin/widgets/${w.id}">Edit<span class="sr">: ${name}</span></a></span></div></li>`; })}</ul><p class="hint nothing">Nothing here yet. Drag a widget here, or choose this place when you edit one.</p></div>`;
  };
  return adminPage(c, tr("Widgets"), html`${problem(error)}<p>Small boxes beside or below the content. Those without anything to show stay hidden. Drag them to where they belong, or use the arrows.</p>
    ${all.length < W.MAX_WIDGETS && adder(tr("New widget"), !all.length, html`<p class="hint">Drag one to its place, or press “Add”.</p><ul class="kinds">${[...known].map(([id, t]) => html`<li class="panel" data-kind="${id}"><div><h3>${tr(t.label)}</h3>${t.description && html`<p>${tr(t.description)}</p>`}</div><a class="btn quiet small" href="/admin/widgets/new?type=${encodeURIComponent(id)}">Add<span class="sr">: ${tr(t.label)}</span></a></li>`)}</ul>`)}
    ${rows("side")}${rows("below")}`);
};

function formPage(c: Ctx, w: W.Widget, t: WidgetType | undefined, error = ""): Raw {
  const at = `/admin/widgets/${w.id || "new"}`, option = t && optionOf(t, w.values), usual = t && headingOf(t, w.values);
  return adminPage(c, tr("Widgets"), html`<h2>${nameOf(w, t)}</h2><p class="up-link"><a href="/admin/widgets">All widgets</a></p>${problem(error)}
    ${!t ? html`<p class="note">This widget comes from an extension that is off. It appears again once the extension is on.</p>` : html`<form method="post" action="${at}" class="panel form"><input type="hidden" name="type" value="${w.type}">
      ${field({ label: tr("Heading (optional)"), name: "title", value: w.title, hint: usual ? tr`Empty means: ${usual}` : undefined, attrs: 'maxlength="80"' })}${t.settings.map((s) => settingInput(c, s, option!(s.name)))}
      ${select(tr("Place"), "place", trPairs(Object.entries(W.PLACES)), w.place)}<p class="hint">On small screens, and beside articles and downloads, everything stands below the content.</p>
      <fieldset class="pick"><legend>Pages</legend>${pagesOf(t).map(([k, label]) => html`<label><input type="checkbox" name="page" value="${k}"${w.pages.includes(k as W.PageKind) && raw(" checked")}> ${tr(label)}</label>`)}</fieldset>
      <fieldset class="pick"><legend>Only for these groups. Without a choice, everyone can see it</legend>${db.all("SELECT id, name FROM groups ORDER BY id").map((g) => html`<label><input type="checkbox" name="group" value="${g.id}"${w.groups.includes(Number(g.id)) && raw(" checked")}> ${tr(g.name)}</label>`)}</fieldset>
      <label class="check"><input type="checkbox" name="on"${w.on && raw(" checked")}> Show this widget</label><button class="btn">Save widget</button></form>`}
    ${!!w.id && html`<form method="post" action="${at}/delete" data-confirm="Delete “${nameOf(w, t)}”?"><button class="btn danger">Delete widget</button></form>`}`);
}
const fresh = (type: string): [W.Widget, WidgetType] => {
  const t = types().get(type);
  if (!t) throw notFound();
  return [W.widget({ type, pages: t.pages ?? ["home"], place: t.place }), t];
};
const widgetOr404 = (c: Ctx) => { c.needAdmin(); const w = W.byId(c.id); if (!w) throw notFound(); return w; };
async function save(c: Ctx, old?: W.Widget) {
  const me = c.needAdmin(), f = await c.form(), [start, t] = fresh(old?.type ?? f.str("type")), known = new Set(db.all("SELECT id FROM groups").map((g) => Number(g.id)));
  const given = Object.fromEntries(t.settings.map((s) => [s.name, s.type === "yesno" || s.type === "groups" || f.has(`s-${s.name}`) ? sentSetting(s, f) : s.value ?? ""]));
  const w = W.widget({ ...start, id: old?.id, title: f.str("title", 80), place: f.str("place"), pages: f.all("page").filter((p) => pagesOf(t).some(([k]) => k === p)), groups: f.ints("group").filter((g) => known.has(g)), on: f.has("on"), values: given });
  try { w.values = Object.fromEntries(t.settings.map((s) => [s.name, cleanSetting(s, given[s.name])])); }
  catch (e) { if (e instanceof HttpError) return c.html(formPage(c, w, t, e.message), 422); throw e; }
  const error = t.problem?.(optionOf(t, w.values)) || (!w.pages.length ? "Choose at least one page." : !old && W.all().length >= W.MAX_WIDGETS ? "These are too many widgets." : "");
  if (error) return c.html(formPage(c, w, t, error), 422);
  const id = W.save(w);
  logAction(me.id, old ? "Widget changed" : "Widget added", nameOf(w, t), `/admin/widgets/${id}`);
  return c.redirect("/admin/widgets", "Widget saved.");
}

get("/admin/widgets", (c) => { c.needAdmin(); return c.html(listPage(c)); });
get("/admin/widgets/new", (c) => { c.needAdmin(); return c.html(formPage(c, ...fresh(c.q("type")))); });
post("/admin/widgets/new", (c) => save(c));
get("/admin/widgets/:id", (c) => { const w = widgetOr404(c); return c.html(formPage(c, w, types().get(w.type))); });
/** A new one, dropped at its place. Its settings come next. */
post("/admin/widgets/drop", async (c) => {
  const me = c.needAdmin(), f = await c.form(), [w, t] = fresh(f.str("type")), zone = f.str("zone");
  if (W.all().length >= W.MAX_WIDGETS) return c.html(listPage(c, "These are too many widgets."), 422);
  const id = W.save(w);
  W.move(id, () => f.int("place"), W.isPlace(zone) ? zone : undefined);
  logAction(me.id, "Widget added", nameOf(w, t), `/admin/widgets/${id}`);
  return c.redirect(`/admin/widgets/${id}`, "Widget added.");
});
post("/admin/widgets/:id", (c) => save(c, widgetOr404(c)));
post("/admin/widgets/:id/move", async (c) => {
  const w = widgetOr404(c), f = await c.form(), zone = f.str("zone");
  W.move(w.id, (at) => f.has("place") ? f.int("place") : at + (f.str("to") === "up" ? -1 : 1), W.isPlace(zone) ? zone : undefined);
  return c.redirect("/admin/widgets");
});
post("/admin/widgets/:id/switch", async (c) => {
  const w = widgetOr404(c), on = (await c.form()).str("on") === "1";
  W.save({ ...w, on });
  logAction(c.user!.id, "Widget changed", nameOf(w, types().get(w.type)), `/admin/widgets/${w.id}`);
  return c.redirect("/admin/widgets", on ? "The widget is on." : "The widget is off.");
});
post("/admin/widgets/:id/delete", (c) => {
  const w = widgetOr404(c);
  W.remove(w.id);
  logAction(c.user!.id, "Widget deleted", nameOf(w, types().get(w.type)), "/admin/widgets");
  return c.redirect("/admin/widgets", "Widget deleted.");
});
