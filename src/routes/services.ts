/** Statistics and ads by others: the settings, the question to visitors, and ads.txt. */
import { tr } from "../i18n.ts";
import { get, HttpError, notFound, post, safePath } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { logAction } from "../forum.ts";
import * as S from "../services.ts";
import { saveSettings, settings } from "../settings.ts";
import { choice, field, layout } from "../views/layout.ts";
import { adminPage } from "./admin.ts";

type Values = ReturnType<typeof settings>;
/** What a value has to look like. The addresses end up in the rules for the browser, so nothing else gets in. */
const ADDRESS = /^https:\/\/[a-z0-9.-]+(:\d{1,5})?(\/[\w.\/~-]*)?$/i;
const SHAPES = {
  gaId: /^G-[A-Z0-9]{4,20}$/, matomoUrl: ADDRESS, matomoSite: /^\d{1,9}$/, plausibleUrl: ADDRESS, umamiUrl: ADDRESS, umamiSite: /^[\w-]{8,64}$/, cloudflareToken: /^[\w-]{10,64}$/,
  adsId: /^AW-\d{6,20}$/, adsLabel: /^[\w-]{1,60}$/, adsenseId: /^ca-pub-\d{10,20}$/, adsenseSlot: /^\d{4,20}$/,
} satisfies Partial<Record<keyof Values, RegExp>>;
type Key = keyof typeof SHAPES;
const input = (s: Values, name: Key, label: string, example: string, hint = "") => field({ label, name, value: s[name], hint, attrs: `maxlength="200" ${example && `placeholder="${example}" `}autocomplete="off" autocapitalize="off" spellcheck="false"` });

get("/admin/services", (c) => {
  c.needAdmin();
  const s = settings(), on = s.services.split(",");
  const box = (id: S.ServiceId, hint: string, fields: Raw) => html`<details class="folds"${on.includes(id) && raw(" open")}><summary>${S.nameOf(id)}<small>${on.includes(id) ? tr("On") : tr("Off")}</small></summary>
    <label class="check"><input type="checkbox" name="on_${id}"${on.includes(id) && raw(" checked")}> ${tr`Use ${S.nameOf(id)}`}</label><p class="hint">${hint}</p>${fields}</details>`;
  return c.html(adminPage(c, "Analytics and ads", html`<form method="post">
    <p>Everything here is off until you turn it on. The forum also counts visits by itself, without any other company: see <a href="/admin/stats">Statistics</a>.</p>
    <section class="panel form"><h2>Analytics</h2>
      ${box("ga", tr("Counts visits and new accounts. Sets cookies."), input(s, "gaId", tr("Measurement ID"), "", tr("Starts with G-.")))}
      ${box("matomo", tr("On your own server or in the Matomo cloud. Runs without cookies here."), html`${input(s, "matomoUrl", tr("Matomo: address"), "https://matomo.example.com/")}${input(s, "matomoSite", tr("Matomo: number of the website"), "1")}`)}
      ${box("plausible", tr("Works without cookies."), input(s, "plausibleUrl", tr("Plausible: address of the script"), "https://plausible.io/js/script.js", tr("It is in the code that Plausible shows you.")))}
      ${box("umami", tr("Works without cookies."), html`${input(s, "umamiUrl", tr("Umami: address of the script"), "https://cloud.umami.is/script.js")}${input(s, "umamiSite", tr("Umami: website ID"), "")}`)}
      ${box("cloudflare", tr("Works without cookies. Turn off the automatic setup at Cloudflare and take the token from the code it shows you."), input(s, "cloudflareToken", tr("Cloudflare: token"), ""))}</section>
    <section class="panel form"><h2>Advertising</h2>
      ${box("ads", tr("For your own campaigns at Google: measures which ad brought visitors and new accounts. Shows no ads in the forum."), html`${input(s, "adsId", tr("Google Ads: tag ID"), "", tr("Starts with AW-."))}${input(s, "adsLabel", tr("Google Ads: conversion label for new accounts"), "", tr("Optional. Without it, only visits are measured."))}`)}
      ${box("adsense", tr("Shows ads by Google in the forum, and you earn money with them. They are never personalised, because Google demands a certified consent tool for that in Europe."), html`${input(s, "adsenseId", tr("AdSense: publisher ID"), "", tr("Starts with ca-pub-."))}${input(s, "adsenseSlot", tr("AdSense: number of the ad unit"), "1234567890", tr("Leave empty to let Google choose the places (auto ads)."))}
        ${choice(tr("Place of the ad unit"), "adsensePlace", [["top", tr("Above")], ["bottom", tr("Below")], ["both", tr("Both")]], s.adsensePlace)}<p class="hint">The file /ads.txt is made for you.</p>`)}</section>
    <section class="panel form"><h2>Consent</h2>
      ${choice(tr("Ask before counting without cookies"), "servicesAsk", [["1", tr("Yes")], ["0", tr("No")]], s.servicesAsk)}
      <p class="hint">Google services always wait for a yes. Whether you may count without cookies and without asking depends on your country. Visitors can change their mind at any time with a link at the bottom of every page.</p>
      <p class="hint">Only pages that everybody can read are counted and carry ads. Administrators and moderators are left out, so check it in a private window. Name every service in your privacy policy.</p></section>
    <button class="btn">Save</button></form>`));
});
post("/admin/services", async (c) => {
  const me = c.needAdmin(), f = await c.form(), values = {} as Record<Key, string>;
  for (const [key, shape] of Object.entries(SHAPES) as [Key, RegExp][]) {
    let v = f.str(key, 200);
    if (key === "adsenseId" && v.startsWith("pub-")) v = `ca-${v}`;
    if (key === "matomoUrl" && v && !v.endsWith("/")) v += "/";
    if (v && !(shape.test(v) && (shape !== ADDRESS || URL.canParse(v)))) throw new HttpError(422, tr`“${v}” doesn't look right. Copy the value again.`);
    values[key] = v;
  }
  const on = (Object.keys(S.SERVICES) as S.ServiceId[]).filter((id) => f.has(`on_${id}`));
  for (const id of on) if (S.SERVICES[id].needs.some((k) => !values[k as Key])) throw new HttpError(422, tr`${S.nameOf(id)} still needs its details before you can turn it on.`);
  saveSettings({ ...values, services: on.join(","), servicesAsk: f.str("servicesAsk") === "0" ? "0" : "1", adsensePlace: ["top", "both"].includes(f.str("adsensePlace")) ? f.str("adsensePlace") : "bottom" });
  logAction(me.id, "Settings changed", tr("Analytics and ads"), "/admin/services");
  return c.redirect("/admin/services", "Settings saved.");
});

