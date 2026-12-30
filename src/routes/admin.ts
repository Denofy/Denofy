import { languages, tr, trPairs } from "../i18n.ts";
import { get, post, HttpError, forbidden, notFound, type Ctx } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import { cleanTypes } from "../files.ts";
import { ADMIN, GUEST, MEMBER, MODERATOR, RIGHTS, isPower, type AnyRight, type Right } from "../access.ts";
import { checkEmail, createReset, createUser } from "../auth.ts";
import { FRESH, REFUSALS } from "../mail.ts";
import { deleteAccount } from "../deletions.ts";
import { isLastAdmin } from "../privacy.ts";
import { ban, unban } from "../moderation.ts";
import { disable } from "../twofactor.ts";
import { config, mailEnabled } from "../config.ts";
import { settings } from "../settings.ts";
import { fits, LEVELS } from "../forum-tree.ts";
import { fmt, plural, shortDate, url } from "../util.ts";
import { avatar, choice, chosenSymbol, field, forumSign, icon, when, layout, pager, problem, select, symbolPicker, userLink, groupSign, signPicker, teamTag } from "../views/layout.ts";
import { changeSettings, forgetTitles, labels, logAction } from "../forum.ts";
import { onlyTexts, questionsOf } from "../questions.ts";
import * as AR from "../admin-rights.ts";
import * as C from "../community.ts";
import { isKind, KINDS } from "../areas.ts";
import { labelTag } from "../views/layout.ts";
import { areasFor, menu, permissionsAt } from "../admin-menu.ts";
import { hasMore, mayChangeMember, mustMayChange, mustMayGive } from "../admin-rights.ts";
import { chosenValue } from "../views/rights.ts";
import { adder, adminPage, saveBar, tabs } from "../views/admin.ts";
import { asset } from "../style.ts";
import { mailState } from "./mail.ts";
import { NOTICE } from "../unused.ts";
import { ownSign, saveSign } from "./own-sign.ts";
import { TEAM_SIGNS } from "../icons.ts";

export { adminPage };

/* ---------- General ---------- */

