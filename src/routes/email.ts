/** Everything around email addresses and links that arrive by email. */
import { tr } from "../i18n.ts";
import { get, post, notFound, HttpError, type Ctx } from "../http.ts";
import { html } from "../html.ts";
import { mailEnabled } from "../config.ts";
import { db } from "../db.ts";
import { byLogin, checkEmail } from "../auth.ts";
import { checkMail } from "../rules.ts";
import { reauth } from "./reauth.ts";
import { HOUR, Limiter, url } from "../util.ts";
import { byMailToken, confirmation, confirmEmail, sendConfirmation, sendReset, unsubscribe } from "../mails.ts";
import { FRESH } from "../mail.ts";
import { layout } from "../views/layout.ts";
import { keyCard, keyField } from "../views/key-card.ts";
import { tryMail } from "./mail.ts";

const perAccount = new Limiter(3, HOUR);
const perIp = new Limiter(10, HOUR);

/* ---------- Forgotten password ---------- */

const forgotPage = (c: Ctx, error = "") => layout(c, { title: tr("Reset password"), narrow: true, tight: true, body: html`
  ${keyCard({ sign: "mail", title: html`<h1>Reset password</h1>`, lead: html`<p>Enter your name or email address and we'll email you a link to choose a new password.</p>`, error, done: tr("Check your inbox"),
    fields: html`${keyField({ label: tr("Name or email"), name: "name", attrs: 'required autocomplete="username"' })}`, button: html`Send link` })}
  <p><a href="/login">Back to login</a></p>` });
get("/forgot", (c) => { if (!mailEnabled) throw notFound(); return c.html(forgotPage(c)); });
post("/forgot", async (c) => {
  if (!mailEnabled) throw notFound();
  const name = (await c.form()).str("name");
  if (perIp.blocked(c.net)) return c.html(forgotPage(c, "Too many requests from your connection. Try again in an hour."), 429);
  perIp.hit(c.net);
  const u = byLogin(name);
  if (u && !u.deleted_at && !perAccount.blocked(`reset:${u.id}`)) {
    perAccount.hit(`reset:${u.id}`);
    sendReset(u);
  }
  // The same answer either way, so nobody can find out who has an account.
  return c.redirect("/login", "If there is an account with these details, a link is on its way. Check your spam folder too.");
});

/* ---------- Confirming and changing the address ---------- */

const EXPIRED = "This link has expired or was already used.";
// The link opens a page with a button: mail scanners follow links, but don't submit forms.
get("/confirm/:token", (c) => {
  const u = confirmation(c.params.token);
  if (!u) throw notFound(EXPIRED);
  return c.html(layout(c, { title: tr("Confirm email"), narrow: true, body: html`<h1>Confirm email</h1>
    <form method="post" class="panel form"><p>Use <b>${u.new_email}</b> for the account <b>${u.username}</b>?</p><button class="btn">Confirm address</button></form>` }));
});
post("/confirm/:token", (c) => {
  const u = confirmation(c.params.token);
  if (!u) throw notFound(EXPIRED);
  const error = confirmEmail(u);
  if (error) throw new HttpError(409, error);
  // Whoever wrote a reply before signing up wants to go on there
  const draft = c.user?.id === u.id && !u.email_verified_at ? db.get("SELECT t.id, t.title FROM drafts d JOIN topics t ON d.key = 'topic-' || t.id WHERE d.user_id = ? ORDER BY d.updated_at DESC LIMIT 1", u.id) : undefined;
  return c.redirect(draft ? `${url("topic", draft.id, draft.title)}?draft=1#reply` : c.user ? "/" : "/login", "Thanks, your email address is confirmed.");
});
post("/account/confirm", (c) => {
  const u = c.need();
  if (!mailEnabled || (u.email_verified_at && !u.mail_refused)) return c.redirect("/account");
  if (perAccount.blocked(`confirm:${u.id}`)) throw new HttpError(429, "We've already sent you several emails. Try again in an hour.");
  perAccount.hit(`confirm:${u.id}`);
  sendConfirmation(u);
  return c.redirect("/account", tr`We've sent a link to ${u.email}. Check your spam folder too.`);
});
post("/account/email", async (c) => {
  const u = c.need();
  const f = await c.form();
  const email = f.str("email").toLowerCase();
  if (email === u.email) return c.redirect("/account", "That is already your address.");
  const error = checkEmail(email) || checkMail(email) || await reauth(u, f);
  if (error) throw new HttpError(422, error);
  if (!mailEnabled) {
    db.run(`UPDATE users SET email = ?, email_verified_at = NULL, ${FRESH} WHERE id = ?`, email, u.id);
    return c.redirect("/account", "Email address changed.");
  }
  if (perAccount.blocked(`confirm:${u.id}`)) throw new HttpError(429, "We've already sent you several emails. Try again in an hour.");
  perAccount.hit(`confirm:${u.id}`);
  sendConfirmation(u, email);
  return c.redirect("/account", tr`We've sent a link to ${email}. The change takes effect once you confirm it.`);
});

/* ---------- Unsubscribing without logging in ---------- */

get("/unsubscribe/:token", (c) => {
  const u = byMailToken(c.params.token);
  if (!u) throw notFound(EXPIRED);
  return c.html(layout(c, { title: tr("Turn off emails"), narrow: true, body: html`<h1>Turn off emails</h1>
    <form method="post" class="panel form"><p>Stop sending notification emails to <b>${u.username}</b>? Emails about your password and address will still arrive.</p><button class="btn">Turn off emails</button></form>` }));
});
// Mail programs call this directly (RFC 8058), so it is exempt from the same-origin check. The token is the proof.
post("/unsubscribe/:token", (c) => {
  const u = byMailToken(c.params.token);
  if (!u) throw notFound(EXPIRED);
  unsubscribe(u.id);
  return c.redirect("/", "You won't get any more notification emails.");
}, { crossSite: true });

/* ---------- Admin ---------- */

post("/admin/test-mail", async (c) => {
  const u = c.needAdmin();
  if (!mailEnabled) throw notFound();
  const error = await tryMail(u);
  if (error) throw new HttpError(502, error);
  return c.redirect("/admin/settings/mail", tr`Test email sent to ${u.email}.`);
});
