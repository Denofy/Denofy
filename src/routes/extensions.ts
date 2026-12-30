/** Admin, Extensions: switching them on and off, their settings, and the files they bring for browsers. */
import { readFile } from "node:fs/promises";
import { askingMembers, cleanSetting, listExtensions, saveMemberOptions, sentSetting, exists, forget, leftBehind, manifest, publicFile, saveOptions, setEnabled, settingsOf, type Setting } from "../extension.ts";
import { logAction } from "../forum.ts";
import { html, raw, type Raw } from "../html.ts";
import * as Cat from "../catalogue.ts";
import { config } from "../config.ts";
import * as Find from "../find-extension.ts";
import { saveSettings, settings } from "../settings.ts";
import { Limiter, MIN, plural } from "../util.ts";
import { checkText, REFUSED } from "../rules.ts";
import { db } from "../db.ts";
import { get, HttpError, notFound, post, type Ctx } from "../http.ts";
import { tr, trPairs } from "../i18n.ts";
import { accountHead, field, layout, problem, select, when } from "../views/layout.ts";
import { adminPage, forumOptions } from "./admin.ts";

/** Where the catalogue is, when somebody last looked, and whether it happens every day. For extensions and themes. */
export function cataloguePart(back: string): Raw | false {
  const s = settings(), at = Number(s.catalogueAt), daily = s.catalogueCheck === "1";
  return Cat.isOn() && html`<section class="panel form"><h2>Catalogue</h2><p>Plugins and themes from others are on <a href="${config.catalogueUrl}" rel="noopener" lang="">${Cat.host()}</a>. If you want, the forum looks there and tells you about new versions of what you use. That server then sees the address of this one, but nothing about the forum or its members.</p>
    ${s.catalogueError && html`<p class="note bad">${tr`That didn't work: ${tr(s.catalogueError)}`}</p>`}
    <div class="row"><form method="post" action="/admin/catalogue/look"><input type="hidden" name="back" value="${back}"><button class="btn quiet">Look now</button></form><form method="post" action="/admin/catalogue/daily"><input type="hidden" name="back" value="${back}"><button class="btn quiet" name="daily" value="${daily ? 0 : 1}">${daily ? tr("Don't look every day") : tr("Look once a day")}</button></form></div>
    ${at > 0 && html`<p class="hint">Last looked ${when(at)}</p>`}</section>`;
}
const backTo = (s: string) => s === "themes" ? "/admin/themes" : "/admin/extensions";
const often = new Limiter(10, 10 * MIN);
post("/admin/catalogue/look", async (c) => {
  const me = c.needAdmin(), f = await c.form();
  if (!Cat.isOn()) throw notFound();
  if (often.blocked(String(me.id))) throw new HttpError(429, "Too many attempts. Wait a few minutes.");
  often.hit(String(me.id));
  await Cat.look();
  return c.redirect(backTo(f.str("back")));
});
post("/admin/catalogue/daily", async (c) => {
  const me = c.needAdmin(), f = await c.form(), on = f.str("daily") === "1";
  saveSettings({ catalogueCheck: on ? "1" : "0" });
  logAction(me.id, "Settings changed", tr("Catalogue"), backTo(f.str("back")));
  return c.redirect(backTo(f.str("back")), "Saved.");
});

/** The search for a broken extension takes several steps, and between them somebody looks at the forum. */
function searchPart(on: number): Raw | false {
  const s = Find.search();
  if (s) return html`<section class="note points"><h2>Looking for the extension that breaks something</h2>
    <p>${s.on.length ? tr`${s.suspects.length} extensions could still be it. Half of them are on now.` : tr("All extensions are off now.")} Open the page where something went wrong, in another tab, and look whether the problem is still there.</p>
    <form method="post" action="/admin/extensions/search" class="row"><button class="btn" name="still" value="1">It is still there</button><button class="btn" name="still" value="0">It is gone</button><button class="btn quiet" name="stop" value="1">Stop and switch everything on again</button></form>
    <p class="hint">${tr`About ${plural(Find.left(s), "more step", "more steps")}. Visitors have to do without some functions meanwhile.`}</p></section>`;
  return on > 1 && !config.safeMode && html`<form method="post" action="/admin/extensions/search" class="panel form"><h2>Something is broken?</h2><p>The forum can find out which extension it is: it switches all of them off, then on again step by step, and asks you every time whether the problem is still there. Their settings and data stay.</p><button class="btn quiet" name="begin" value="1">Look for the extension</button></form>`;
}
post("/admin/extensions/search", async (c) => {
  const me = c.needAdmin(), f = await c.form(), AT = "/admin/extensions";
  if (f.has("begin")) { if (!await Find.begin()) throw notFound(); logAction(me.id, "Looking for a broken extension", tr("Extensions"), AT); return c.redirect(AT); }
  if (!Find.search()) return c.redirect(AT);
  if (f.has("stop")) { await Find.end(); return c.redirect(AT, "Everything is on again."); }
  const who = await Find.answer(f.str("still") === "1");
  if (who === undefined) return c.redirect(AT);
  if (!who) return c.redirect(AT, "It isn't an extension, because the problem was there without any. All of them are on again.");
  logAction(me.id, "Extension disabled", who, AT);
  return c.redirect(AT, tr`It is “${who}”. It stays off, all others that work without it are on again.`);
});

