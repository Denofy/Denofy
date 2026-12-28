/** The mail server, in the administration. Whoever changes it can read links for new passwords, so only full administrators can. */
import { isIPv6 } from "node:net";
import { domainToASCII } from "node:url";
import { config, mailEnabled, mailToFolder, serverMail } from "../config.ts";
import { db, type Row } from "../db.ts";
import { logAction } from "../forum.ts";
import * as R from "../returned.ts";
import { logError } from "../errors.ts";
import { get, HttpError, notFound, post, type Ctx, type Form } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { tr, trPairs } from "../i18n.ts";
import { letterHtml, letterText, logoFits, type LetterLook } from "../letter.ts";
import { deliver } from "../mail.ts";
import { sampleLetter } from "../mails.ts";
import { asset, CORNERS, isColor } from "../style.ts";
import { mailServer, saveSettings, settings } from "../settings.ts";
import { fmt, newToken, sha256 } from "../util.ts";
import { adminPage } from "../views/admin.ts";
import { choice, field, problem, select, when } from "../views/layout.ts";

/** What is wrong and what to do about it, for the errors that happen while setting up. */
function advice(error: string): string {
  const is = (x: RegExp) => x.test(error);
  return is(/ENOTFOUND|EAI_AGAIN/) ? tr("There is no server with this name. Check the spelling.")
    : is(/^Login/) ? tr("The mail server refuses the login. Check user name and password. Some providers want an extra password for programs.")
    : is(/wrong version number|packet length|offers no encryption/i) ? tr("The encryption doesn't fit the port. 587 goes with STARTTLS, 465 with TLS from the start.")
    : is(/certificate|altnames/i) ? tr("The certificate of the mail server is not valid for this name. Use exactly the name your provider gives.")
    : is(/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|too long|closed the connection|Connection failed/) ? tr("The mail server doesn't answer. Check name, port and encryption. Some hosting providers block sending email until you ask them.")
    : is(/^MAIL FROM/) ? tr("The mail server doesn't accept the sender address. It usually has to belong to the account.") : "";
}
/** Sends a test to an administrator, through the mail server in use or another one. Returns an error message or an empty string. */
export async function tryMail(u: Row, via?: { url: string; from: string }): Promise<string> {
  try {
    await deliver({ to: u.email, subject: tr`Test email from ${settings().name}`, text: tr`Hello ${u.username},\n\nif you can read this, sending email works.\n` }, via);
    return "";
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e), help = advice(error), failed = tr`Sending failed: ${error}`;
    return help ? `${help} ${failed}` : failed;
  }
}

const nameOf = (address: string) => new URL(address).hostname;
export const mailState = (): Raw => html`<p>${config.smtpUrl ? html`Sent through <b>${nameOf(config.smtpUrl)}</b> from ${config.mailFrom}.` : html`Development mode: mails are written to <code>${config.mailDir}</code> and not sent.`}
  ${fmt(db.value("SELECT COUNT(*) FROM mail_queue"))} waiting.</p>`;

const KEYS = ["smtpHost", "smtpPort", "smtpTls", "smtpUser", "smtpSecret", "mailFrom"] as const;
type Values = Record<typeof KEYS[number], string>;
const saved = (): Values => { const s = settings(); return Object.fromEntries(KEYS.map((k) => [k, s[k]])) as Values; };

