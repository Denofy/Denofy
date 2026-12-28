/** Admin, Widgets: small boxes around the content. Works without JavaScript, which only adds dragging and opens the settings beside the page. */
import { cleanSetting, sentSetting } from "../extension.ts";
import { db } from "../db.ts";
import { logAction } from "../forum.ts";
import type { WidgetType } from "../hooks.ts";
import { html, raw, type Raw } from "../html.ts";
import { get, HttpError, notFound, post, type Ctx } from "../http.ts";
import { tr, trPairs } from "../i18n.ts";
import { field, icon, problem, select } from "../views/layout.ts";
import { adminPage, layoutTabs } from "../views/admin.ts";
import { headingOf, optionOf, types } from "../views/widgets.ts";
import * as W from "../widgets.ts";
import { settingInput } from "./extensions.ts";

const nameOf = (w: W.Widget, t?: WidgetType) => w.title || (t ? headingOf(t, w.values) || tr(t.label) : w.type);

const pagesOf = (t: WidgetType) => Object.entries(W.PAGES).filter(([k]) => !t.pages || t.pages.includes(k as W.PageKind));

/** The page whose widgets are being arranged. */
const pageOf = (c: Ctx): W.PageKind => { const p = c.q("page"); return W.isPage(p) ? p : "home"; };
const listAt = (page: W.PageKind) => page === "home" ? "/admin/widgets" : `/admin/widgets?page=${page}`;

/** A small picture of the page. The widgets lie where they appear in the forum. */
const listPage = (c: Ctx, error = "") => {
  const page = pageOf(c), on = `?page=${page}`, known = types(), all = W.all(), groups = new Map(db.all("SELECT id, name FROM groups").map((g) => [Number(g.id), tr(g.name)]));
  const zone = (place: W.Place) => {
    const list = all.filter((w) => w.place === place && W.isOn(w, page));
    return html`<section class="zone zone-${place}"><h2>${tr(W.PLACES[place])}</h2><ul data-zone="${place}">${list.map((w, i) => {
      const t = known.get(w.type), name = nameOf(w, t), arrow = (to: string, sign: string, label: string, may: boolean) => may ? html`<button class="act" name="to" value="${to}" title="${label}" aria-label="${label}: ${name}">${sign}</button>` : html`<span class="act off" aria-hidden="true">${sign}</span>`;
      const others = w.pages.filter((p) => p !== page).map((p) => tr(W.PAGES[p])).join(", ");
      const about = [t ? t.label && tr(t.label) !== name && tr(t.label) : tr("Its extension is off"), !w.pages.length ? tr("On no page") : others && tr`Also: ${others}`, w.groups.length > 0 && w.groups.map((g) => groups.get(g)).filter(Boolean).join(", ")].filter(Boolean).join(" · ");
      return html`<li data-widget="${w.id}"${!w.on && raw(' class="is-off"')}><div class="node"><span class="grip" title="${tr("Drag to move")}" aria-hidden="true"></span><span class="widget-name"><a href="/admin/widgets/${w.id}${on}" data-drawer>${name}</a>${!w.on && html` <span class="tag">Off</span>`}${about && html`<small>${about}</small>`}</span>
        <span class="node-acts"><form method="post" action="/admin/widgets/${w.id}/move${on}" data-live=".board">${arrow("up", "↑", tr("Move up"), i > 0)}${arrow("down", "↓", tr("Move down"), i < list.length - 1)}</form>
        <form method="post" action="/admin/widgets/${w.id}/switch${on}" data-live=".board"><button class="act" name="on" value="${w.on ? 0 : 1}">${w.on ? tr("Switch off") : tr("Switch on")}<span class="sr">: ${name}</span></button></form></span></div></li>`; })}</ul><p class="hint nothing">Drag a widget here</p></section>`;
  };
  return adminPage(c, tr("Layout"), html`${layoutTabs("/admin/widgets")}${problem(error)}<p>This is your page in small. Drag the boxes to where they belong, and press one to change it. Those without anything to show stay hidden.</p>
    <nav class="who" aria-label="Pages">${Object.entries(W.PAGES).map(([k, label]) => html`<a href="${listAt(k as W.PageKind)}"${k === page && raw(' aria-current="page"')}>${tr(label)}</a>`)}</nav>
    ${all.length < W.MAX_WIDGETS && html`<section class="stock"><h2>New widget</h2><p class="hint">Drag one to its place, or press it.</p><ul class="kinds">${[...known].filter(([, t]) => !t.pages || t.pages.includes(page)).map(([id, t]) => html`<li data-kind="${id}"><span class="grip" title="${tr("Drag to move")}" aria-hidden="true"></span><a href="/admin/widgets/new?type=${encodeURIComponent(id)}&page=${page}" data-drawer${t.description && html` title="${tr(t.description)}"`}>${icon("plus")}${tr(t.label)}</a></li>`)}</ul></section>`}
    <div class="board" data-board="${page}">${zone("top")}${zone("left")}<div class="mock" aria-hidden="true"><b>${tr("Content of the page")}</b><i></i><i></i><i></i><i></i></div>${zone("side")}${zone("below")}</div>`);
};