const list = (c: Ctx, error = "") => {
  const all = listExtensions(), left = leftBehind(), fresh = new Map(Cat.updates().filter((u) => u.kind === "plugin").map((u) => [u.here, u.offer]));
  return adminPage(c, "Extensions", html`${problem(error)}<p>Extensions add functions. They live in the folder <code>extensions</code> and have full access to the server, so only enable code from a source you trust.</p>${searchPart(all.filter((x) => x.enabled).length)}
    <h2 class="sr">Installed</h2>${all.length ? html`<ul class="shelf">${all.map((x) => html`<li class="panel"><h3>${tr(x.name)}${x.running && html` <span class="tag good">On</span>`}${x.official && html` <span class="tag" title="Made by Denofy and updated together with it">Official</span>`}</h3><p>${tr(x.description)}</p>
      <p class="hint">${x.version && tr`Version ${x.version}`}${x.author && tr` by ${x.author}`}${x.homepage && html` · <a href="${x.homepage}" rel="noopener">Website</a>`}</p>${fresh.has(x.id) && html`<p class="note"><b>${tr`Version ${fresh.get(x.id)!.version} is available.`}</b> <a href="${fresh.get(x.id)!.url}" rel="noopener">Get it from the catalogue</a></p>`}${x.error && html`<p class="note bad">${tr(x.error)}</p>`}
      <form method="post" action="/admin/extensions/${x.id}" class="row"><button class="btn small${x.enabled ? " quiet" : ""}" name="on" value="${x.enabled ? 0 : 1}">${x.enabled ? tr("Switch off") : tr("Switch on")}<span class="sr">: ${tr(x.name)}</span></button>${x.enabled && !x.running && html`<button class="btn small" name="on" value="1">Try again</button>`}${x.settings && html`<a class="btn quiet small" href="/admin/extensions/${x.id}">Settings<span class="sr">: ${tr(x.name)}</span></a>`}</form></li>`)}</ul>`
    : html`<p class="empty panel">No extensions found.</p>`}
    ${left.length > 0 && html`<section class="panel form"><h2>What is left of extensions that are off</h2><p>It stays in the database, so that nothing is missing when you switch them on again. Data about members is in there until you delete it.</p><ul class="points">${left.map((x) => html`<li><b>${x.id}</b> <a href="/admin/extensions/${x.id}/forget">Delete its data<span class="sr">: ${x.id}</span></a></li>`)}</ul></section>`}
    ${cataloguePart("extensions")}<p class="hint">How to write your own is explained in docs/EXTENSIONS.md. If one breaks the forum, start the server with SAFE_MODE=1 and switch it off here.</p>`);
};
get("/admin/extensions", (c) => { c.needAdmin(); return c.html(list(c)); });
post("/admin/extensions/:name", async (c) => {
  const me = c.needAdmin(), id = c.params.name, on = (await c.form()).str("on") === "1";
  if (!exists(id)) throw notFound();
  if (Find.search()) throw new HttpError(409, "Finish the search for the broken extension first.");
  const error = await setEnabled(id, on);
  if (error) return c.html(list(c, error), 422);
  logAction(me.id, on ? "Extension enabled" : "Extension disabled", id, "/admin/extensions");
  return c.redirect(on && settingsOf(id) ? `/admin/extensions/${id}` : "/admin/extensions", on ? "The extension is on." : "The extension is off.");
});

const leftOr404 = (c: Ctx) => { const x = leftBehind().find((l) => l.id === c.params.name); if (!x) throw notFound(); return x; };
const forgetPage = (c: Ctx, error = "") => { const x = leftOr404(c); return adminPage(c, "Extensions", html`<h2>${tr`Delete the data of “${x.id}”`}</h2>${problem(error)}
  <form method="post" action="/admin/extensions/${x.id}/forget" class="panel form"><p>Its settings, what members have chosen in it, and its tables with everything in them go for good. Only a backup can bring them back.</p>
    ${x.tables.length > 0 && html`<p>${tr`Tables: ${x.tables.join(", ")}`}</p>`}<label class="check"><input type="checkbox" name="sure" required> I want to delete this for good</label><div class="row"><button class="btn danger">Delete the data</button><a class="btn quiet" href="/admin/extensions">Cancel</a></div></form>`); };
get("/admin/extensions/:name/forget", (c) => { c.needAdmin(); return c.html(forgetPage(c)); });
post("/admin/extensions/:name/forget", async (c) => {
  const me = c.needAdmin(), f = await c.form(), { id } = leftOr404(c);
  if (Find.search()) throw new HttpError(409, "Finish the search for the broken extension first.");
  if (!f.has("sure")) return c.html(forgetPage(c, "Tick the box if you really want that."), 422);
  const error = await forget(id);
  if (error) throw new HttpError(409, error);
  logAction(me.id, "Data of an extension deleted", id, "/admin/extensions");
  return c.redirect("/admin/extensions", "The data of the extension was deleted.");
});