function page(c: Ctx, v = saved(), error = ""): Raw {
  const now = saved(), start = c.q("from") === "start";
  const state = html`<section class="panel form"><h2>Now</h2>${mailEnabled ? html`${mailState()}
      ${!!config.smtpUrl && html`<p class="hint">${now.smtpHost ? tr("Set up on this page.") : tr("Set up where the server runs, with SMTP_URL and MAIL_FROM.")}</p>`}
      <div class="row"><form method="post" action="/admin/mail/test"><button class="btn quiet">Send test email to ${c.user!.email}</button></form>${start && html`<a class="btn" href="/admin/start?step=mail">Back to the first steps</a>`}<a class="btn quiet" href="/admin/mail/design">Email design</a></div>`
    : html`<p>Not set up. Without a mail server, members can't confirm addresses, reset passwords themselves or get notifications by email.</p>`}</section>`;
  const at = settings().returnedKey, last = Number(settings().returnedAt), back = mailEnabled && html`<section class="panel form"><h2>Emails that come back later</h2>
    <p>Many providers accept every email first and only find out afterwards that an address doesn't exist or that somebody marked the email as spam. They can report that to your forum. Then it stops writing to addresses that don't exist, and turns off emails for whoever calls them spam.</p>
    ${at ? html`<div class="field"><label for="f-returned">Address for the reports</label><input id="f-returned" readonly value="${config.siteUrl}/mail/returned/${at}"><small>Enter it at your provider as a webhook for bounces and complaints. It works with Amazon SES, Brevo, Mailgun, Mailjet, Postmark and SendGrid. Keep it secret.</small></div>
      <p class="hint">${last > 0 ? html`Last report: ${when(last)}` : tr("No report yet.")}</p>
      <div class="row"><form method="post" action="/admin/mail/returned"><button class="btn quiet">New address</button></form><form method="post" action="/admin/mail/returned"><input type="hidden" name="off" value="1"><button class="btn quiet danger">Turn off</button></form></div>`
    : html`<form method="post" action="/admin/mail/returned"><button class="btn quiet">Turn on</button></form>`}</section>`;
  if (mailToFolder) return adminPage(c, "Email", html`${problem(error)}${state}${back}<p class="note">MAIL_DIR is set where the server runs, so a mail server can't be chosen here.</p>`);
  return adminPage(c, "Email", html`${problem(error)}${state}${back}
    ${!config.baseUrl && html`<p class="note bad">BASE_URL is not set where the server runs. Without it, links in emails would lead nowhere, so set it first and restart the forum.</p>`}
    <form method="post" action="/admin/mail${start && "?from=start"}" class="panel form"><h2>Mail server</h2>
      <p>Your email provider calls this SMTP or outgoing mail.${!now.smtpHost && !!serverMail.url && html` What you save here counts instead of the settings of the server.`}</p>
      ${field({ label: tr("Server name"), name: "smtpHost", value: v.smtpHost, attrs: 'required maxlength="253" placeholder="smtp.example.org" autocomplete="off" autocapitalize="off" spellcheck="false"' })}
      ${choice(tr("Encryption"), "smtpTls", [["start", tr("STARTTLS")], ["full", tr("TLS from the start")]], v.smtpTls)}
      ${field({ label: tr("Port"), name: "smtpPort", value: v.smtpPort, hint: tr("Leave empty for the usual one: 587 with STARTTLS, 465 with TLS from the start."), attrs: 'inputmode="numeric" maxlength="5" autocomplete="off"' })}
      ${field({ label: tr("User name"), name: "smtpUser", value: v.smtpUser, hint: tr("Often the whole email address. Leave empty if the server wants no login."), attrs: 'maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false"' })}
      ${field({ label: tr("Password"), name: "smtpSecret", type: "password", hint: now.smtpSecret ? tr("Leave empty to keep the saved one. It is needed again for another server or user name.") : tr("It is saved in the database of the forum, and so in its backups, too."), attrs: 'maxlength="500" autocomplete="new-password"' })}
      ${field({ label: tr("Sender address"), name: "mailFrom", value: v.mailFrom, type: "email", hint: tr("Members see it as the sender. Most providers only accept addresses of your own account."), attrs: 'required maxlength="200" placeholder="forum@example.org" autocomplete="off"' })}
      <p class="hint">Once email works, members have to confirm their address before they can post, also those who are already here. You can turn that off in <a href="/admin/settings/join#f-confirmEmail">the settings</a>.</p>
      <p class="hint">The test sends an email to ${c.user!.email}. Nothing is saved if that fails.</p>
      <div class="row"><button class="btn" name="act" value="test">Test and save</button><button class="btn quiet" name="act" value="save">Save without a test</button></div></form>
    ${!!now.smtpHost && html`<form method="post" action="/admin/mail/remove" class="panel form" data-confirm="Delete the saved mail server?"><h2>${serverMail.url ? tr("Use the settings of the server") : tr("Turn email off")}</h2>
      <p>${serverMail.url ? tr`Deletes what is saved here. Then ${nameOf(serverMail.url)} sends the emails again.` : tr("Deletes what is saved here, and the emails that still wait.")}</p>
      <button class="btn quiet danger">${serverMail.url ? tr("Use the settings of the server") : tr("Turn email off")}</button></form>`}`);
}

/** Puts a name into the form the network uses, or returns an empty string. */
function hostOf(s: string): string {
  const plain = s.replace(/^\[|\]$/g, "");
  if (isIPv6(plain)) return plain;
  const name = domainToASCII(s);
  return name.length < 254 && /^[a-z\d]([a-z\d.-]*[a-z\d])?$/.test(name) ? name : "";
}
function check(v: Values): string {
  return !config.baseUrl ? "BASE_URL has to be set first."
    : !hostOf(v.smtpHost) ? "Enter only the name of the mail server, for example smtp.example.org."
    : v.smtpPort && !(/^\d{1,5}$/.test(v.smtpPort) && Number(v.smtpPort) > 0 && Number(v.smtpPort) < 65536) ? "The port has to be a number from 1 to 65535."
    : !/^[^\s<>@"]+@[^\s<>@"]+$/.test(v.mailFrom) || !/^[\x21-\x7e]+$/.test(v.mailFrom) ? "The sender has to be a plain address such as forum@example.org."
    : /[\0\r\n]/.test(v.smtpUser + v.smtpSecret) ? "User name and password can't contain line breaks."
    : v.smtpUser && !v.smtpSecret ? "Enter the password for the mail server." : "";
}

