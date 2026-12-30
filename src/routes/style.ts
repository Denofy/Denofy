/** Admin, Style: colours, fonts, logo and own CSS. Also what makes the forum installable as an app. */
import { language, tr, trPairs } from "../i18n.ts";
import { get, notFound, post, type Ctx, type Form } from "../http.ts";
import { html, raw, spoken } from "../html.ts";
import { db } from "../db.ts";
import { changeSettings, logAction } from "../forum.ts";
import { saveSettings, settings } from "../settings.ts";
import { accents, asset, ASSETS, barColor, CORNERS, FONTS, isColor, kindOf, lookCss, saveAsset, styleSheet, themeCss, WIDTHS, type Look } from "../style.ts";
import { cssProblem, hasTheme, loadsForeign, theme } from "../themes.ts";
import { fmt } from "../util.ts";
import { field, ownLinks, problem, socialLinks, select, themeOf } from "../views/layout.ts";
import { adminPage, layoutTabs, saveBar, tabs } from "../views/admin.ts";
import { forumOptions } from "./admin.ts";

const CSS = { "Content-Type": "text/css; charset=utf-8" };

get("/style.css", (c) => ({ status: 200, headers: { ...CSS, "Cache-Control": c.q("v") ? "public, max-age=31536000, immutable" : "no-cache" }, body: styleSheet(hasTheme(c.q("theme")) ? c.q("theme") : undefined, c.q("plain") !== "1", c.q("try") === "1") }));
get("/asset/:name", (c) => {
  const a = db.get("SELECT * FROM assets WHERE name = ?", c.params.name);
  if (!a) throw notFound();
  return { status: 200, headers: { "Content-Type": a.mime, "Cache-Control": "public, max-age=31536000, immutable", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" }, body: Buffer.from(a.data) };
});

const pick = (all: Record<string, unknown>, value: string, other: string) => Object.hasOwn(all, value) ? value : other;
const color = (value: string, other: string) => isColor(value) ? value.toLowerCase() : other;
function lookOf(read: (name: string) => string): Look {
  return { accent: pick(accents(), read("accent"), ""), colorBar: color(read("colorBar"), "#174a38"), colorAccent: color(read("colorAccent"), "#17634a"),
    font: pick(FONTS, read("font"), ""), fontHeads: pick(FONTS, read("fontHeads"), ""), corners: pick(CORNERS, read("corners"), ""), width: pick(WIDTHS, read("width"), ""), header: ["plain", "color"].includes(read("header")) ? read("header") : "", menu: ["top", "side"].includes(read("menu")) ? read("menu") : "", posts: ["flow", "column"].includes(read("posts")) ? read("posts") : "" };
}

const SIZE = (n: number) => `${fmt(Math.round(n / 1000))} kB`;
function upload(name: string, title: string, hint: string, show: boolean) {
  const at = asset(name);
  return html`<section class="panel form"><h2>${title}</h2>${show && at && html`<p class="logo-now"><img src="${at}" alt="${title}"></p>`}
    <div data-asset="${name}"><label class="btn quiet" for="a-${name}">Choose file</label> <input class="sr" id="a-${name}" type="file" accept="${name === "font" ? ".woff2" : ASSETS[name].types.join(",")}">
    <p class="hint" role="status">${hint}</p></div>
    ${at && html`<form method="post" action="/admin/style/${name}/remove"><button class="btn quiet">Remove</button></form>`}</section>`;
}
const styleTabs = (now: string) => tabs(tr("Style"), [["/admin/style", tr("Colours and fonts")], ["/admin/style/files", tr("Logo and font file")], ["/admin/style/css", tr("Own CSS")]], now);
function page(c: Ctx, error = "") {
  const s = settings(), fonts = trPairs(Object.entries(FONTS).map(([k, [label]]): [string, string] => [k, label]));
  return adminPage(c, "Style", html`${styleTabs("/admin/style")}${problem(error)}
    <form method="post" class="panel form" data-look><h2>Colours and fonts</h2><p>These change the theme <b>${tr(theme(s.theme).name)}</b>. With JavaScript, this page shows your choice right away. Others see it once you save.</p>
      ${select(tr("Colours"), "accent", trPairs(Object.entries(accents())), s.accent)}
      <div class="row colors"><div class="field"><label for="f-colorBar">Your colour for the header</label><input id="f-colorBar" name="colorBar" type="color" value="${s.colorBar}"></div>
      <div class="field"><label for="f-colorAccent">Your colour for links and buttons</label><input id="f-colorAccent" name="colorAccent" type="color" value="${s.colorAccent}"></div></div>
      <p class="hint">Colours that would be hard to read are made darker, or lighter in dark mode.</p>
      ${select(tr("Font"), "font", fonts, s.font)}${select(tr("Font for headings"), "fontHeads", fonts, s.fontHeads)}
      ${select(tr("Menu"), "menu", [["", tr("As the theme has it")], ["top", tr("At the top")], ["side", tr("At the left, with all forums")]], s.menu)}<p class="hint">On phones, the menu is always at the bottom. You see this change once you have saved.</p>
      ${select(tr("Author of a post"), "posts", [["", tr("As the theme has it")], ["flow", tr("Above the text")], ["column", tr("In a column of their own, with picture and rank")]], s.posts)}
      ${select(tr("Header"), "header", [["", tr("As the theme has it")], ["plain", tr("Like the panels")], ["color", tr("In the colour for the header")]], s.header)}
      ${select(tr("Corners"), "corners", trPairs(Object.entries(CORNERS)), s.corners)}${select(tr("Width of the pages"), "width", trPairs(Object.entries(WIDTHS)), s.width)}
      ${saveBar(tr("Save style"))}</form>`);
}
const filesPage = (c: Ctx) => adminPage(c, "Style", html`${styleTabs("/admin/style/files")}
    ${upload("logo", tr("Logo"), tr`Shown in the header instead of the name, up to 36 pixels high. PNG, JPEG, WebP or SVG up to ${SIZE(ASSETS.logo.max)}.`, true)}
    ${upload("icon", tr("Icon"), tr("For browser tabs and the app on the phone. Will be cropped to a square of 512 pixels, so leave some space around your sign."), true)}
    ${upload("font", tr("Font file"), tr`WOFF2 up to ${SIZE(ASSETS.font.max)}. Check that its licence allows use on websites, then choose “Your own” under “Colours and fonts”.`, false)}`);
const cssPage = (c: Ctx, error = "", css = settings().css) => adminPage(c, "Style", html`${styleTabs("/admin/style/css")}${problem(error)}
    <form method="post" action="/admin/style/css" class="panel form"><h2>Own CSS</h2>
      <div class="field"><label for="f-css">CSS for all pages</label><textarea id="f-css" name="css" rows="14" class="mono" spellcheck="false" aria-describedby="h-css">${"\n"}${css}</textarea>
      <small id="h-css">This page doesn't use it, so you can always repair mistakes here. The names of classes can change with updates, the variables listed in https://docs.denofy.com/reference/themes don't.</small></div>
      <button class="btn">Save CSS</button></form>`);
get("/admin/style", (c) => { c.needAdmin(); return c.html(page(c)); });
get("/admin/style/files", (c) => { c.needAdmin(); return c.html(filesPage(c)); });
get("/admin/style/css", (c) => { c.needAdmin(); return c.html(cssPage(c)); });
get("/admin/style/preview.css", (c) => { c.needAdmin(); return { status: 200, headers: { ...CSS, "Cache-Control": "no-store" }, body: themeCss(theme(themeOf(c))) + "\n" + lookCss(lookOf((n) => c.q(n)), theme(themeOf(c))) }; });
post("/admin/style", async (c) => {
  const me = c.needAdmin(), f: Form = await c.form(), look = lookOf((n) => f.str(n));
  if ((look.font === "own" || look.fontHeads === "own") && !asset("font")) return c.html(page(c, "Upload your font first."), 422);
  changeSettings(me.id, { ...look }, "/admin/style", "Style changed");
  return c.redirect("/admin/style", "Style saved.");
});
post("/admin/style/css", async (c) => {
  const me = c.needAdmin(), css = (await c.form()).text("css");
  // With addresses elsewhere, CSS can tell another site what others have in their fields
  const wrong = cssProblem(css) || (!c.access.isAdmin && loadsForeign(css) ? tr("Only full administrators can load something from other sites here.") : "");
  if (wrong) return c.html(cssPage(c, wrong, css), 422);
  saveSettings({ css });
  logAction(me.id, "Style changed", tr("Own CSS"), "/admin/style/css");
  return c.redirect("/admin/style/css", "CSS saved.");
});
post("/admin/style/:name", async (c) => {
  const me = c.needAdmin(), rule = Object.hasOwn(ASSETS, c.params.name) ? ASSETS[c.params.name] : undefined;
  if (!rule) throw notFound();
  const data = await c.raw(rule.max), mime = kindOf(data);
  if (!rule.types.includes(mime)) return c.json({ error: tr("This type of file doesn't work here.") }, 422);
  saveAsset(c.params.name, mime, data);
  logAction(me.id, "Style changed", c.params.name, "/admin/style");
  return c.json({ ok: true });
});
post("/admin/style/:name/remove", (c) => {
  const me = c.needAdmin(), s = settings();
  if (!Object.hasOwn(ASSETS, c.params.name)) throw notFound();
  db.run("DELETE FROM assets WHERE name = ?", c.params.name);
  if (c.params.name === "font") saveSettings({ font: s.font === "own" ? "" : s.font, fontHeads: s.fontHeads === "own" ? "" : s.fontHeads });
  logAction(me.id, "Style changed", c.params.name, "/admin/style");
  return c.redirect(c.params.name === "banner" ? "/admin/home" : "/admin/style/files", "Removed.");
});

/* ---------- First page and menu ---------- */

type Texts = Record<string, string>;
const homePage = (c: Ctx, error = "", v: Texts = settings()) => adminPage(c, tr("Layout"), html`${layoutTabs("/admin/home")}${problem(error)}
    ${upload("banner", tr("Picture on the first page"), tr`A wide picture behind the heading, best at 1600 by 500 pixels. It is darkened behind the text so that it stays readable. JPEG, PNG or WebP up to ${SIZE(ASSETS.banner.max)}.`, true)}
    <form method="post"><section class="panel form"><h2>First page</h2>
      ${field({ label: tr("Heading"), name: "tagline", value: v.tagline, attrs: 'maxlength="120"' })}
      ${field({ label: tr("Text below"), name: "bannerText", value: v.bannerText, attrs: 'maxlength="200"' })}
      ${select(tr("Show the latest news from this forum"), "newsForum", forumOptions(c, tr("None"), v.newsForum), v.newsForum)}
      <p class="hint">The newest topic with its first picture, and a link to all of them. Only for those who can see the forum.</p></section>
    ${saveBar(tr("Save"))}</form>`);
const footerPage = (c: Ctx, error = "", v: Texts = settings()) => {
  const lines = (label: string, name: string, hint: string) => html`<div class="field"><label for="f-${name}">${label}</label><textarea id="f-${name}" name="${name}" rows="4" maxlength="2000" spellcheck="false" aria-describedby="h-${name}">${"\n"}${v[name]}</textarea><small id="h-${name}">${hint}</small></div>`;
  return adminPage(c, tr("Layout"), html`${layoutTabs("/admin/home/footer")}${problem(error)}
    <form method="post"><section class="panel form"><h2>Footer</h2>
      ${field({ label: tr("A few words about the forum"), name: "footerText", value: v.footerText, hint: tr("Without them, the heading of the first page appears."), attrs: 'maxlength="300"' })}
      ${lines(tr("More links in the footer"), "footerLinks", tr("One per line: name and address with a vertical line between them. Example: Wiki | https://wiki.example.org"))}
      ${lines(tr("Your profiles elsewhere"), "socialLinks", tr("One address per line, starting with https. The sign of the site appears by itself, for example for Discord, YouTube or Instagram."))}</section>
    ${saveBar(tr("Save"))}</form>`);
};
get("/admin/home", (c) => { c.needAdmin(); return c.html(homePage(c)); });
get("/admin/home/footer", (c) => { c.needAdmin(); return c.html(footerPage(c)); });
post("/admin/home", async (c) => {
  const me = c.needAdmin(), f = await c.form();
  changeSettings(me.id, { tagline: f.str("tagline", 120), bannerText: f.str("bannerText", 200), newsForum: String(c.access.nodes.get(f.int("newsForum"))?.id ?? 0) }, "/admin/home");
  return c.redirect("/admin/home", "Settings saved.");
});
post("/admin/home/footer", async (c) => {
  const me = c.needAdmin(), f = await c.form(), text = (n: string) => f.text(n).slice(0, 2000).trim();
  const v = { footerText: f.str("footerText", 300), footerLinks: text("footerLinks"), socialLinks: text("socialLinks") };
  const bad = (lines: string, good: (l: string) => unknown[]) => lines.split("\n").find((l) => l.trim() && !good(l).length);
  const wrong = bad(v.footerLinks, ownLinks) ?? bad(v.socialLinks, socialLinks);
  if (wrong) return c.html(footerPage(c, tr`This line doesn't work: “${wrong.trim()}”. Nothing was saved.`, v), 422);
  changeSettings(me.id, v, "/admin/home/footer");
  return c.redirect("/admin/home/footer", "Settings saved.");
});

/* ---------- App ---------- */

get("/manifest.webmanifest", () => {
  const s = settings(), own = asset("icon");
  return { status: 200, headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" }, body: JSON.stringify({
    id: "/", name: s.name, short_name: s.name.length > 12 ? s.name.split(" ")[0].slice(0, 12) : s.name, description: tr(s.tagline), lang: language(), start_url: "/", scope: "/", display: "standalone",
    theme_color: barColor(), background_color: barColor(),
    icons: own ? [{ src: own, sizes: "512x512", type: "image/png", purpose: "any" }, { src: own, sizes: "512x512", type: "image/png", purpose: "maskable" }]
      : [{ src: "/static/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/static/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/static/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
    shortcuts: [{ name: tr("New"), url: "/new" }, { name: tr("Messages"), url: "/messages" }, { name: tr("Notifications"), url: "/notifications" }],
  }) };
});
/** Kept on the device by the service worker, so it must not contain anything personal. */
get("/offline", (c) => c.html(html`<html ${spoken()}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${tr("No connection")}</title><meta name="robots" content="noindex">
  <link rel="stylesheet" href="/static/style.css"></head><body><main class="wrap narrow"><h1>No connection</h1><p>The forum can't be reached right now. Texts you were writing are kept as drafts on this device.</p><p><a class="btn" href="">Try again</a></p></main></body></html>`));
