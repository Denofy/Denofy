/** Admin, Main menu: which entries there are, in which order, and who sees them. */
import { tr, trPairs } from "../i18n.ts";
import { get, post, type Ctx, type Form } from "../http.ts";
import { GUEST } from "../access.ts";
import { html, raw, type Raw } from "../html.ts";
import { db } from "../db.ts";
import { logAction } from "../forum.ts";
import { isSymbol, SYMBOLS, symbol, icon } from "../icons.ts";
import { arranged, entries, inOrder, isOwn, problemWith, type Entry, type Item, type Who } from "../menu.ts";
import { guest } from "../seo.ts";
import { saveSettings, settings } from "../settings.ts";
import { ownLinks, problem, usualMenu } from "../views/layout.ts";
import { adder, adminPage, layoutTabs } from "../views/admin.ts";

const WHO: [Who, string][] = [["all", "Everyone"], ["guests", "Only guests"], ["members", "Only members"], ["groups", "Only certain groups"]];
const NEW = "fresh";
const blank = (key: string, more: Partial<Entry> = {}): Entry => ({ key, label: "", sign: "", href: "", show: true, under: "", who: "all", groups: [], ...more });
const freeKey = (list: Entry[]) => `own:${1 + Math.max(0, ...list.filter((e) => isOwn(e.key)).map((e) => Number(e.key.slice(4)) || 0))}`;

/** The usual entries, as this administrator would see them. */
const usual = (c: Ctx) => usualMenu(c.access, "/admin/menu");
/** What was saved, and what came up since. Without anything, the usual menu with the lines that older versions kept. */
function now(c: Ctx): Entry[] {
  const saved = entries(), own = saved.length ? [] : ownLinks(settings().menuLinks);
  const list = [...saved, ...usual(c).filter((x) => !saved.some((e) => e.key === x.key)).map((x) => blank(x.key!))];
  for (const x of own) list.push(blank(freeKey(list), { label: x.label, href: x.href, sign: x.sign ?? "" }));
  return inOrder(list);
}
const line = (x: Item): Raw => html`<li>${x.sign ? symbol(x.sign) : icon(x.icon)} ${x.label}${x.subs && html`<ul>${x.subs.map(line)}</ul>`}</li>`;
function preview(c: Ctx, list: Entry[]): Raw {
  const a = guest(), views: [string, Item[]][] = [[tr("Guests"), arranged(usualMenu(a, ""), list, a)], [tr("You"), arranged(usual(c), list, c.access)]];
  return html`<section class="panel form" id="preview"><h2>Preview</h2><p class="hint">Nothing is saved yet.</p><div class="menu-preview">${views.map(([who, items]) => html`<div><h3>${who}</h3><ul>${items.map(line)}</ul></div>`)}</div></section>`;
}