/** The field for one setting, also for widgets. */
export const settingInput = (c: Ctx, s: Setting, value: string): Raw => {
  const hint = s.hint && tr(s.hint), label = tr(s.label), name = `s-${s.name}`;
  const under = hint && html`<small id="h-${name}">${hint}</small>`;
  if (s.type === "yesno") return html`<div class="field"><label><input type="checkbox" name="${name}" value="1"${value === "1" && raw(" checked")}> ${label}</label>${under}</div>`;
  if (s.type === "long") return html`<div class="field"><label for="f-${name}">${label}</label><textarea id="f-${name}" name="${name}" rows="8" maxlength="${s.max ?? 20_000}"${hint && html` aria-describedby="h-${name}"`}>${"\n"}${value}</textarea>${under}</div>`;
  if (s.type === "choice") return html`${select(label, name, trPairs(s.choices ?? []), value)}${hint && html`<p class="hint">${hint}</p>`}`;
  if (s.type === "groups") { const on = value.split(","); return html`<fieldset class="pick"><legend>${label}</legend>${db.all("SELECT id, name FROM groups ORDER BY id").map((g) => html`<label><input type="checkbox" name="${name}" value="${g.id}"${on.includes(String(g.id)) && raw(" checked")}> ${tr(g.name)}</label>`)}</fieldset>${hint && html`<p class="hint">${hint}</p>`}<p class="hint">Full administrators are always included.</p>`; }
  if (s.type === "forum") return html`${select(label, name, forumOptions(c, tr(s.none ?? "None"), value), value)}${hint && html`<p class="hint">${hint}</p>`}`;
  return field({ label, name, value, hint: hint || undefined, type: s.type === "number" ? "number" : "text", attrs: s.type === "number" ? `min="${Number(s.min ?? 0)}" max="${Number(s.max ?? 1_000_000)}" step="any"` : `maxlength="${Number(s.max ?? 300)}"` });
};
const known = (c: Ctx) => { const x = settingsOf(c.params.name); if (!x) throw notFound(); return x; };
get("/admin/extensions/:name", (c) => {
  c.needAdmin();
  const { list, value } = known(c), m = manifest(c.params.name);
  return c.html(adminPage(c, "Extensions", html`<h2>${tr(m.name)}</h2><p>${tr(m.description)}</p>
    <form method="post" action="/admin/extensions/${c.params.name}/settings" class="panel form">${list.map((s) => settingInput(c, s, value(s.name)))}<button class="btn">Save settings</button></form><p class="up-link"><a href="/admin/extensions">All extensions</a></p>`));
});
post("/admin/extensions/:name/settings", async (c) => {
  const me = c.needAdmin(), { list } = known(c), f = await c.form();
  saveOptions(c.params.name, Object.fromEntries(list.map((s) => [s.name, cleanSetting(s, sentSetting(s, f))])));
  logAction(me.id, "Extension changed", c.params.name, `/admin/extensions/${c.params.name}`);
  return c.redirect(`/admin/extensions/${c.params.name}`, "Settings saved.");
});

/* What members choose for themselves */
const memberPage = (c: Ctx, error = "", at = "", given?: (name: string) => string) => {
  const u = c.need(), all = askingMembers();
  if (!all.length) throw notFound();
  return layout(c, { title: tr("Extensions"), narrow: true, body: html`${accountHead(c)}<h2>Extensions</h2>${problem(error)}
    ${all.map((x) => html`<form method="post" action="/account/extensions/${x.id}" class="panel form"><h3>${tr(x.name)}</h3>${x.list.map((s) => settingInput(c, s, given && x.id === at ? given(s.name) : x.value(u.id, s.name)))}<button class="btn">Save settings</button></form>`)}` });
};
get("/account/extensions", (c) => c.html(memberPage(c)));
post("/account/extensions/:name", async (c) => {
  const u = c.need(), f = await c.form(), x = askingMembers().find((e) => e.id === c.params.name);
  if (!x) throw notFound();
  const again = (error: string) => c.html(memberPage(c, error, x.id, (name) => f.text(`s-${name}`)), 422);
  let values: Record<string, string>;
  try { values = Object.fromEntries(x.list.map((s) => [s.name, cleanSetting(s, sentSetting(s, f))])); } catch (e) { if (e instanceof HttpError) return again(e.message); throw e; }
  // Others may see it, so the same rules hold as for a profile
  if (!c.access.team("fast") && checkText(x.list.filter((s) => !s.type || s.type === "text" || s.type === "long").map((s) => values[s.name]).join(" "))) return again(REFUSED);
  saveMemberOptions(x.id, u.id, values);
  return c.redirect("/account/extensions", "Settings saved.");
});

get("/ext/:name/:file", async (c) => {
  const f = publicFile(c.params.name, c.params.file);
  if (!f) throw notFound();
  return { status: 200, headers: { "Content-Type": f.type, "Cache-Control": c.q("v") && !config.dev ? "public, max-age=31536000, immutable" : "no-cache" }, body: await readFile(f.path) };
});