type Values = ReturnType<typeof settings>;
/** The settings, one page for each part. The first one is at /admin/settings itself. */
const PARTS: Record<string, [string, (c: Ctx, s: Values, error: string) => Raw]> = {
  forum: ["The forum", (c, s) => html`${field({ label: tr("Forum name"), name: "name", value: s.name, attrs: 'required maxlength="40"' })}
      ${languages.size > 1 && select(tr("Language"), "language", [...languages.values()].map((l): [string, string] => [l.code, l.name]), s.language)}
      ${choice(tr("Notice about cookies"), "cookieNotice", [["1", tr("Show it until it is closed")], ["0", tr("Don't show it")]], s.cookieNotice)}
      <p class="hint">It says that the forum only uses necessary cookies. If an extension sets others or tracks visitors, this notice isn't enough: you need their consent first. For the services under “Analytics and ads”, the forum asks by itself.</p>`],
  join: ["Joining", (c, s) => html`${choice(tr("Registration"), "registration", [["1", tr("Open to everyone")], ["invite", tr("Only with an invitation")], ["0", tr("Closed")]], s.registration)}
      ${select(tr("Minimum age"), "minAge", [["0", tr("Don't ask")], ...[13, 14, 15, 16, 18].map((n): [number, string] => [n, tr`${n} years`])], s.minAge)}
      <p class="hint">New members confirm that they are old enough. The forum keeps the yes, not a date of birth.</p>
      ${choice(tr("Who can invite others"), "invites", [["staff", tr("Only the team")], ["regular", tr("The team and regular members")], ["members", tr("All members")]], s.invites)}
      <div class="field"><label for="f-welcomeText">Greeting for new members</label><textarea id="f-welcomeText" name="welcomeText" rows="3" maxlength="600" aria-describedby="h-welcomeText">${"\n"}${s.welcomeText}</textarea><small id="h-welcomeText">Shown on the first page with a few first steps, until they close it.</small></div>
      ${choice(tr("Visitors can write a reply before they sign up"), "guestWriting", [["1", tr("Yes, it is kept for a day and posted after signing up")], ["0", tr("No")]], s.guestWriting)}
      ${select(tr("Forum for introductions"), "introForum", forumOptions(c, tr("None"), s.introForum), s.introForum)}
      ${mailEnabled && choice(tr("Members must confirm their email address before posting"), "confirmEmail", [["1", tr("Yes")], ["0", tr("No")]], s.confirmEmail)}`],
  names: ["Names", (c, s) => html`${choice(tr("Members can change their name themselves"), "nameChange", [["0", tr("No, only administrators change names")], ["1", tr("Yes")]], s.nameChange)}
      ${select(tr("Time between two changes of a name"), "nameWait", [["0", tr("None")], ...[7, 30, 90, 180, 365].map((n): [number, string] => [n, plural(n, "day", "days")])], s.nameWait)}
      ${select(tr("Show an earlier name on the profile"), "nameShow", [["0", tr("Never, only the team sees it")], ...[30, 90, 180, 365].map((n): [number, string] => [n, tr`For ${plural(n, "day", "days")}`]), ["36500", tr("Always")]], s.nameShow)}
      <p class="hint">Earlier names stay reserved for the member in any case, and the log says who changed what.</p>`],
  guard: ["Protection", (c, s, error) => html`${select(tr("Approve new members' posts"), "approval", [["0", tr("Off: everything appears right away")], ["1", tr("First post is reviewed")], ["3", tr("First 3 posts are reviewed")], ["10", tr("First 10 posts are reviewed")]], s.approval)}
      ${select(tr("Links from new members"), "holdLinks", [["0", tr("Appear right away")], ["1", tr("Reviewed until the first post is up")], ["3", tr("Reviewed during the first 3 posts")], ["10", tr("Reviewed during the first 10 posts")]], s.holdLinks)}
      ${select(tr("Hide a post until a moderator decides"), "hideReports", [["0", tr("Never automatically")], ["2", tr("After 2 reports by regular members")], ["3", tr("After 3 reports by regular members")], ["5", tr("After 5 reports by regular members")]], s.hideReports)}
      ${choice(tr("Ask stopforumspam.com at sign-up"), "spamDb", [["0", tr("No, nothing leaves this server")], ["hold", tr("Yes, and review the posts of hits")], ["refuse", tr("Yes, and refuse hits")]], s.spamDb)}
      <p class="hint">If you turn this on, the IP address and a hash of the email address are sent there with every sign-up. Say so in your privacy policy.</p>
      ${choice(tr("Two-factor login for the team"), "staff2fa", [["0", tr("Voluntary")], ["1", tr("Required: without it, team rights are on hold")]], s.staff2fa)}
      <details class="folds"${!!error && raw(" open")}><summary>${tr("Check at sign-up")}<small>${s.signupQuestion || (s.signupCheck === "calc" ? tr("The browser does a small calculation") : tr("Off"))}</small></summary>${field({ label: tr("Question at sign-up"), name: "signupQuestion", value: s.signupQuestion, hint: tr("Something people in your field know, but programs don't. Leave empty for none."), attrs: 'maxlength="150"' })}
      ${field({ label: tr("Accepted answers"), name: "signupAnswer", value: s.signupAnswer, hint: tr("Separate several with commas. Upper and lower case don't matter."), attrs: 'maxlength="200"' })}
      ${choice(tr("Instead of the question"), "signupCheck", [["", tr("Nothing, everyone answers it")], ["calc", tr("The browser does a small calculation")], ["recaptcha", tr("reCAPTCHA by Google")], ["turnstile", tr("Turnstile by Cloudflare")]], s.signupCheck)}
      <p class="hint">The calculation takes about a second and asks nobody else. It slows programs down, but doesn't stop all of them. Without a question above, whoever can't do it may still sign up, but a moderator has to approve a first post. reCAPTCHA and Turnstile always need a question, for everyone without JavaScript. With reCAPTCHA or Turnstile, browsers load a part of the sign-up page from Google or Cloudflare and data of your visitors goes there. Say so in your privacy policy.</p>
      ${field({ label: tr("reCAPTCHA: website key"), name: "recaptchaKey", value: s.recaptchaKey, hint: tr("From Google, for reCAPTCHA v2 with the checkbox."), attrs: 'maxlength="100" autocomplete="off" autocapitalize="off" spellcheck="false"' })}
      ${field({ label: tr("reCAPTCHA: secret key"), name: "recaptchaSecret", type: "password", hint: s.recaptchaSecret ? tr("Leave empty to keep the saved one.") : tr("It is saved in the database of the forum, and so in its backups, too."), attrs: 'maxlength="100" autocomplete="new-password"' })}
      ${field({ label: tr("Turnstile: website key"), name: "turnstileKey", value: s.turnstileKey, hint: tr("From Cloudflare. Your website doesn't have to run through Cloudflare for this."), attrs: 'maxlength="100" autocomplete="off" autocapitalize="off" spellcheck="false"' })}
      ${field({ label: tr("Turnstile: secret key"), name: "turnstileSecret", type: "password", hint: s.turnstileSecret ? tr("Leave empty to keep the saved one.") : tr("It is saved in the database of the forum, and so in its backups, too."), attrs: 'maxlength="100" autocomplete="new-password"' })}</details>`],
  posts: ["Posts", (c, s) => html`${select(tr("Members can change and delete their own posts"), "editMinutes", [["0", tr("Always")], ["15", tr("For 15 minutes")], ["60", tr("For an hour")], ["1440", tr("For a day")], ["10080", tr("For a week")], ["43200", tr("For 30 days")]], s.editMinutes)}
      ${choice(tr("Signatures below posts"), "signatures", [["1", tr("Yes, short ones without pictures")], ["0", tr("No")]], s.signatures)}
      ${field({ label: tr("Files members can upload, besides images"), name: "fileTypes", value: s.fileTypes, hint: tr("Endings, separated by commas. Types that can contain programs, such as html or exe, are never accepted. Size limits are set per group."), attrs: 'maxlength="200"' })}
      ${choice(tr("Show title and summary of linked pages"), "linkPreviews", [["1", tr("Yes, the server fetches them once for public posts")], ["0", tr("No")]], s.linkPreviews)}
      ${choice(tr("Descriptions of pictures, for people who can't see them"), "describePictures", [["0", tr("Voluntary")], ["1", tr("Required, except for decoration")]], s.describePictures)}
      ${choice(tr("New private messages in an open conversation"), "liveMessages", [["1", tr("Appear at once")], ["0", tr("Only after loading the page again")]], s.liveMessages)}`],
  data: ["Stored data", (c, s) => html`${select(tr("Delete accounts nobody uses"), "unusedDays", [["0", tr("Never automatically")], ...[365, 730, 1095, 1825].map((n): [number, string] => [n, tr`After ${plural(n, "day", "days")} without a visit`])], s.unusedDays)}
      <p class="hint">Members get an email ${NOTICE} days before, and one visit keeps the account. If their address isn't confirmed or refuses email, it is deleted without one. Posts stay without a name. The team, banned members and accounts with API keys or feeds are left out.</p>
      ${select(tr("Delete accounts whose email address was never confirmed"), "unconfirmedDays", [["0", tr("Never automatically")], ...[7, 30, 90].map((n): [number, string] => [n, tr`After ${plural(n, "day", "days")}`])], s.unconfirmedDays)}
      <p class="hint">Only if they haven't written anything and haven't been here in that time.</p>${!mailEnabled && html`<p class="hint">Both need email, which isn't set up yet.</p>`}
      ${select(tr("Delete entries of the log"), "logDays", [["0", tr("Never automatically")], ...[180, 365, 730, 1825].map((n): [number, string] => [n, tr`After ${plural(n, "day", "days")}`])], s.logDays)}
      ${select(tr("Delete removed topics and posts for good"), "binDays", [["0", tr("Never automatically")], ...[30, 90, 180, 365, 730].map((n): [number, string] => [n, tr`After ${plural(n, "day", "days")}`])], s.binDays)}`],
  robots: ["Search engines and programs", (c, s) => html`${choice(tr("Search engines"), "indexing", [["1", tr("May list public topics")], ["0", tr("Should not list this forum")]], s.indexing)}
      ${choice(tr("Programs that collect text for AI training"), "blockAi", [["1", tr("Refuse the known ones")], ["0", tr("Allow")]], s.blockAi)}
      <div class="field"><label for="f-blockedAgents">Refuse more programs</label><textarea id="f-blockedAgents" name="blockedAgents" rows="3" maxlength="2000" aria-describedby="h-blockedAgents">${"\n"}${s.blockedAgents}</textarea>
        <small id="h-blockedAgents">Part of the name they send (User-Agent), one per line, at least four characters.</small></div>`],
};
const partAt = (key: string) => key === "forum" ? "/admin/settings" : `/admin/settings/${key}`;
const settingsPage = (c: Ctx, now: string, body: Raw): Raw => adminPage(c, "Settings", html`${tabs(tr("Parts of the settings"), [...trPairs(Object.entries(PARTS).map(([k, [l]]): [string, string] => [k, l])), ["mail", tr("Email")] as [string, string]].map(([k, l]) => [partAt(k), l]), partAt(now))}${body}`);
const settingsPart = (c: Ctx, key: string, error = "", v: Partial<Values> = {}) => c.html(settingsPage(c, key, html`${problem(error)}<form method="post" action="/admin"><input type="hidden" name="part" value="${key}"><section class="panel form"><h2>${tr(PARTS[key][0])}</h2>
      ${PARTS[key][1](c, { ...settings(), ...v }, error)}</section>${saveBar(tr("Save settings"))}</form>`), error ? 422 : 200);
get("/admin/settings", (c) => { c.needAdmin(); return settingsPart(c, "forum"); });
get("/admin/settings/mail", (c) => {
  c.needAdmin();
  return c.html(settingsPage(c, "mail", html`<section class="panel form"><h2>Email</h2>${mailEnabled ? html`${mailState()}
      <div class="row"><form method="post" action="/admin/test-mail"><button class="btn quiet">Send test email to ${c.user!.email}</button></form>${c.access.isAdmin && html`<a class="btn quiet" href="/admin/mail">Change the mail server</a>`}</div>`
      : html`<p>Not set up. Without a mail server, members can't confirm addresses, reset passwords themselves or get notifications by email.</p>${c.access.isAdmin ? html`<p><a class="btn" href="/admin/mail">Set up email</a></p>` : html`<p class="hint">A full administrator can do that.</p>`}`}</section>`));
});
get("/admin/settings/:part", (c) => {
  c.needAdmin();
  if (c.params.part === "forum" || !Object.hasOwn(PARTS, c.params.part)) throw notFound();
  return settingsPart(c, c.params.part);
});
/** 0 = never. Nobody loses accounts after a day because of a typing error. */
const days = (n: number, least: number) => String(n > 0 ? Math.min(Math.max(least, n), 3650) : 0);
post("/admin", async (c) => {
  const me = c.needAdmin();
  const f = await c.form(), s = settings(), part = Object.hasOwn(PARTS, f.str("part")) ? f.str("part") : "forum", agent = String(c.req.headers["user-agent"] ?? "").toLowerCase();
  const check = ["calc", "recaptcha", "turnstile"].includes(f.str("signupCheck")) ? f.str("signupCheck") : "", captcha = { recaptchaKey: f.str("recaptchaKey", 100), recaptchaSecret: f.str("recaptchaKey") ? f.secret("recaptchaSecret").trim().slice(0, 100) || s.recaptchaSecret : "",
    turnstileKey: f.str("turnstileKey", 100), turnstileSecret: f.str("turnstileKey") ? f.secret("turnstileSecret").trim().slice(0, 100) || s.turnstileSecret : "" };
  const values: Partial<Values> = {
    ...(f.has("signupCheck") ? { signupCheck: check, ...captcha } : {}),
    ...(f.has("name") ? { name: f.str("name", 40) || "Denofy" } : {}),
    ...(f.has("registration") ? { registration: ["0", "invite"].includes(f.str("registration")) ? f.str("registration") : "1" } : {}),
    ...(f.has("invites") ? { invites: ["members", "regular"].includes(f.str("invites")) ? f.str("invites") : "staff", welcomeText: f.text("welcomeText").slice(0, 600), introForum: String(f.int("introForum")) } : {}),
    ...(f.has("guestWriting") ? { guestWriting: f.str("guestWriting") === "0" ? "0" : "1" } : {}),
    ...(f.has("cookieNotice") ? { cookieNotice: f.str("cookieNotice") === "0" ? "0" : "1" } : {}),
    ...(f.has("nameChange") ? { nameChange: f.str("nameChange") === "1" ? "1" : "0", nameWait: String(Math.min(Math.max(0, f.int("nameWait")), 3650)), nameShow: String(Math.min(Math.max(0, f.int("nameShow")), 36500)) } : {}),
    ...(languages.has(f.str("language")) ? { language: f.str("language") } : {}),
    ...(f.has("confirmEmail") ? { confirmEmail: f.str("confirmEmail") === "0" ? "0" : "1" } : {}),
    ...(f.has("signupQuestion") ? { signupQuestion: f.str("signupQuestion", 150), signupAnswer: f.str("signupAnswer") } : {}),
    ...(f.has("staff2fa") ? { staff2fa: f.str("staff2fa") === "1" ? "1" : "0" } : {}),
    ...(f.has("holdLinks") ? { holdLinks: String(Math.min(Math.max(0, f.int("holdLinks")), 100)) } : {}),
    ...(f.has("indexing") ? { indexing: f.str("indexing") === "0" ? "0" : "1", blockAi: f.str("blockAi") === "0" ? "0" : "1" } : {}),
    ...(f.has("blockedAgents") ? { blockedAgents: f.text("blockedAgents").slice(0, 2000).split("\n").map((l) => l.trim()).filter((l) => l.length > 3).join("\n") } : {}),
    ...(f.has("describePictures") ? { describePictures: f.str("describePictures") === "1" ? "1" : "0" } : {}),
    ...(f.has("liveMessages") ? { liveMessages: f.str("liveMessages") === "0" ? "0" : "1" } : {}),
    ...(f.has("editMinutes") ? { editMinutes: String(Math.min(Math.max(0, f.int("editMinutes")), 525600)), linkPreviews: f.str("linkPreviews") === "0" ? "0" : "1", fileTypes: cleanTypes(f.str("fileTypes")).join(", ") } : {}),
    ...(f.has("signatures") ? { signatures: f.str("signatures") === "0" ? "0" : "1" } : {}),
    ...(f.has("hideReports") ? { hideReports: String(Math.min(Math.max(0, f.int("hideReports")), 100)), spamDb: ["hold", "refuse"].includes(f.str("spamDb")) ? f.str("spamDb") : "0" } : {}),
    ...(f.has("minAge") ? { minAge: String(Math.min(Math.max(0, f.int("minAge")), 21)) } : {}),
    ...(f.has("unusedDays") ? { unusedDays: days(f.int("unusedDays"), 180), unconfirmedDays: days(f.int("unconfirmedDays"), 7), logDays: days(f.int("logDays"), 30) } : {}),
    ...(f.has("binDays") ? { binDays: String(Math.min(Math.max(0, f.int("binDays")), 3650)) } : {}),
    ...(f.has("approval") ? { approval: String(Math.min(Math.max(0, f.int("approval")), 100)) } : {}),
  };
  const own = values.blockedAgents?.split("\n").find((l) => l && agent.includes(l.toLowerCase()));
  const wrong = f.str("staff2fa") === "1" && !me.totp_at ? "Set up two-factor login for your own account first, or you would lock yourself out."
    : f.str("signupQuestion") && !f.str("signupAnswer").replaceAll(",", "").trim() ? "The question at sign-up needs an accepted answer."
    : check && check !== "calc" && !f.str("signupQuestion") ? "Also set a question at sign-up. Without one, nobody without JavaScript could sign up."
    : check === "recaptcha" && !(captcha.recaptchaKey && captcha.recaptchaSecret) ? "Enter both keys from Google for reCAPTCHA."
    : check === "turnstile" && !(captcha.turnstileKey && captcha.turnstileSecret) ? "Enter both keys from Cloudflare for Turnstile."
    : own ? tr`“${own}” is part of the name that your own browser sends. You would shut out people, too.` : "";
  // Secrets aren't sent back, so the hint beside them has to speak of the saved ones
  if (wrong) return settingsPart(c, part, wrong, { ...values, ...(f.has("blockedAgents") ? { blockedAgents: f.text("blockedAgents").slice(0, 2000) } : {}), recaptchaSecret: s.recaptchaSecret, turnstileSecret: s.turnstileSecret });
  changeSettings(me.id, values, partAt(part));
  return c.redirect(partAt(part), "Settings saved.");
});

/* ---------- Forums ---------- */

const kindName = (k: string) => k === "articles" ? tr("Articles") : k === "blogs" ? tr("Blogs") : k === "gallery" ? tr("Gallery") : k === "downloads" ? tr("Downloads") : tr("Database");
const childrenOf = (c: Ctx, id: number | null) => [...c.access.nodes.values()].filter((n) => n.parent_id === id);
/** Limited administrators don't learn of forums that they can't see. */
const known = (c: Ctx, n: Row) => n.type === "category" || c.access.can("view", n.id);
export const forumOf = (c: Ctx, id: number): Row | undefined => { const n = c.access.nodes.get(id); return n && known(c, n) ? n : undefined; };
/** Forums to choose from. If one is chosen that they can't see, it stays chosen, but without its name. */
export function forumOptions(c: Ctx, none: string, chosen: unknown): [number, string][] {
  const list = [...c.access.nodes.values()].filter((n) => n.type === "forum" && known(c, n)).map((n): [number, string] => [n.id, n.title]), now = Number(chosen) || 0;
  return [[0, none], ...list, ...(now && !list.some(([id]) => id === now) ? [[now, tr("A forum that you can't see")] as [number, string]] : [])];
}

get("/admin/forums", (c) => {
  c.needAdmin();
  const tree = (parent: number | null): Raw => {
    const list = childrenOf(c, parent).filter((n) => known(c, n));
    return list.length ? html`<ul>${list.map((n, i) => html`<li data-node="${n.id}"><div class="node${n.type === "category" ? " cat" : ""}">${n.type !== "category" && forumSign(n)}<a href="/admin/forums/${n.id}">${n.title}</a>
      <span class="hint">${n.type === "category" ? tr("Category") : `${n.kind ? `${kindName(n.kind)}, ` : ""}${n.kind ? plural(n.topic_count, "entry", "entries") : plural(n.topic_count, "topic", "topics")}`}</span>
      <span class="node-acts"><form method="post" action="/admin/forums/${n.id}/move">${i > 0 ? html`<button class="act" name="to" value="up" title="Move up" aria-label="Move ${n.title} up">↑</button>` : html`<span class="act off" aria-hidden="true">↑</span>`}${
        i < list.length - 1 ? html`<button class="act" name="to" value="down" title="Move down" aria-label="Move ${n.title} down">↓</button>` : html`<span class="act off" aria-hidden="true">↓</span>`}</form>
        ${fits(c.access.nodes, n.id) && !n.kind && html`<a class="act add" href="/admin/forums/new?type=forum&amp;parent=${n.id}">${n.type === "category" ? tr("Add a forum") : tr("Add a subforum")}</a>`}
        ${n.type !== "category" && html`<a class="act" href="${url("forum", n.id, n.title)}">Open</a>`}<a class="act" href="${permissionsAt(n.id)}">Permissions<span class="sr"> ${n.title}</span></a><a class="act" href="/admin/forums/${n.id}">Edit</a></span></div>${tree(n.id)}</li>`)}</ul>` : html``;
  };
  return c.html(adminPage(c, tr("Forums"), html`<div class="row"><a class="btn" href="/admin/forums/new?type=forum">New forum</a><a class="btn quiet" href="/admin/forums/new?type=category">New category</a><details class="menu"><summary class="btn quiet">New area</summary><div><a href="/admin/forums/new?kind=articles">Articles</a><a href="/admin/forums/new?kind=blogs">Blogs</a><a href="/admin/forums/new?kind=data">Database</a><a href="/admin/forums/new?kind=gallery">Gallery</a><a href="/admin/forums/new?kind=downloads">Downloads</a></div></details></div>
    <p class="hint">Areas for articles, blogs, databases, pictures and downloads work like forums, with the same permissions, comments and moderation.</p>
    ${c.access.nodes.size ? html`<div class="panel tree">${tree(null)}</div>` : html`<p class="empty panel">Still empty. Create a category and then your first forum in it.</p>`}`));
});

const area = (label: string, name: string, value: unknown, hint: string) => html`<div class="field"><label for="f-${name}">${label}</label><textarea id="f-${name}" name="${name}" rows="3" maxlength="1500" aria-describedby="h-${name}">${"\n"}${value ?? ""}</textarea><small id="h-${name}">${hint}</small></div>`;

const BASE = Object.keys(RIGHTS) as Right[];
/** Who can do what in a forum or category, in one line each, and the way to change it. */
function whoCan(c: Ctx, n: Row): Raw {
  const groups = db.all("SELECT * FROM groups WHERE is_admin = 0 ORDER BY id").map((g) => ({ g, a: AR.nobodyIn(g) })), single = AR.exceptionsAt(n.id);
  const names = (r: Right) => [...groups.filter(({ g, a }) => (g.id !== GUEST || r === "view") && (n.type === "forum" ? a.can(r, n.id) : a.weigh(r, n.id).yes)).map(({ g }) => tr(g.name)), ...single.filter((p) => p.list.some(([x, v]) => x === r && v > 0)).map((p) => p.username)];
  return html`<section class="panel form"><h2>Permissions</h2><dl class="known">${BASE.map((r) => html`<div><dt>${tr(RIGHTS[r])}</dt><dd>${names(r).join(", ") || tr("Only administrators")}</dd></div>`)}</dl><p class="row"><a class="btn quiet" href="${permissionsAt(n.id)}">Change the permissions</a></p></section>`;
}
const tooDeep = (c: Ctx, parent: Row, id?: number) => !fits(c.access.nodes, parent.id, id);
function nodeForm(c: Ctx, n: Row, error = ""): Raw {
  const inside = new Set<number>([n.id]);
  for (const x of c.access.nodes.values()) if (inside.has(x.parent_id)) inside.add(x.id);
  const parents: [string | number, string][] = [["", tr("Top level")],
    ...[...c.access.nodes.values()].filter((x) => !inside.has(x.id) && (x.id === n.parent_id || (known(c, x) && !tooDeep(c, x, n.id))))
      .map((x): [number, string] => [x.id, !known(c, x) ? tr("A forum that you can't see") : x.type === "category" ? x.title : tr`Subforum of ${x.title}`])];
  const groups = db.all("SELECT * FROM groups WHERE is_admin = 0 ORDER BY id");
  const isForum = n.type === "forum", kind: string = n.kind ?? "", fresh = kind === "articles" ? tr("New area for articles") : kind === "blogs" ? tr("New area for blogs") : kind === "data" ? tr("New database") : kind === "gallery" ? tr("New gallery") : kind === "downloads" ? tr("New area for downloads") : tr("New forum");
  return adminPage(c, n.id ? n.title : isForum ? fresh : tr("New category"), html`${!!n.id && kind === "data" && html`<p><a class="btn quiet" href="/admin/forums/${n.id}/fields">Fields of the entries</a></p>`}${problem(error)}
    <form method="post" class="panel form"><input type="hidden" name="type" value="${n.type}">
      ${field({ label: tr("Title"), name: "title", value: n.title, attrs: 'required maxlength="80"' })}${isForum && select(tr("Kind"), "kind", trPairs(KINDS), kind)}
      ${isForum && html`${field({ label: tr("Description"), name: "description", value: n.description, attrs: 'maxlength="200"' })}${select(tr("Located in"), "parent", parents, n.parent_id ?? "")}${kind === "data" && select(tr("Show entries as"), "display", [["", tr("Table")], ["cards", tr("Cards with pictures")]], n.display ?? "")}${kind === "downloads" && html`${select(tr("Support topics"), "support", [["", tr("None: questions go into the comments")], ...[...c.access.nodes.values()].filter((x) => x.type === "forum" && !x.kind && !x.private_topics && known(c, x)).map((x): [number, string] => [x.id, tr`In ${x.title}`])], n.support_id ?? "")}<p class="hint">With a forum chosen, every new download gets a topic of its own there. Everybody who reads that forum sees the names of the downloads.</p>
        <label class="check"><input type="checkbox" name="guests"${(n.guests ?? (!n.id || (AR.valuesOf(GUEST, n.id).download ?? 1) > 0)) && raw(" checked")}> Guests may download, if they can read this area</label>`}`}
      ${isForum && symbolPicker(n.icon ?? "")}
      ${n.id ? html`<input type="hidden" name="keep" value="1">` : select(tr("Who can use it"), "access", Object.entries(AR.STARTS).map(([k, l]): [string, string] => [k, tr(l)]), n.access ?? (kind === "articles" ? "news" : ""))}
      ${isForum ? html`<details class="folds"${!!error && raw(" open")}><summary>${tr("Advanced")}<small>${tr("Hints and questions, votes, private topics, order")}</small></summary>${area(tr("Hint for new topics"), "hint", n.hint, tr("Shown above the form, for example what to include."))}${!kind && (onlyTexts(questionsOf(n)) ? html`${area(tr("Questions for new topics"), "questions", n.questions, tr("One per line, eight at most. Put a * at the end if an answer is required, for example: Which device? *"))}${n.id && html`<p class="hint"><a href="/admin/forums/${n.id}/questions">Choices, numbers and checkboxes as answers</a></p>`}`
      : html`<div class="field"><b>Questions for new topics</b><ul>${questionsOf(n).map((q) => html`<li>${q.text}</li>`)}</ul><a href="/admin/forums/${n.id}/questions">Change the questions</a></div>`)}
        <label class="check"><input type="checkbox" name="voting"${n.voting && raw(" checked")}> Members can vote for topics here, for example for ideas</label>${!kind && html`<label class="check"><input type="checkbox" name="answers"${n.answers && raw(" checked")}> Members can vote for answers here, and the best answers come first</label>`}<label class="check"><input type="checkbox" name="menu"${n.menu && raw(" checked")}> Show in the menu at the top</label>
        <label class="check"><input type="checkbox" name="private"${n.private_topics && raw(" checked")} aria-describedby="h-private"> Private topics: members see only their own here</label><small id="h-private" class="under">For support or applications. Besides the author, only groups that may moderate this forum see a topic, and administrators. If you turn this off later, everyone who can read the forum sees all topics.</small>
        ${field({ label: tr("Order"), name: "position", type: "number", value: n.position ?? 0, hint: tr("Smaller numbers come first.") })}</details>` : field({ label: tr("Order"), name: "position", type: "number", value: n.position ?? 0, hint: tr("Smaller numbers come first.") })}
      <button class="btn">Save</button></form>
    ${n.id && whoCan(c, n)}
    ${n.id && html`<form method="post" action="/admin/forums/${n.id}/delete" data-confirm="Delete “${n.title}”?"><button class="btn danger">Delete</button> <span class="hint">Only possible when nothing is left in it.</span></form>`}`);
}
const nodeOr404 = (c: Ctx) => { const n = forumOf(c, c.id); if (!n) throw notFound(); return n; };

get("/admin/forums/new", (c) => { c.needAdmin(); return c.html(nodeForm(c, { type: c.q("type") === "category" ? "category" : "forum", parent_id: c.num("parent") || null, kind: isKind(c.q("kind")) ? c.q("kind") : "", ...({ articles: { menu: 1, icon: "news" }, blogs: { menu: 1, icon: "book" }, data: { menu: 1, icon: "scroll" }, gallery: { menu: 1, icon: "camera" }, downloads: { menu: 1, icon: "download" } }[c.q("kind")]) })); });
get("/admin/forums/:id", (c) => { c.needAdmin(); return c.html(nodeForm(c, nodeOr404(c))); });

/** No forum has this number. Asks what somebody may give in one that doesn't exist yet. */
const NEW = -1;
async function saveNode(c: Ctx, old?: Row) {
  c.needAdmin();
  const f = await c.form();
  const type = old?.type ?? (f.str("type") === "category" ? "category" : "forum");
  const parentId = type === "forum" ? f.int("parent") || null : null;
  const v: Row = { ...old, type, title: f.str("title", 80), description: f.str("description"), hint: f.text("hint").slice(0, 1500), questions: !f.has("questions") ? old?.questions ?? "" : f.text("questions").split("\n").map((q) => q.trim().slice(0, 150)).filter((q) => q && q !== "*").slice(0, 8).join("\n"), parent_id: parentId, position: f.int("position"), voting: f.has("voting") ? 1 : 0, icon: chosenSymbol(f.str("icon", 40), old?.icon) };
  v.kind = type === "forum" && isKind(f.str("kind")) ? f.str("kind") : ""; v.menu = f.has("menu") ? 1 : 0; v.private_topics = type === "forum" && f.has("private") ? 1 : 0; v.answers = !v.kind && f.has("answers") ? 1 : 0;
  // A new forum starts with one of the simple choices. A form that shows no permissions says so with "keep"
  const start = !old && f.has("access") ? f.str("access") : undefined, table = start === undefined && !f.has("keep") && (type === "forum" || f.has("rights"));
  v.access = start;
  v.inherit = start !== undefined ? type === "forum" ? 1 : 0 : f.has("rights") ? type === "forum" && f.has("inherit") ? 1 : 0 : old?.inherit ?? 0;
  v.display = f.has("display") ? f.str("display") === "cards" ? "cards" : "" : old?.display ?? ""; if (v.kind) v.questions = "";
  if (f.has("support")) { v.support_id = f.int("support") || null; v.guests = f.has("guests"); }
  if (!v.title) return c.html(nodeForm(c, v, "Enter a title."), 422);
  if (old?.private_topics && !v.private_topics && !AR.holds(c.access, "seeall", old.id)) throw forbidden("You can't open the private topics of others, because you may not read them yourself.");
  // Never inside itself
  for (let p = parentId ? c.access.nodes.get(parentId) : undefined, depth = 0; p; p = c.access.nodes.get(p.parent_id), depth++) {
    if (p.id === old?.id || depth > 50) return c.html(nodeForm(c, v, "A forum can't be inside itself."), 422);
  }
  if (parentId && parentId !== old?.parent_id && !forumOf(c, parentId)) return c.html(nodeForm(c, v, "The parent forum doesn't exist."), 422);
  if (parentId && parentId !== old?.parent_id && tooDeep(c, c.access.nodes.get(parentId)!, old?.id)) return c.html(nodeForm(c, v, tr`Forums can be ${LEVELS} levels deep at most.`), 422);
  const id = AR.guarded(c.access, () => {
    let nodeId = old?.id;
    if (nodeId) db.run("UPDATE nodes SET title = ?, description = ?, hint = ?, questions = ?, parent_id = ?, position = ?, voting = ?, icon = ? WHERE id = ?", v.title, v.description, v.hint, v.questions, parentId, v.position, v.voting, v.icon, nodeId);
    else nodeId = db.run("INSERT INTO nodes (type, title, description, hint, questions, parent_id, position, voting, icon) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", type, v.title, v.description, v.hint, v.questions, parentId, v.position, v.voting, v.icon).id;
    db.run("UPDATE nodes SET kind = ?, display = ?, menu = ?, private_topics = ?, answers = ?, inherit = ? WHERE id = ?", v.kind, v.display, v.menu, v.private_topics, v.answers, v.inherit, nodeId);
    if (v.kind === "downloads" && f.has("support")) {
      const support = c.access.nodes.get(f.int("support"));
      db.run("UPDATE nodes SET support_id = ? WHERE id = ?", support?.type === "forum" && !support.kind && !support.private_topics && known(c, support) ? support.id : null, nodeId);
      AR.setValue(GUEST, nodeId!, "download", f.has("guests") ? undefined : 0);
    }
    if (v.private_topics && old && !old.private_topics) forgetTitles(db.all("SELECT id FROM topics WHERE forum_id = ?", nodeId).map((t) => t.id));
    if (start) AR.startWith(c.access, nodeId!, start);
    if (table) for (const g of db.all("SELECT id FROM groups WHERE is_admin = 0")) {
      const had = old ? AR.valuesOf(g.id, old.id) : {};
      for (const r of BASE) {
        // Without a word about it the answer is no. What a limited administrator can't give stays off
        const wish = f.has(`r-${g.id}-${r}`) && (g.id !== GUEST || r === "view") ? chosenValue(f.str(`r-${g.id}-${r}`)) : 0;
        AR.setValue(g.id, nodeId!, r, (wish ?? 0) > 0 && !((had[r] ?? 0) > 0) && !AR.holds(c.access, r, old?.id ?? NEW) ? 0 : wish);
      }
    }
    return nodeId;
  });
  logAction(c.user!.id, old ? "Forum changed" : "Forum created", v.title, `/admin/forums/${id}`);
  return c.redirect(v.kind === "data" && old?.kind !== "data" ? `/admin/forums/${id}/fields` : "/admin/forums", tr`“${v.title}” saved.`);
}
post("/admin/forums/new", (c) => saveNode(c));
post("/admin/forums/:id/move", async (c) => {
  c.needAdmin();
  const n = nodeOr404(c), f = await c.form(), all = childrenOf(c, n.parent_id ?? null), list = all.filter((x) => known(c, x)), at = list.findIndex((x) => x.id === n.id);
  const to = f.has("place") ? Math.min(Math.max(0, f.int("place")), list.length - 1) : at + (f.str("to") === "up" ? -1 : 1);
  if (to >= 0 && to < list.length && to !== at) {
    // The place counts among the forums on the page. Those that a limited administrator can't see keep theirs
    const order = all.filter((x) => x.id !== n.id);
    order.splice(order.findIndex((x) => x.id === list[to].id) + (to > at ? 1 : 0), 0, n);
    db.tx(() => order.forEach((x, i) => db.run("UPDATE nodes SET position = ? WHERE id = ?", (i + 1) * 10, x.id)));
  }
  return c.redirect("/admin/forums");
});
post("/admin/forums/:id", (c) => saveNode(c, nodeOr404(c)));
post("/admin/forums/:id/delete", (c) => {
  c.needAdmin();
  const n = nodeOr404(c);
  if (childrenOf(c, n.id).length || db.get("SELECT 1 FROM topics WHERE forum_id = ? AND merged_into IS NULL LIMIT 1", n.id)) {
    return c.html(nodeForm(c, n, "There are still forums or topics in here (deleted ones count too). Move them first."), 422);
  }
  db.tx(() => {
    // What is left of merged topics only leads to where their posts are now, and goes there, too
    for (const t of db.all("SELECT t.id, x.forum_id FROM topics t JOIN topics x ON x.id = t.merged_into WHERE t.forum_id = ?", n.id)) db.run("UPDATE topics SET forum_id = ? WHERE id = ?", t.forum_id, t.id);
    db.run("DELETE FROM nodes WHERE id = ?", n.id);
    db.run("DELETE FROM watches WHERE kind = 'forum' AND ref = ?", n.id);
  });
  logAction(c.user!.id, "Forum deleted", n.title);
  return c.redirect("/admin/forums", tr`“${n.title}” deleted.`);
});

/* ---------- Members ---------- */

const memberOr404 = (c: Ctx) => { const u = db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", c.id); if (!u) throw notFound(); return u; };
const SORTS: Record<string, [string, string]> = { new: ["Newest first", "u.id DESC"], name: ["By name", "u.username_key"], posts: ["Most posts", "u.post_count DESC, u.id"], seen: ["Last seen", "u.last_seen_at DESC, u.id"] };
const STATES: Record<string, [string, string]> = { "": ["Everyone", "1 = 1"], banned: ["Banned", "u.banned_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until > :now)"], open: ["Email not confirmed", "u.email_verified_at IS NULL"], refused: ["Email doesn't arrive", "u.mail_refused > 0"],
  twofactor: ["With two-factor login", "u.totp_at IS NOT NULL"], quiet: ["Never wrote", "u.post_count = 0"], team: ["Team", "g.is_staff = 1"] };
const banned = (u: Row) => !!u.banned_at && (!u.banned_until || u.banned_until > Date.now());
const stateTags = (u: Row) => html`${banned(u) && html`<span class="tag bad">Banned</span>`}${mailEnabled && !u.email_verified_at && html`<span class="tag">Not confirmed</span>`}${mailEnabled && u.mail_refused > 0 && html`<span class="tag bad">Unreachable</span>`}`;
function memberPage(c: Ctx, error = "") {
  const q = c.q("name").slice(0, 60), sort = Object.hasOwn(SORTS, c.q("sort")) ? c.q("sort") : "new", state = Object.hasOwn(STATES, c.q("state")) ? c.q("state") : "", group = c.num("group");
  const like = `%${q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`, groups = db.all("SELECT * FROM groups WHERE id <> ? ORDER BY id", GUEST), given = groups.filter((g) => !hasMore(c.access, g));
  const where = `u.deleted_at IS NULL AND (u.username_key LIKE ?1 ESCAPE '\\' OR u.email LIKE ?1 ESCAPE '\\') AND (?2 = 0 OR u.group_id = ?2 OR EXISTS (SELECT 1 FROM user_groups x WHERE x.user_id = u.id AND x.group_id = ?2)) AND ${STATES[state][1].replace(":now", String(Date.now()))}`;
  const total: number = db.value(`SELECT COUNT(*) FROM users u JOIN groups g ON g.id = u.group_id WHERE ${where}`, like, group);
  const list = db.all(`SELECT u.*, g.name group_name, g.is_staff FROM users u JOIN groups g ON g.id = u.group_id WHERE ${where} ORDER BY ${SORTS[sort][1]} LIMIT 30 OFFSET ?3`, like, group, (c.page - 1) * 30);
  return adminPage(c, tr("Members"), html`${problem(error)}
    <form class="panel form filter" action="/admin/members">${field({ label: tr("Name or email"), name: "name", type: "search", value: q })}
      ${select(tr("Group"), "group", [["0", tr("All groups")], ...groups.map((g): [number, string] => [g.id, tr(g.name)])], group)}
      ${select(tr("Status"), "state", Object.entries(STATES).map(([k, [l]]): [string, string] => [k, tr(l)]), state)}
      ${select(tr("Order"), "sort", Object.entries(SORTS).map(([k, [l]]): [string, string] => [k, tr(l)]), sort)}<button class="btn">Show</button></form>
    <div class="head tight"><p class="hint">${plural(total, "member", "members")}</p><details class="menu"><summary class="btn quiet">${icon("plus")}Add a member</summary><div class="wide">
      <form method="post" action="/admin/members/new">${field({ label: tr("Name"), name: "username", attrs: 'required maxlength="24" autocomplete="off"' })}${field({ label: tr("Email"), name: "email", type: "email", attrs: 'required autocomplete="off"' })}
        ${field({ label: tr("Password"), name: "password", type: "password", attrs: 'required minlength="10" autocomplete="new-password"', hint: tr("At least 10 characters. They can change it after logging in.") })}<button class="btn">Create the account</button></form></div></details></div>
    ${list.length ? html`<form method="post" action="/admin/members/bulk"><div class="panel scroll"><table class="rows"><thead><tr><th class="pick"><span class="sr">Choose</span></th><th>Name</th><th>Group</th><th class="end">Posts</th><th class="less">Joined</th><th class="still">Last seen</th><th class="less">Two-factor</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${list.map((u) => html`<tr>
      <td class="pick">${u.id !== c.user!.id && mayChangeMember(c.access, u) && html`<input type="checkbox" name="member" value="${u.id}" aria-label="Choose ${u.username}">`}</td>
      <td><span class="who-cell">${avatar(u as any, "s")}<span><a href="/admin/members/${u.id}"><b>${u.username}</b></a>${stateTags(u)}<small>${u.email}</small></span></span></td><td>${u.is_staff ? teamTag(u.group_id, u.group_name) : tr(u.group_name)}</td>
      <td class="end">${fmt(u.post_count)}</td><td class="still less">${shortDate(u.created_at)}</td><td class="still">${u.last_seen_at ? when(u.last_seen_at) : "–"}</td><td class="less">${u.totp_at ? tr("On") : tr("Off")}</td>
      <td class="end"><a class="btn quiet small" href="/admin/members/${u.id}">Manage<span class="sr"> ${u.username}</span></a></td></tr>`)}</tbody></table></div>
      <div class="panel form bulk"><b>With the chosen members</b><select name="do" aria-label="What to do">${given.map((g) => html`<option value="group-${g.id}">${tr`Move to “${tr(g.name)}”`}</option>`)}${c.access.team("ban") && html`<option value="ban">Ban for good</option><option value="unban">Lift the ban</option>`}</select>
        <input name="reason" maxlength="300" placeholder="Reason, for a ban" aria-label="Reason, for a ban"><button class="btn quiet" data-confirm="Do this with all chosen members?">Do it</button></div></form>` : html`<p class="empty panel">Nobody fits.</p>`}${
      c.req.method === "GET" && pager(c, c.page, Math.ceil(total / 30))}`);
}
/** Everything about one member in one place. */
function memberSheet(c: Ctx, u: Row, link = ""): Raw {
  const may = mayChangeMember(c.access, u), me = u.id === c.user!.id, g = db.get("SELECT * FROM groups WHERE id = ?", u.group_id)!;
  const given = db.all("SELECT * FROM groups WHERE id <> ? ORDER BY id", GUEST).filter((x) => !hasMore(c.access, x)), profile = url("member", u.id, u.username);
  const more = db.all("SELECT g.name FROM user_groups x JOIN groups g ON g.id = x.group_id WHERE x.user_id = ? ORDER BY g.id", u.id), warnings: number = db.value("SELECT COUNT(*) FROM decisions WHERE user_id = ? AND kind = 'warning' AND withdrawn_at IS NULL", u.id);
  const exceptions: number = db.value("SELECT COUNT(*) FROM member_rights WHERE user_id = ?", u.id);
  const inviter = u.invited_by && db.get("SELECT id, username FROM users WHERE id = ?", u.invited_by);
  const facts: [string, unknown][] = [[tr("Email"), html`${u.email}${mailEnabled && html` <span class="hint">(${u.email_verified_at ? tr("confirmed") : tr("not confirmed")})</span>`}`], [tr("Joined"), when(u.created_at)], [tr("Last seen"), u.last_seen_at ? when(u.last_seen_at) : "–"],
    [tr("Posts"), fmt(u.post_count)], [tr("Warnings"), fmt(warnings)], ...(inviter ? [[tr("Invited by"), userLink(inviter.id, inviter.username)] as [string, unknown]] : []), ...(more.length ? [[tr("Further groups"), more.map((x) => tr(x.name)).join(", ")] as [string, unknown]] : []),
    ...(mailEnabled && u.mail_refused > 0 ? [[tr("Last refused email"), html`${when(u.mail_refused_at)}<br><span class="hint">${u.mail_answer}</span>${u.mail_refused >= REFUSALS && html`<br>${tr("Only gets what they ask for, such as a new password.")}`}`] as [string, unknown]] : [])];
  return adminPage(c, u.username, html`<p class="up-link"><a href="/admin/members">All members</a></p>
    ${link && html`<div class="note ok"><p><b>Password reset link</b>, valid for 24 hours. It is only shown this once.</p><p><code>${link}</code></p></div>`}
    <section class="panel sheet-head">${avatar(u as any, "l")}<div><h2>${u.username} ${g.is_staff ? html`${teamTag(g.id, g.name)}` : html`<span class="tag">${tr(g.name)}</span>`}${stateTags(u)}</h2>
      <dl class="known">${facts.map(([l, v]) => html`<div><dt>${l}</dt><dd>${v as Raw}</dd></div>`)}</dl></div>
      <p class="row"><a class="btn quiet" href="${profile}">Profile</a><a class="btn quiet" href="/search?author=${encodeURIComponent(u.username)}">Posts</a></p></section>
    ${!may && html`<p class="note">You can look at this account, but not change it, because it has more rights than yours.</p>`}
    <div class="duo">
      <section class="panel form"><h2>Group</h2>${me ? html`<p class="hint">You can't change your own group. That way there is always an administrator left.</p>` : !may ? html`<p>${tr(g.name)}</p>` : html`<form method="post" action="/admin/members/${u.id}/group"><input type="hidden" name="back" value="1">
        <div class="field"><label for="m-group">Main group</label><select id="m-group" name="group">${given.map((x) => html`<option value="${x.id}"${x.id === u.group_id && raw(" selected")}>${tr(x.name)}</option>`)}</select><small>It decides the rights. Further groups are added on the page of the group.</small></div><button class="btn">Save group</button></form>`}</section>
      ${!g.is_admin && html`<section class="panel form"><h2>Exceptions</h2><p class="hint">What this member can do beyond the groups, or never, for example moderate a single forum.</p><p>${exceptions ? plural(exceptions, "setting", "settings") : tr("None so far.")}</p>${may && !me && html`<a class="btn quiet" href="${permissionsAt(0, `u${u.id}`)}">Change exceptions</a>`}</section>`}
      <section class="panel form"><h2>Name</h2><p>${u.username}</p>${may && html`<a class="btn quiet" href="/admin/members/${u.id}/name">Change the name</a>`}</section>
      <section class="panel form"><h2>Login</h2><p class="hint">You never see a password. With a link, the member sets a new one.</p>
        ${may ? html`<form method="post" action="/admin/members/${u.id}/link"><input type="hidden" name="back" value="1"><button class="btn quiet">Create a password link</button></form>` : ""}
        <p class="gap-top">Two-factor login: <b>${u.totp_at ? tr("On") : tr("Off")}</b></p>${may && u.totp_at && !me ? html`<form method="post" action="/admin/members/${u.id}/2fa" data-confirm="Turn off two-factor login for ${u.username}? Make sure it is really them asking."><input type="hidden" name="back" value="1"><button class="btn quiet">Turn off</button></form>` : ""}</section>
      ${may && !me && html`<section class="panel form"><h2>Email address</h2><form method="post" action="/admin/members/${u.id}/email">${field({ label: tr("Address"), name: "email", type: "email", value: u.email, attrs: 'required maxlength="200" autocomplete="off"' })}
        ${mailEnabled && html`<label class="check"><input type="checkbox" name="sure"> I know that it is theirs: no confirmation needed</label>`}<button class="btn quiet">Save address</button></form></section>`}
      ${c.access.team("ban") && !g.is_staff && !me && html`<section class="panel form"><h2>Ban</h2>${banned(u) ? html`<p>Banned ${u.banned_until ? html`until ${shortDate(u.banned_until)}` : tr("for good")}. Reason: ${u.ban_reason}</p><form method="post" action="/member/${u.id}/unban"><button class="btn quiet">Lift the ban</button></form>`
        : html`<form method="post" action="/member/${u.id}/ban">${field({ label: tr("Reason"), name: "reason", attrs: 'required maxlength="300"', hint: tr("The member reads it.") })}${select(tr("For how long"), "days", [["1", tr("1 day")], ["7", tr("7 days")], ["30", tr("30 days")], ["0", tr("For good")]], "7")}
          <div class="row"><button class="btn danger">Ban</button>${c.access.team("warn") && html`<a class="btn quiet" href="/member/${u.id}/warn">Warn instead</a>`}</div></form>`}</section>`}
      ${may && !me && c.access.isAdmin && html`<section class="panel form"><h2>Delete the account</h2><p class="hint">The account, the profile and private data are removed for good. Posts stay without a name, unless you remove them, too.</p>
        <form method="post" action="/admin/members/${u.id}/delete" data-confirm="Delete the account of ${u.username} for good? This can't be undone."><label class="check"><input type="checkbox" name="posts"> Remove their posts, too</label><label class="check"><input type="checkbox" name="messages"> Remove the text of their private messages, too</label><button class="btn danger">Delete the account</button></form></section>`}
    </div>`, false);
}
get("/admin/members", (c) => { c.needAdmin(); return c.html(memberPage(c)); });
post("/admin/members/new", async (c) => {
  const me = c.needAdmin(), f = await c.form(), name = f.str("username", 24);
  const made = await createUser(name, f.str("email", 200).toLowerCase(), f.str("password", 200));
  if (!made.id) return c.html(memberPage(c, made.error), 422);
  logAction(me.id, "Member added", name, url("member", made.id, name));
  return c.redirect(`/admin/members/${made.id}`, tr`${name} has an account now.`);
});
get("/admin/members/:id", (c) => { c.needAdmin(); return c.html(memberSheet(c, memberOr404(c))); });
post("/admin/members/bulk", async (c) => {
  const me = c.needAdmin(), f = await c.form(), what = f.str("do"), reason = f.str("reason", 300), ids = [...new Set(f.all("member").map(Number))].filter((n) => n > 0 && n !== me.id).slice(0, 100);
  const g = what.startsWith("group-") ? db.get("SELECT * FROM groups WHERE id = ? AND id <> ?", Number(what.slice(6)), GUEST) : undefined;
  if (!ids.length) return c.redirect("/admin/members", "Nobody was chosen.");
  if (g) mustMayGive(c.access, g); else if (!["ban", "unban"].includes(what)) throw notFound(); else if (!c.access.team("ban")) throw forbidden();
  if (what === "ban" && !reason) return c.html(memberPage(c, "Give a reason for the ban."), 422);
  let done = 0;
  for (const id of ids) {
    const u = db.get("SELECT u.*, g.is_staff FROM users u JOIN groups g ON g.id = u.group_id WHERE u.id = ? AND u.deleted_at IS NULL", id);
    if (!u || !mayChangeMember(c.access, u) || (!g && u.is_staff)) continue;
    if (g) { if (u.group_id === g.id || !AR.mayLift(c.access, { id: u.group_id })) continue; db.run("UPDATE users SET group_id = ? WHERE id = ?", g.id, u.id); logAction(me.id, `Group changed: ${g.name}`, u.username, url("member", u.id, u.username)); }
    else if (what === "ban") { if (banned(u)) continue; ban(u, me.id, 0, reason); }
    else { if (!banned(u)) continue; unban(u, me.id); }
    done++;
  }
  return c.redirect("/admin/members", done === ids.length ? tr`Done for ${plural(done, "member", "members")}.` : tr`Done for ${done} of ${ids.length}. The others were already like that or are out of your reach.`);
});
post("/admin/members/:id/email", async (c) => {
  const me = c.needAdmin(), u = memberOr404(c), f = await c.form(), email = f.str("email", 200).toLowerCase();
  if (u.id === me.id) return c.redirect("/account");
  mustMayChange(c.access, u);
  if (email === u.email) return c.redirect(`/admin/members/${u.id}`);
  const error = checkEmail(email);
  if (error) throw new HttpError(422, error);
  db.tx(() => {
    db.run(`UPDATE users SET email = ?, email_verified_at = ?, ${FRESH} WHERE id = ?`, email, f.has("sure") || !mailEnabled ? Date.now() : null, u.id);
    // Links sent to the old address must stop working, too
    for (const table of ["sessions", "password_resets", "email_tokens"]) db.run(`DELETE FROM ${table} WHERE user_id = ?`, u.id);
  });
  logAction(me.id, "Email address changed", u.username, url("member", u.id, u.username));
  return c.redirect(`/admin/members/${u.id}`, tr`The address of ${u.username} is changed. They have to log in again.`);
});
post("/admin/members/:id/delete", async (c) => {
  const me = c.needAdmin(), u = memberOr404(c), f = await c.form();
  if (!c.access.isAdmin || u.id === me.id) throw forbidden();
  mustMayChange(c.access, u);
  if (isLastAdmin(u)) throw new HttpError(422, "This is the only administrator. Appoint someone else first.");
  await deleteAccount(u, { posts: f.has("posts"), messages: f.has("messages") });
  logAction(me.id, "Account deleted", `Deleted member ${u.id}`, `/member/${u.id}`); // the log doesn't keep the name either
  return c.redirect("/admin/members", tr`The account of ${u.username} is deleted.`);
});
post("/admin/members/:id/group", async (c) => {
  const me = c.needAdmin();
  const u = memberOr404(c);
  const f = await c.form(), g = db.get("SELECT * FROM groups WHERE id = ? AND id <> ?", f.int("group"), GUEST);
  if (u.id === me.id) throw new HttpError(403, "You can't change your own group. That way there is always an administrator left.");
  if (!g) throw notFound("This group doesn't exist.");
  mustMayChange(c.access, u);
  mustMayGive(c.access, g);
  if (u.group_id !== g.id) AR.mustMayLift(c.access, { id: u.group_id });
  db.run("UPDATE users SET group_id = ? WHERE id = ?", g.id, u.id);
  logAction(me.id, `Group changed: ${g.name}`, u.username, url("member", u.id, u.username));
  return c.redirect(f.has("back") ? `/admin/members/${u.id}` : "/admin/members", tr`${u.username} is now in “${tr(g.name)}”.`);
});
post("/admin/members/:id/link", (c) => {
  const me = c.needAdmin();
  const u = memberOr404(c);
  mustMayChange(c.access, u);
  const base = config.baseUrl.replace(/\/$/, "") || `http://${c.req.headers.host}`;
  logAction(me.id, "Password link created", u.username, url("member", u.id, u.username));
  return c.html(memberSheet(c, u, `${base}/reset/${createReset(u.id)}`));
});

post("/admin/members/:id/2fa", (c) => {
  const me = c.needAdmin();
  const u = memberOr404(c);
  if (u.id === me.id) return c.redirect("/account/security");
  mustMayChange(c.access, u);
  disable(u);
  logAction(me.id, "Two-factor login turned off", u.username, url("member", u.id, u.username));
  return c.redirect(`/admin/members/${u.id}`, tr`Two-factor login is off for ${u.username}.`);
});

/* ---------- Groups ---------- */

const isTeam = (g: Row) => g.is_staff || g.areas !== "";
const GROUP_COLORS = ["None", "Red", "Orange", "Green", "Teal", "Blue", "Violet"];
const groupPage = (c: Ctx, error = "") => adminPage(c, tr("Groups"), html`${problem(error)}${adder(tr("New group"), error && c.req.method === "POST" && c.path === "/admin/groups", html`<form method="post" class="panel form">${field({ label: tr("Name"), name: "name", attrs: 'required maxlength="40"' })}
    <label class="check"><input type="checkbox" name="staff"> Staff: can ban members and moderates every forum that isn't set up differently</label>
    <button class="btn">Create group</button></form>`)}<div class="panel scroll"><table class="rows"><thead><tr><th>Group</th><th class="end">Members</th><th>Team</th><th>Uploads</th><th><span class="sr">Actions</span></th></tr></thead><tbody>
  ${db.all("SELECT g.*, (SELECT COUNT(*) FROM users WHERE group_id = g.id AND deleted_at IS NULL) + (SELECT COUNT(*) FROM user_groups x JOIN users u ON u.id = x.user_id WHERE x.group_id = g.id AND u.group_id <> g.id AND u.deleted_at IS NULL) n FROM groups g ORDER BY id").map((g) => html`<tr>
    <td>${isTeam(g) && groupSign(g.id)}<b class="${g.color ? `gc-${g.color}` : ""}">${g.builtin ? tr(g.name) : g.name}</b>${g.areas && html` <span class="tag">Limited administrators</span>`}</td>
    <td class="end">${g.id === GUEST ? "–" : html`<a href="/admin/members?group=${g.id}">${fmt(g.n)}</a>`}</td><td>${g.is_staff ? tr("Yes") : tr("No")}</td>
    <td>${g.id === GUEST ? "–" : g.file_mb ? tr`${g.file_mb} MB per file, ${fmt(g.quota_mb)} MB in total` : tr("None")}</td>
    <td class="end"><span class="row-acts">${!g.builtin && html`<a class="act" href="/admin/groups/${g.id}">Members and joining<span class="sr"> of ${g.name}</span></a>`}
      ${g.id !== GUEST && html`<a class="act" href="/admin/groups/${g.id}/limits">Look and uploads<span class="sr"> of ${tr(g.name)}</span></a>`}
      ${g.id === GUEST ? "" : g.is_admin ? html`<span class="hint">All permissions</span>` : html`<a class="act" href="${permissionsAt(0, g.id)}">Permissions<span class="sr"> of ${tr(g.name)}</span></a>`}
      ${!g.builtin && html`<form method="post" action="/admin/groups/${g.id}/delete" data-confirm="Delete group “${g.name}”?"><button class="act bad">Delete<span class="sr"> ${g.name}</span></button></form>`}</span></td></tr>`)}</tbody></table></div>
  <p class="hint">What a group can do in a forum is set on that forum's page, and everything else under “Permissions”. Open a group to add members or to let people join. Members can be in several groups and have the rights of all of them.</p>`);
get("/admin/groups/:id/limits", (c) => {
  c.needAdmin();
  const g = db.get("SELECT * FROM groups WHERE id = ?", c.id);
  if (!g || g.id === GUEST) throw notFound();
  const own = asset(`group-${g.id}`);
  return c.html(adminPage(c, tr`Look and uploads of “${tr(g.name)}”`, html`<p class="up-link"><a href="/admin/groups">All groups</a></p><form method="post" action="/admin/groups/${g.id}/limits" class="panel form">
    ${select(tr("Name colour"), "color", GROUP_COLORS.map((x, i): [number, string] => [i, tr(x)]), g.color)}
    ${isTeam(g) && signPicker(g.sign, !!g.is_admin)}
    ${field({ label: tr("MB per file"), name: "file", type: "number", value: g.file_mb, attrs: 'min="0" max="500"', hint: tr("0 means that members of this group can't upload anything.") })}
    ${field({ label: tr("MB in total"), name: "quota", type: "number", value: g.quota_mb, attrs: 'min="0" max="1000000"', hint: tr("For everything one member has uploaded.") })}<button class="btn">Save</button></form>
    ${isTeam(g) && ownSign(`/admin/groups/${g.id}/sign`, own)}`));
});
get("/admin/groups", (c) => { c.needAdmin(); return c.html(groupPage(c)); });
post("/admin/groups", async (c) => {
  const me = c.needAdmin();
  const f = await c.form();
  const name = f.str("name", 40);
  if (!name) return c.html(groupPage(c, "Enter a name."), 422);
  if (C.nameTaken(name)) return c.html(groupPage(c, "There is a group with this name already."), 422);
  if (f.has("staff")) mustMayGive(c.access, db.get("SELECT * FROM groups WHERE id = ?", MODERATOR)!);
  const from = f.has("staff") ? MODERATOR : MEMBER;
  const id = db.run("INSERT INTO groups (name, is_staff) VALUES (?, ?)", name, f.has("staff") ? 1 : 0).id;
  // Without stored rights a group would see every forum, so it starts with those of members, or for the team with those of moderators.
  db.run("INSERT INTO permissions SELECT node_id, ?, view, topic, reply, moderate FROM permissions WHERE group_id = ?", id, from);
  db.run("INSERT INTO fine_rights (group_id, node_id, name, value) SELECT ?, node_id, name, value FROM fine_rights WHERE group_id = ?", id, from);
  if (from === MEMBER) {
    db.run("UPDATE permissions SET moderate = 0 WHERE group_id = ? AND moderate > 0", id);
    for (const r of db.all("SELECT node_id, name FROM fine_rights WHERE group_id = ? AND value > 0", id)) if (isPower(r.name)) AR.setValue(id, r.node_id ?? 0, r.name as AnyRight, undefined);
  }
  logAction(me.id, "Group created", name, "/admin/groups");
  return c.redirect("/admin/groups", tr`Group “${name}” created.`);
});
post("/admin/groups/:id/limits", async (c) => {
  const me = c.needAdmin();
  const g = db.get("SELECT * FROM groups WHERE id = ?", c.id);
  if (!g || g.id === GUEST) throw notFound();
  const f = await c.form();
  mustMayGive(c.access, g);
  if (!c.access.isAdmin && (f.int("file") > c.access.fileMb || f.int("quota") > c.access.quotaMb)) throw forbidden("You can't give a group more space than you have yourself.");
  const at = (n: string, max: number) => Math.min(Math.max(0, f.int(n)), max);
  const wish = f.str("sign"), sign = isTeam(g) && f.has("sign") && (wish === "" || wish === "none" || Object.hasOwn(TEAM_SIGNS, wish)) ? wish : g.sign;
  db.run("UPDATE groups SET file_mb = ?, quota_mb = ?, color = ?, sign = ? WHERE id = ?", at("file", 500), at("quota", 1e6), f.has("color") ? at("color", GROUP_COLORS.length - 1) : g.color, sign, g.id);
  logAction(me.id, "Upload limits changed", `${g.name}: ${at("file", 500)} MB per file, ${at("quota", 1e6)} MB in total`, "/admin/groups");
  return c.redirect("/admin/groups", "Limits saved.");
});
const signGroup = (c: Ctx) => { c.needAdmin(); const g = db.get("SELECT * FROM groups WHERE id = ?", c.id); if (!g || !isTeam(g)) throw notFound(); mustMayGive(c.access, g); return g; };
post("/admin/groups/:id/sign", async (c) => {
  const g = signGroup(c);
  if (!await saveSign(c, `group-${g.id}`)) return c.json({ error: tr("This type of file doesn't work here.") }, 422);
  logAction(c.user!.id, "Group icon changed", g.name, "/admin/groups");
  return c.json({ ok: true });
});
post("/admin/groups/:id/sign/remove", (c) => {
  const g = signGroup(c);
  db.run("DELETE FROM assets WHERE name = ?", `group-${g.id}`);
  logAction(c.user!.id, "Group icon changed", g.name, "/admin/groups");
  return c.redirect(`/admin/groups/${g.id}/limits`, "Removed.");
});
post("/admin/groups/:id/delete", (c) => {
  const me = c.needAdmin();
  const g = db.get("SELECT * FROM groups WHERE id = ?", c.id);
  if (!g || g.builtin || g.id === ADMIN) throw notFound();
  mustMayGive(c.access, g);
  AR.mustMayLift(c.access, g);
  if (db.get("SELECT 1 FROM users WHERE group_id = ? LIMIT 1", g.id)) return c.html(groupPage(c, "This group still has members."), 422);
  db.run("DELETE FROM groups WHERE id = ?", g.id); db.run("DELETE FROM assets WHERE name = ?", `group-${g.id}`);
  logAction(me.id, "Group deleted", g.name);
  return c.redirect("/admin/groups", tr`Group “${g.name}” deleted.`);
});

/* ---------- Labels ---------- */

const COLORS: [number, string][] = [[0, "Brown"], [1, "Blue"], [2, "Berry"], [3, "Green"], [4, "Purple"], [5, "Teal"]];
const labelPage = (c: Ctx, error = "") => adminPage(c, tr("Labels"), html`${problem(error)}<p>Labels mark topics, for example “Question” or “Guide”. Every forum can be filtered by them.</p>
  ${adder(tr("New label"), error || !labels().length, html`<form method="post" action="/admin/labels" class="panel form">${field({ label: tr("Name"), name: "name", attrs: 'required maxlength="24"' })}${select(tr("Colour"), "color", trPairs(COLORS), 1)}<button class="btn">Create label</button></form>`)}
  ${labels().length > 0 && html`<div class="panel scroll"><table><thead><tr><th>Label</th><th>Used in</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${labels().map((l) => html`<tr><td>${labelTag(l.name, l.color)}</td><td>${plural(db.value("SELECT COUNT(*) FROM topic_labels WHERE label_id = ?", l.id), "topic", "topics")}</td>
    <td><form method="post" action="/admin/labels/${l.id}/delete" data-confirm="Delete label “${l.name}”? The topics are kept."><button class="act bad">Delete</button></form></td></tr>`)}</tbody></table></div>`}`);
get("/admin/labels", (c) => { c.needAdmin(); return c.html(labelPage(c)); });
post("/admin/labels", async (c) => {
  const me = c.needAdmin();
  const f = await c.form();
  const name = f.str("name", 24);
  if (!name) return c.html(labelPage(c, "Enter a name."), 422);
  db.run("INSERT INTO labels (name, color) VALUES (?, ?)", name, Math.min(Math.max(0, f.int("color")), 5));
  logAction(me.id, "Label created", name, "/admin/labels");
  return c.redirect("/admin/labels", tr`Label “${name}” created.`);
});
post("/admin/labels/:id/delete", (c) => {
  const me = c.needAdmin(), l = db.get("SELECT * FROM labels WHERE id = ?", c.id);
  if (!l) throw notFound();
  db.run("DELETE FROM labels WHERE id = ?", l.id);
  db.run("DELETE FROM watches WHERE kind = 'label' AND ref = ?", l.id);
  logAction(me.id, "Label deleted", l.name, "/admin/labels");
  return c.redirect("/admin/labels", "Label deleted.");
});