function page(c: Ctx, list: Entry[], x: { error?: string; preview?: boolean; moved?: string; fresh?: Entry } = {}): Raw {
  const names = new Map(usual(c).map((i) => [i.key!, i])), groups = db.all("SELECT id, name FROM groups WHERE id <> ? ORDER BY id", GUEST), nameOf = (e: Entry) => e.label || names.get(e.key)?.label || e.key;
  const input = (e: Entry, i: number | string, what: string, label: string, value: string, attrs = "") => html`<div class="field"><label for="m-${what}-${i}">${label}</label><input id="m-${what}-${i}" name="${what}-${i}" value="${value}" ${raw(attrs)}></div>`;
  const pick = (what: string, i: number | string, label: string, options: [string, string][], value: string) => html`<div class="field"><label for="m-${what}-${i}">${label}</label><select id="m-${what}-${i}" name="${what}-${i}">${options.map(([v, l]) => html`<option value="${v}"${v === value && raw(" selected")}>${l}</option>`)}</select></div>`;
  const signs: [string, string][] = [["", tr("As usual")], ...Object.entries(SYMBOLS).map(([k, s]): [string, string] => [k, tr(s.label)])];
  const fields = (e: Entry, i: number | string) => html`<div class="grid">
      ${input(e, i, "label", tr("Name"), e.label, `maxlength="40"${names.has(e.key) ? "" : ' autocomplete="off"'}`)}
      ${(isOwn(e.key) || e.key === NEW) && input(e, i, "href", tr("Address"), e.href, 'maxlength="500" spellcheck="false"')}
      ${pick("sign", i, tr("Symbol"), signs, e.sign)}
      ${pick("under", i, tr("Below"), [["", tr("Nothing, it stands in the menu itself")], ...list.filter((o) => !o.under && o.key !== e.key).map((o): [string, string] => [o.key, nameOf(o)])], e.under)}
      ${pick("who", i, tr("Who sees it"), trPairs(WHO), e.who)}</div>
      <fieldset class="row"><legend>${tr("Groups, for “Only certain groups”")}</legend>${groups.map((g) => html`<label class="check"><input type="checkbox" name="group-${i}" value="${g.id}"${e.groups.includes(Number(g.id)) && raw(" checked")}> ${tr(g.name)}</label>`)}</fieldset>`;
  const level = (e: Entry) => list.filter((o) => o.under === e.under);
  // What stands below an entry is inside of it, so both move together
  const row = (e: Entry): Raw => { const i = list.indexOf(e), name = nameOf(e), inside = e.under ? [] : list.filter((o) => o.under === e.key), usualOne = names.get(e.key); return html`<li id="e-${i}"${!e.show && raw(' class="off"')}><input type="hidden" name="at-${i}" value="${i + 1}">
        <div class="panel"><div class="row"><span class="grip" aria-hidden="true"></span><span class="plate" aria-hidden="true">${e.sign || usualOne?.sign ? symbol(e.sign || usualOne!.sign!) : icon(usualOne?.icon ?? "dot")}</span><strong>${name}</strong>
          <span class="push row"><label class="check"><input class="switch" type="checkbox" name="show-${i}"${e.show && raw(" checked")}> Show<span class="sr"> ${name}</span></label>
          <button class="act" name="do" value="up:${e.key}"${level(e)[0] === e && raw(" disabled")}${x.moved === `up:${e.key}` && raw(" autofocus")} aria-label="${tr`Move ${name} up`}">↑</button><button class="act" name="do" value="down:${e.key}"${level(e).at(-1) === e && raw(" disabled")}${x.moved === `down:${e.key}` && raw(" autofocus")} aria-label="${tr`Move ${name} down`}">↓</button></span></div>
        <details${x.error && problemWith([...list.filter((o) => o.key === e.under), e]) === x.error && raw(" open")}><summary>Name, symbol, place and who sees it<span class="sr"> (${name})</span></summary>${usualOne && html`<p class="hint">${tr`Without a name of your own it is called “${usualOne.label}”, in the language of each reader.`}</p>`}${fields(e, i)}
          ${isOwn(e.key) && html`<label class="check"><input type="checkbox" name="gone-${i}"> Remove this entry</label>`}${!isOwn(e.key) && !usualOne && html`<p class="hint">Not in use at the moment, for example because its page or extension is off.</p>`}</details></div>${inside.length > 0 && html`<ol>${inside.map(row)}</ol>`}</li>`; };
  return adminPage(c, tr("Layout"), html`${layoutTabs("/admin/menu")}${problem(x.error)}${x.preview && preview(c, list)}
    <p>What stands at the top of every page, and in the menu on phones. Drag the entries into the order you like. Hiding one doesn't lock the page behind it: who may see that is decided by the permissions.</p>
    <form method="post" action="/admin/menu" data-menu><button class="sr" tabindex="-1" name="do" value="preview" aria-hidden="true">Preview</button>${list.map((e) => html`<input type="hidden" name="key" value="${e.key}">`)}
      <ol class="menu-list">${list.filter((e) => !e.under || !list.some((o) => o.key === e.under && !o.under)).map(row)}</ol>
      ${adder(tr("New entry"), x.fresh, html`<section class="panel form"><h2>New entry</h2><p class="hint">Leave out the address if it should only open what stands below it. Until something does, nobody sees it.</p>${fields(x.fresh ?? blank(NEW), NEW)}</section>`)}
      <div class="savebar"><button class="btn">${tr("Save")}</button><button class="btn quiet" name="do" value="preview">Preview</button><span class="hint" data-unsaved hidden>There are changes you haven't saved.</span></div></form>
    ${entries().length > 0 && html`<form method="post" action="/admin/menu" class="panel form" data-confirm="Go back to the standard menu? Your order, names and entries are lost."><h2>Standard menu</h2><p>Every entry in its usual place, with its usual name.</p><button class="btn quiet" name="do" value="reset">Back to the standard menu</button></form>`}`);
}