function formPage(c: Ctx, w: W.Widget, t: WidgetType | undefined, error = ""): Raw {
  const at = `/admin/widgets/${w.id || "new"}`, on = `?page=${pageOf(c)}`, option = t && optionOf(t, w.values), usual = t && headingOf(t, w.values);
  return adminPage(c, tr("Widgets"), html`<h2>${nameOf(w, t)}</h2><p class="up-link"><a href="${listAt(pageOf(c))}">All widgets</a></p>${problem(error)}
    ${!t ? html`<p class="note">This widget comes from an extension that is off. It appears again once the extension is on.</p>` : html`<form method="post" action="${at}${on}" class="panel form"><input type="hidden" name="type" value="${w.type}">
      ${field({ label: tr("Heading (optional)"), name: "title", value: w.title, hint: usual ? tr`Empty means: ${usual}` : undefined, attrs: 'maxlength="80"' })}${t.settings.map((s) => settingInput(c, s, option!(s.name)))}
      ${select(tr("Place"), "place", trPairs(Object.entries(W.PLACES)), w.place)}<p class="hint">On small screens, and beside articles and downloads, what stands left or right goes below the content.</p>
      <fieldset class="pick"><legend>Pages</legend>${pagesOf(t).map(([k, label]) => html`<label><input type="checkbox" name="page" value="${k}"${w.pages.includes(k as W.PageKind) && raw(" checked")}> ${tr(label)}</label>`)}</fieldset>
      <fieldset class="pick"><legend>Only for these groups. Without a choice, everyone can see it</legend>${db.all("SELECT id, name FROM groups ORDER BY id").map((g) => html`<label><input type="checkbox" name="group" value="${g.id}"${w.groups.includes(Number(g.id)) && raw(" checked")}> ${tr(g.name)}</label>`)}</fieldset>
      <label class="check"><input type="checkbox" name="on"${w.on && raw(" checked")}> Show this widget</label><button class="btn">Save widget</button></form>`}
    ${!!w.id && html`<form method="post" action="${at}/delete${on}" data-confirm="Delete “${nameOf(w, t)}”?"><button class="btn danger">Delete widget</button></form>`}`);
}
const fresh = (type: string, page: W.PageKind = "home"): [W.Widget, WidgetType] => {
  const t = types().get(type);
  if (!t) throw notFound();
  return [W.widget({ type, pages: t.pages && !t.pages.includes(page) ? t.pages : [page], place: t.place }), t];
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
  return c.redirect(listAt(w.pages.includes(pageOf(c)) ? pageOf(c) : w.pages[0]), "Widget saved.");
}

get("/admin/widgets", (c) => { c.needAdmin(); return c.html(listPage(c)); });
get("/admin/widgets/new", (c) => { c.needAdmin(); return c.html(formPage(c, ...fresh(c.q("type"), pageOf(c)))); });
post("/admin/widgets/new", (c) => save(c));
get("/admin/widgets/:id", (c) => { const w = widgetOr404(c); return c.html(formPage(c, w, types().get(w.type))); });
/** A new one, dropped at its place. Its settings come next. */
post("/admin/widgets/drop", async (c) => {
  const me = c.needAdmin(), f = await c.form(), [w, t] = fresh(f.str("type"), pageOf(c)), zone = f.str("zone");
  if (W.all().length >= W.MAX_WIDGETS) return c.html(listPage(c, "These are too many widgets."), 422);
  const id = W.save(w);
  W.move(id, () => f.int("place"), W.isPlace(zone) ? zone : undefined, pageOf(c));
  logAction(me.id, "Widget added", nameOf(w, t), `/admin/widgets/${id}`);
  return c.redirect(`/admin/widgets/${id}?page=${pageOf(c)}`, "Widget added.");
});
post("/admin/widgets/:id", (c) => save(c, widgetOr404(c)));
post("/admin/widgets/:id/move", async (c) => {
  const w = widgetOr404(c), f = await c.form(), zone = f.str("zone");
  W.move(w.id, (at) => f.has("place") ? f.int("place") : at + (f.str("to") === "up" ? -1 : 1), W.isPlace(zone) ? zone : undefined, pageOf(c));
  return c.redirect(listAt(pageOf(c)));
});
post("/admin/widgets/:id/switch", async (c) => {
  const w = widgetOr404(c), on = (await c.form()).str("on") === "1";
  W.save({ ...w, on });
  logAction(c.user!.id, "Widget changed", nameOf(w, types().get(w.type)), `/admin/widgets/${w.id}`);
  return c.redirect(listAt(pageOf(c)), on ? "The widget is on." : "The widget is off.");
});
post("/admin/widgets/:id/delete", (c) => {
  const w = widgetOr404(c);
  W.remove(w.id);
  logAction(c.user!.id, "Widget deleted", nameOf(w, types().get(w.type)), "/admin/widgets");
  return c.redirect(listAt(pageOf(c)), "Widget deleted.");
});