/* ---------- Visitors ---------- */

/** Changing one's mind. */
get("/cookies", (c) => {
  const ids = S.askedFor(c);
  return c.html(layout(c, { title: tr("Cookie settings"), narrow: true, body: html`<h1>Cookie settings</h1>
    <p>Cookies this forum needs, for example to keep you logged in, are always there.</p>
    ${ids.length ? html`<p>With your consent, we also use:</p><ul>${ids.map((id) => html`<li><b>${S.nameOf(id)}</b>: ${S.SERVICES[id].kind === "ads" ? tr("advertising") : tr("statistics")}</li>`)}</ul>
      <p>${S.agreed(c) ? tr("At the moment, you allow this.") : tr("At the moment, none of this is loaded.")}</p>
      <form method="post" action="/cookies" class="row"><input type="hidden" name="back" value="/cookies"><button class="btn" name="all" value="1">Allow all</button><button class="btn" name="all" value="0">Only necessary ones</button></form>`
    : html`<p>There is nothing else to choose.</p>`}` }));
});
post("/cookies", async (c) => {
  const f = await c.form(), ids = S.askedFor(c), yes = f.str("all") === "1";
  c.setCookie("cookies", ids.length ? S.answerOf(yes, ids) : "1", 365 * 86400);
  if (!yes) for (const name of S.leftovers(c)) c.setCookie(name, "", 0);
  return c.redirect(safePath(f.str("back", 1000)));
});
/** Tells buyers of ads who may sell the space here. */
get("/ads.txt", () => {
  if (!S.active().includes("adsense")) throw notFound();
  return { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" }, body: `google.com, ${settings().adsenseId.slice(3)}, DIRECT, f08c47fec0942fa0\n` };
});