function read(c: Ctx, f: Form): { list: Entry[]; fresh?: Entry } {
  const keys = f.all("key").slice(0, 100), known = new Set(now(c).map((e) => e.key)), ids = new Set(db.all("SELECT id FROM groups").map((g) => Number(g.id)));
  const one = (key: string, i: number | string): Entry => {
    const who = f.str(`who-${i}`), sign = f.str(`sign-${i}`, 40);
    return { key, label: f.str(`label-${i}`, 40), sign: isSymbol(sign) ? sign : "", href: isOwn(key) ? f.str(`href-${i}`, 500) : "", show: i === NEW || f.has(`show-${i}`), under: f.str(`under-${i}`, 600), who: WHO.some(([w]) => w === who) ? who as Who : "all", groups: f.ints(`group-${i}`).filter((g) => ids.has(g)) };
  };
  const at = (i: number) => f.int(`at-${i}`) || 99;
  const list = keys.map((key, i) => ({ key, i })).filter(({ key, i }) => (known.has(key) || /^own:\d{1,6}$/.test(key)) && keys.indexOf(key) === i && !f.has(`gone-${i}`))
    .sort((a, b) => at(a.i) - at(b.i) || a.i - b.i).map(({ key, i }) => one(key, i));
  // What stood below an entry that was removed moves up
  const gone = new Set(keys.filter((_, i) => f.has(`gone-${i}`)));
  for (const e of list) if (gone.has(e.under)) e.under = "";
  const fresh = f.str("label-fresh", 40) || f.str("href-fresh", 500) ? one(freeKey(list), NEW) : undefined;
  return { list: inOrder(list), fresh };
}

get("/admin/menu", (c) => { c.needAdmin(); return c.html(page(c, now(c))); });
post("/admin/menu", async (c) => {
  const me = c.needAdmin(), f = await c.form(), what = f.str("do", 600);
  if (what === "reset") {
    saveSettings({ mainMenu: "" }); logAction(me.id, "Main menu changed", tr("Back to the standard menu"), "/admin/menu");
    return c.redirect("/admin/menu", "The standard menu is back.");
  }
  const { list, fresh } = read(c, f), move = /^(up|down):(.+)$/.exec(what);
  if (move) {
    const e = list.find((x) => x.key === move[2]), level = list.filter((x) => x.under === e?.under), other = level[level.indexOf(e!) + (move[1] === "up" ? -1 : 1)];
    if (e && other) { const i = list.indexOf(e), j = list.indexOf(other); [list[i], list[j]] = [other, e]; }
    return c.html(page(c, inOrder(list), { moved: what, fresh }));
  }
  const all = inOrder(fresh ? [...list, fresh] : list), error = problemWith(all);
  if (error) return c.html(page(c, list, { error, fresh }), 422);
  if (what === "preview") return c.html(page(c, all, { preview: true }));
  saveSettings({ mainMenu: JSON.stringify(all) });
  logAction(me.id, "Main menu changed", "", "/admin/menu");
  return c.redirect("/admin/menu", "The menu is saved.");
});