get("/admin/mail", (c) => { c.needAdmin(); return c.html(page(c)); });
post("/admin/mail", async (c) => {
  const me = c.needAdmin();
  if (mailToFolder) throw notFound();
  const f = await c.form(), old = saved(), user = f.str("smtpUser");
  const v: Values = { smtpHost: f.str("smtpHost", 253), smtpPort: f.str("smtpPort", 10), smtpTls: f.str("smtpTls") === "full" ? "full" : "start", smtpUser: user, smtpSecret: user ? f.secret("smtpSecret").slice(0, 500) : "", mailFrom: f.str("mailFrom") };
  // The saved password only goes to the server it was meant for
  if (user && !v.smtpSecret && user === old.smtpUser && hostOf(v.smtpHost) === old.smtpHost) v.smtpSecret = old.smtpSecret;
  const wrong = check(v);
  if (wrong) return c.html(page(c, v, wrong), 422);
  v.smtpHost = hostOf(v.smtpHost);
  if (f.str("act") !== "save") {
    const error = await tryMail(me, mailServer(v));
    if (error) return c.html(page(c, v, `${error} ${tr("Nothing was saved.")}`), 422);
  }
  saveSettings(v);
  logAction(me.id, "Mail server changed", v.smtpHost, "/admin/mail");
  return c.redirect(c.q("from") === "start" ? "/admin/mail?from=start" : "/admin/mail", f.str("act") === "save" ? "Saved." : tr`Saved. Look for the test email to ${me.email}, in the spam folder, too.`);
});
post("/admin/mail/test", async (c) => {
  const me = c.needAdmin();
  if (!mailEnabled) throw notFound();
  const error = await tryMail(me);
  return error ? c.html(page(c, undefined, error), 422) : c.redirect("/admin/mail", tr`Test email sent to ${me.email}.`);
});
post("/admin/mail/remove", (c) => {
  const me = c.needAdmin(), { smtpHost } = saved();
  if (!smtpHost) return c.redirect("/admin/mail");
  saveSettings(Object.fromEntries(KEYS.map((k) => [k, k === "smtpTls" ? "start" : ""])));
  // Links in them would be out of date by the time somebody sets up email again
  if (!mailEnabled) db.run("DELETE FROM mail_queue");
  logAction(me.id, "Mail server removed", smtpHost, "/admin/mail");
  return c.redirect("/admin/mail", "Saved.");
});

/* ---------- Emails that come back later ---------- */

post("/admin/mail/returned", async (c) => {
  const me = c.needAdmin(), off = (await c.form()).has("off");
  saveSettings({ returnedKey: off ? "" : newToken(), returnedAt: "0" });
  logAction(me.id, "Mail server changed", tr("Emails that come back later"), "/admin/mail");
  return c.redirect("/admin/mail", "Saved.");
});
/** From the servers of the provider. The secret in the address is the proof. */
post("/mail/returned/:key", async (c) => {
  if (!R.isOn() || sha256(c.params.key) !== sha256(settings().returnedKey)) throw notFound();
  let body: unknown;
  try { body = JSON.parse((await c.raw(2_000_000)).toString("utf8")); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, "The report has to be JSON."); }
  const ask = R.confirmAt(body);
  if (ask) await fetch(ask, { signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Denofy" }, redirect: "error" }).catch((e) => logError("Emails that come back later", e));
  R.take(R.read(body));
  return c.json({ ok: true });
}, { crossSite: true });

/* ---------- Design ---------- */

const among = (value: string, ...all: string[]) => all.includes(value) ? value : "";
function lookOf(read: (name: string) => string, footer = read("mailFooter")): LetterLook {
  const color = (name: string, other: string) => isColor(read(name)) ? read(name).toLowerCase() : other;
  return { mailFormat: among(read("mailFormat"), "text"), mailColors: among(read("mailColors"), "own"), mailBar: color("mailBar", "#174a38"), mailButton: color("mailButton", "#17634a"),
    mailHeader: among(read("mailHeader"), "plain", "color", "none"), mailLogo: read("mailLogo") ? "1" : "0", mailCorners: Object.hasOwn(CORNERS, read("mailCorners")) ? read("mailCorners") : "", mailFooter: footer.trim().slice(0, 500) };
}
get("/admin/mail/design", (c) => {
  c.needAdmin();
  const s = settings();
  return c.html(adminPage(c, "Email design", html`<div class="beside"><form method="post" class="panel form" data-letter><h2>Look</h2>
      <p>This is how everything looks that the forum sends by email. With JavaScript, the preview shows your choice right away. Emails change once you save.</p>
      ${choice(tr("Kind of email"), "mailFormat", [["", tr("With design")], ["text", tr("Only text")]], s.mailFormat)}
      ${choice(tr("Colours"), "mailColors", [["", tr("As on the forum")], ["own", tr("Your own")]], s.mailColors)}
      <div class="row colors"><div class="field"><label for="f-mailBar">Colour of the header</label><input id="f-mailBar" name="mailBar" type="color" value="${s.mailBar}"></div>
      <div class="field"><label for="f-mailButton">Colour of links and buttons</label><input id="f-mailButton" name="mailButton" type="color" value="${s.mailButton}"></div></div>
      ${select(tr("Header"), "mailHeader", [["", tr("As on the forum")], ["plain", tr("Plain")], ["color", tr("In the colour for the header")], ["none", tr("No header")]], s.mailHeader)}
      <label class="check"><input type="checkbox" name="mailLogo"${s.mailLogo === "1" && raw(" checked")}> Show the logo instead of the name</label>
      <p class="hint">${!asset("logo") ? html`There is no logo yet. Upload one under <a href="/admin/style">Style</a>.` : logoFits() ? tr("Mail programs load the logo from your forum. Many ask first, and show the name until then.") : tr("Your logo is an SVG file, which mail programs don't show. The name appears until you upload it as PNG, JPEG or WebP.")}</p>
      ${select(tr("Corners"), "mailCorners", [["", tr("As on the forum")], ...trPairs(Object.entries(CORNERS)).filter(([k]) => k)], s.mailCorners)}
      <div class="field"><label for="f-mailFooter">Text at the end of every email</label><textarea id="f-mailFooter" name="mailFooter" rows="4" maxlength="500" aria-describedby="h-mailFooter">${"\n"}${s.mailFooter}</textarea><small id="h-mailFooter">For example who runs the forum, with address and a link to the legal notice.</small></div>
      <p class="hint">What the emails say can be changed under <a href="/admin/texts">Texts of the interface</a>.</p>
      <div class="row"><button class="btn" name="act" value="save">Save</button>${mailEnabled && html`<button class="btn quiet" name="act" value="test">Save and send a test to ${c.user!.email}</button>`}</div></form>
    <section class="panel form"><h2>Preview</h2><form data-letter-view hidden><div class="row">
      ${choice(tr("Email"), "sample", [["", tr("Confirmation")], ["news", tr("Notifications")]], "")}${choice(tr("Shown in"), "scheme", [["light", tr("Light")], ["dark", tr("Dark")]], "light")}</div></form>
      <iframe class="letter" src="/admin/mail/design/preview" title="Preview" sandbox></iframe>
      <p class="hint">Mail programs differ a little. Programs that show no design get the same as text.</p></section></div>`));
});
/** A page of its own in a frame, because emails bring their styles along, which pages of the forum may not. */
get("/admin/mail/design/preview", (c) => {
  const me = c.needAdmin(), look = c.q("look") ? lookOf((n) => c.q(n)) : settings(), { subject, text } = sampleLetter(me, c.q("sample")), dark = c.q("scheme") === "dark";
  const body = look.mailFormat === "text" ? `<!DOCTYPE html>${html`<title>${subject}</title><pre style="white-space:pre-wrap;overflow-wrap:anywhere;font:15px/1.5 monospace;padding:16px;color:#111;background:#fff">${letterText(text, look)}</pre>`}`
    : letterHtml(subject, text, look, dark ? "dark" : "light").replace("</style>", "a { pointer-events: none; }</style>");
  return { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'self'; sandbox" }, body };
});
post("/admin/mail/design", async (c) => {
  const me = c.needAdmin(), f: Form = await c.form(), look = lookOf((n) => f.str(n), f.text("mailFooter"));
  saveSettings(look);
  logAction(me.id, "Style changed", tr("Email design"), "/admin/mail/design");
  if (f.str("act") !== "test" || !mailEnabled) return c.redirect("/admin/mail/design", "Saved.");
  const error = await tryMail(me);
  return c.redirect("/admin/mail/design", error ? `${tr("Saved.")} ${error}` : tr`Saved. Test email sent to ${me.email}.`);
});
