import { languages, tr } from "../i18n.ts";
import { get, post, forbidden, notFound, safePath, type Ctx } from "../http.ts";
import { checkSignup, checkText, REFUSED } from "../rules.ts";
import { MAX_SIGNATURE, signatureProblem, signaturesOn } from "../signature.ts";
import * as Check from "../signup-check.ts";
import * as Services from "../services.ts";
import { knownSpammer } from "../spamcheck.ts";
import { html, raw } from "../html.ts";
import { db, type Row } from "../db.ts";
import { accountHead, avatar, field, layout, problem, select } from "../views/layout.ts";
import {
  SESSION_DAYS, createUser, deviceName, endSession, rememberDevice, login, needsSetup, resetUser, setPassword, signups, startSession, checkAccount, checkPassword, forgetDevices, otherLogins, removeOtherLogins, confirmAdmin,
} from "../auth.ts";
import { emit } from "../hooks.ts";
import { MB } from "../files.ts";
import { readImage, type Image } from "../images.ts";
import { hasTheme, themes } from "../themes.ts";
import { deleteAccount } from "../deletions.ts";
import { exportUser, isLastAdmin } from "../privacy.ts";
import { config, mailEnabled } from "../config.ts";
import { sendConfirmation, sendPasswordChanged } from "../mails.ts";
import { NEW_FORUM, saveSettings, settings } from "../settings.ts";
import { agree, toAgree } from "../pages.ts";
import { ageBox, agreeBoxes, confirmAge, notAgreed, tooYoung } from "../views/agree.ts";
import { installSteps } from "../views/install-steps.ts";
import { keyCard, keyField, keyRules } from "../views/key-card.ts";
import * as C from "../community.ts";
import { seesProfile } from "../who.ts";
import { startChallenge } from "../twofactor.ts";
import { reauth, reauthFields } from "./reauth.ts";
import { passkeyButton, serviceButtons } from "./connect.ts";
import { offersNews, setNews } from "../mailings.ts";
import { newsBox } from "./mailings.ts";
import { Access } from "../access.ts";
import { note as noteFailure } from "../failed-logins.ts";
import * as G from "../guest-texts.ts";

/** What an animated avatar may have. */
const GIF_MB = 2, GIF_SIDE = 1024;

export function signIn(c: Ctx, userId: number) {
  const old = c.cookie("sid");
  if (old) endSession(old);
  const device = deviceName(String(c.req.headers["user-agent"] ?? ""));
  const token = startSession(userId, device);
  c.setCookie("sid", token, SESSION_DAYS * 86400);
  if (c.cookie("text")) { G.handOver(c.cookie("text"), userId); c.setCookie("text", "", 0); }
  c.setCookie("dev", rememberDevice(db.get("SELECT * FROM users WHERE id = ?", userId)!, c.cookie("dev"), device), 365 * 86400);
  return token;
}

const loginPage = (c: Ctx, next: string, name = "", error = "", objection = "") => layout(c, { title: tr("Log in"), narrow: true, tight: true, body: html`
  ${keyCard({ sign: "lock", action: "/login", title: html`<h1>Log in</h1>`, error, more: objection && html`<p><a href="/objection/${objection}">See the details or object to this decision</a></p>`, done: tr("Welcome back"), quick: true,
    fields: html`<input type="hidden" name="next" value="${next}">
      ${keyField({ label: tr("Name or email"), name: "name", value: name, attrs: 'required autocomplete="username"' })}
      ${keyField({ label: tr("Password"), name: "password", type: "password", attrs: 'required autocomplete="current-password"' })}`, button: html`Log in` })}${passkeyButton(next)}${serviceButtons(next)}
  ${mailEnabled ? html`<p><a href="/forgot">Forgot your password?</a></p>` : html`<p>Forgot your password? An administrator can give you a reset link.</p>`}
  ${settings().registration === "1" && html`<p>No account yet? <a href="/register">Sign up now</a></p>`}${settings().registration === "invite" && html`<p>No account yet? You need an invitation from a member.</p>`}` });

get("/login", (c) => {
  if (needsSetup()) return c.redirect("/setup");
  return c.user ? c.redirect("/") : c.html(loginPage(c, safePath(c.q("next"))));
});
post("/login", async (c) => {
  const f = await c.form();
  const next = safePath(f.str("next", 4000));
  const { user, error, objection, failed } = await login(f.str("name"), f.secret("password"), c.ip, c.cookie("dev"));
  if (failed) noteFailure(failed.id, "password", String(c.req.headers["user-agent"] ?? ""));
  if (!user) return c.html(loginPage(c, next, f.str("name"), error, objection), 422);
  if (user.totp_at) {
    c.setCookie("mfa", startChallenge(user.id), 600);
    return c.redirect(`/login/code?next=${encodeURIComponent(next)}`);
  }
  signIn(c, user.id);
  return c.redirect(next);
});
post("/logout", (c) => {
  if (c.cookie("sid")) endSession(c.cookie("sid"));
  c.setCookie("sid", "", 0);
  return c.redirect("/", "You are logged out.");
});

const accountFields = (v: { username?: string; email?: string }) => html`
  ${keyField({ label: tr("Name"), name: "username", value: v.username, hint: tr("3 to 24 characters. This is how others see you."), attrs: 'required autocomplete="username" maxlength="24"' })}
  ${keyField({ label: tr("Email"), name: "email", type: "email", value: v.email, hint: tr("Only administrators can see this."), attrs: 'required autocomplete="email"' })}
  ${keyField({ label: tr("Password"), name: "password", type: "password", attrs: 'required minlength="10" autocomplete="new-password"' })}`;

const registerPage = (c: Ctx, v = {}, error = "", i?: Row) => { c.policy = Check.allowed; return layout(c, { title: tr("Sign up"), narrow: true, tight: true, body: html`
  ${keyCard({ sign: "invite", action: "/register", title: html`<h1>Create account</h1>`, lead: i && html`<p><b>${i.username}</b> has invited you.</p>`, error, done: tr("Account created"), own: [settings().name],
    fields: html`${i && html`<input type="hidden" name="invite" value="${i.token}">`}${accountFields(v)}`, rules: keyRules(),
    rest: html`${Check.around(!!settings().signupQuestion && field({ label: settings().signupQuestion, name: "answer", hint: tr("This keeps out automated sign-ups."), attrs: 'required autocomplete="off"' }))}
      <div class="trap" aria-hidden="true"><label>Leave this field empty <input name="website" tabindex="-1" autocomplete="off"></label></div>
      ${ageBox()}${agreeBoxes()}
      ${newsBox(!!(v as Row).news)}`, button: html`Create account` })}
  <p>Already a member? <a href="/login">Log in</a></p>` }); };

const CLOSED = () => settings().registration === "invite" ? "You need an invitation from a member to sign up here." : "Registration is currently closed.";
get("/register", (c) => {
  if (needsSetup()) return c.redirect("/setup");
  if (c.user) return c.redirect("/");
  if (settings().registration !== "1") throw forbidden(CLOSED());
  return c.html(registerPage(c));
});
const NOT_OPEN = "This invitation has expired or was already used.";
get("/invite/:token", (c) => {
  if (c.user) return c.redirect("/", "You already have an account. The invitation is for somebody else.");
  const i = C.invite(c.params.token);
  if (!i || settings().registration === "0") throw notFound(NOT_OPEN);
  return c.html(registerPage(c, {}, "", i));
});
post("/register", async (c) => {
  if (needsSetup()) return c.redirect("/setup");
  const f = await c.form(), i = f.has("invite") ? C.invite(f.str("invite")) : undefined;
  if (f.has("invite") && !i) throw notFound(NOT_OPEN);
  if (settings().registration !== "1" && !(i && settings().registration === "invite")) throw forbidden(CLOSED());
  const v = { username: f.str("username", 60), email: f.str("email"), news: f.has("news") };
  if (f.str("website")) return c.html(registerPage(c, v, "That didn't work. Try again.", i), 422);
  if (!Check.checkNow() && !(await Check.passes(f.str("answer"), { calc: "", box: "" })).ok) return c.html(registerPage(c, v, "The answer to the question isn't right.", i), 422);
  const open = tooYoung(f) || notAgreed(f);
  if (open) return c.html(registerPage(c, v, open, i), 422);
  if (signups.blocked(c.net)) return c.html(registerPage(c, v, "There were many sign-ups from your connection just now. Try again in an hour.", i), 429);
  const refused = checkSignup(v.username, v.email, c.ip);
  if (refused) return c.html(registerPage(c, v, refused, i), 422);
  const invalid = checkAccount(v.username, v.email) || checkPassword(f.secret("password"), v);
  if (invalid) return c.html(registerPage(c, v, invalid, i), 422);
  // Last of all, because an answer from Google or Cloudflare only counts once
  const proof = await Check.passes(f.str("answer"), { calc: f.str("calc"), box: f.str("g-recaptcha-response", 5000) || f.str("cf-turnstile-response", 5000) });
  if (!proof.ok) return c.html(registerPage(c, v, f.str("answer") ? "The answer to the question isn't right." : "We couldn't tell that you're not a program. Try again, or answer the question.", i), 422);
  const suspect = await knownSpammer(c.ip, v.email);
  if (suspect && settings().spamDb === "refuse") { signups.hit(c.net); return c.html(registerPage(c, v, "Your address or connection is listed in a spam database. If you think this is a mistake, use the contact form.", i), 422); }
  if (i && !C.takeInvite(i.id)) throw notFound(NOT_OPEN);
  const { id, error } = await createUser(v.username, v.email, f.secret("password"));
  if (!id) { proof.undo?.(); if (i) C.giveBackInvite(i.id); return c.html(registerPage(c, v, error, i), 422); }
  if (i) {
    db.run("UPDATE users SET invited_by = ? WHERE id = ?", i.user_id, id);
    if (i.group_id) C.joinGroup(id, i.group_id);
    C.alert(i.user_id, () => tr`${v.username} accepted your invitation`, `/member/${id}`);
  }
  if (suspect || (proof.unsure && !i)) db.run("UPDATE users SET held = 1 WHERE id = ?", id);
  if (v.news && offersNews()) setNews(id, true);
  signups.hit(c.net);
  confirmAge(id);
  if (toAgree().length) agree(id);
  emit("user.registered", { userId: id });
  if (Services.active().some((x) => x === "ga" || x === "ads")) c.setCookie("joined", "1", 3600); // counted once, if they agreed
  sendConfirmation(db.get("SELECT * FROM users WHERE id = ?", id)!);
  const text = G.waitingAt(c.cookie("text"));
  signIn(c, id);
  if (text) return c.redirect(text, new Access(db.get("SELECT * FROM users WHERE id = ?", id)!).mustConfirm ? tr`Welcome, ${v.username}! Confirm your email address, then you can post your text. It is under “Drafts”.` : tr`Welcome, ${v.username}! Your text is ready to be posted.`);
  return c.redirect("/", tr`Welcome, ${v.username}!`);
});

const setupPage = (c: Ctx, v: { username?: string; email?: string } = {}, error = "") => layout(c, { title: tr("Setup"), narrow: true, tight: true, body: html`${config.byBrowser && installSteps(3)}
  ${keyCard({ sign: "gear", action: "/setup", title: html`<h1>Set up forum</h1>`, lead: html`<p>Create the first account. It will administer the forum.</p>`, error, done: tr("Your forum is ready"), own: [settings().name], fields: accountFields(v), rules: keyRules(), button: html`Set up forum` })}` });
get("/setup", (c) => { if (!needsSetup()) throw notFound(); return c.html(setupPage(c)); });
post("/setup", async (c) => {
  if (!needsSetup()) throw notFound();
  const f = await c.form();
  const v = { username: f.str("username", 60), email: f.str("email") };
  const { id, error } = await createUser(v.username, v.email, f.secret("password"), true);
  if (!id) return c.html(setupPage(c, v, error), 422);
  sendConfirmation(db.get("SELECT * FROM users WHERE id = ?", id)!);
  confirmAdmin(signIn(c, id));
  // Whoever set it up in the browser has chosen a language there
  saveSettings({ ...NEW_FORUM, ...(config.byBrowser ? { language: c.language } : {}) });
  return c.redirect("/admin/start", "Welcome! Your forum is running.");
});

const forgetOthers = (u: Row, chosen: boolean) => otherLogins(u.id) && html`<label class="check"><input type="checkbox" name="others"${chosen && raw(" checked")}> Also remove my passkeys and connected accounts. Do this if somebody else could have used your account</label>`;
const resetPage = (c: Ctx, u: Row, error = "") => layout(c, { title: tr("New password"), narrow: true, tight: true, body: html`
  ${keyCard({ sign: "key", title: html`<h1>New password for ${u.username}</h1>`, lead: html`<p>Choose one that you use nowhere else. All devices will be logged out.</p>`, error, done: tr("Password saved"), own: [settings().name, u.username],
    fields: html`<input class="sr" type="text" value="${u.username}" autocomplete="username" readonly tabindex="-1" aria-hidden="true">
      ${keyField({ label: tr("New password"), name: "password", type: "password", attrs: 'required minlength="10" autocomplete="new-password"' })}
      ${keyField({ label: tr("Repeat new password"), name: "again", type: "password", attrs: 'required autocomplete="new-password"' })}`, rules: keyRules(true), rest: forgetOthers(u, true), button: html`Save password` })}` });
const EXPIRED = "This link has expired or was already used.";
get("/reset/:token", (c) => {
  const u = resetUser(c.params.token);
  if (!u) throw notFound(EXPIRED);
  return c.html(resetPage(c, u));
});
post("/reset/:token", async (c) => {
  const u = resetUser(c.params.token);
  if (!u) throw notFound(EXPIRED);
  const f = await c.form(), pw = f.secret("password");
  const error = checkPassword(pw, u as any) || (f.has("again") && f.secret("again") !== pw ? "The two passwords are not the same." : "");
  if (error) return c.html(resetPage(c, u, error), 422);
  await setPassword(u.id, pw);
  forgetDevices(u.id);
  if (f.has("others")) removeOtherLogins(u.id);
  sendPasswordChanged(u);
  return c.redirect("/login", "Password saved. Log in with it.");
});

/* ---------- Settings ---------- */

const SEES: Record<string, string> = { all: "Everyone can see this.", members: "Members can see this.", staff: "Only you and the team can see this." };
function ownField(f: Row, value: string, open: boolean) {
  const name = `pf-${f.id}`, hint = [f.hint, open || f.audience === "staff" ? tr(SEES[f.audience] ?? "") : ""].filter(Boolean).join(" ");
  if (f.kind === "choice") return html`${select(f.title, name, [["", tr("No answer")], ...f.choices.split("\n").map((x: string): [string, string] => [x, x])], value)}`;
  if (f.kind === "long") return html`<div class="field"><label for="f-${name}">${f.title}</label><textarea id="f-${name}" name="${name}" rows="3" maxlength="1000" aria-describedby="h-f-${name}">${"\n"}${value}</textarea><small id="h-f-${name}">${hint}</small></div>`;
  return field({ label: f.title, name, value, hint, type: f.kind === "link" ? "url" : "text", attrs: `maxlength="${f.kind === "link" ? 300 : 100}"` });
}
const accountPage = (c: Ctx, error = "") => {
  const u = c.need(), lost = db.get("SELECT email FROM email_tokens WHERE user_id = ? AND refused = 1 AND email <> ? AND expires_at > ?", u.id, u.email, Date.now());
  return layout(c, { title: tr("Settings"), narrow: true, body: html`${accountHead(c)}${problem(error)}
  <section class="panel form"><h2>Avatar</h2>
    <div class="row">${avatar(u as any, "l")}<div data-avatar><label class="btn quiet" for="avatar">Choose image</label>
      <input class="sr" id="avatar" type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-gif="${GIF_MB}"><p class="hint" role="status">Will be cropped to 256 × 256 pixels. GIFs stay animated and may have up to ${GIF_MB} MB and ${GIF_SIDE} × ${GIF_SIDE} pixels.</p></div>
    ${u.avatar_at && html`<form method="post" action="/account/avatar/remove"><button class="btn quiet">Remove</button></form>`}</div>
    <h2 class="gap">Cover</h2>${u.cover_at && html`<img class="cover" src="/cover/${u.id}?v=${u.cover_at}" alt="Your cover" width="1200" height="300">`}<div class="row"><div><label class="btn quiet" for="cover">Choose image</label>
      <input class="sr" id="cover" type="file" accept="image/png,image/jpeg,image/webp"><p class="hint" role="status">A wide picture at the top of your profile, cropped to 1200 × 300 pixels.</p></div>${u.cover_at && html`<form method="post" action="/account/cover/remove"><button class="btn quiet">Remove cover</button></form>`}</div></section>
  <form method="post" action="/account" class="panel form"><h2>Profile</h2>
    ${field({ label: tr("Title"), name: "title", value: u.title, hint: tr("Shown under your name, for example “Woodworker”."), attrs: 'maxlength="40"' })}
    ${field({ label: tr("Location"), name: "location", value: u.location, attrs: 'maxlength="60"' })}
    <div class="field"><label for="f-bio">About me</label><textarea id="f-bio" name="bio" rows="4" maxlength="1000">${"\n"}${u.bio}</textarea></div>
    <p class="hint">Who sees this is up to you: <a href="/account/privacy">Your privacy</a>.</p>
    ${C.fields().map((f) => ownField(f, db.value("SELECT value FROM profile_values WHERE user_id = ? AND field_id = ?", u.id, f.id) ?? "", u.see_profile === "all"))}
    ${signaturesOn() && html`<div class="field"><label for="f-signature">Signature</label><textarea id="f-signature" name="signature" rows="3" maxlength="${MAX_SIGNATURE}" aria-describedby="h-signature">${"\n"}${u.signature}</textarea><small id="h-signature">Appears below your posts for everyone who reads them, once per page. Up to four lines with text and links, without pictures.</small></div>
    ${select(tr("Signatures of others"), "show_signatures", [["1", tr("Show")], ["0", tr("Hide")]], String(u.show_signatures))}`}
    ${select(tr("Text size"), "font_size", [["s", tr("Small")], ["m", tr("Normal")], ["l", tr("Large")], ["xl", tr("Very large")]], u.font_size)}
    ${select(tr("Appearance"), "theme", [["auto", tr("Same as device")], ["light", tr("Light")], ["dark", tr("Dark")]], u.theme)}
    ${settings().themeChoice === "1" && select(tr("Theme"), "skin", [["", tr("The forum's theme")], ...themes().map((x): [string, string] => [x.id, tr(x.theme.name)])], u.skin)}
    ${languages.size > 1 && select(tr("Language"), "language", [["", tr("The forum's language")], ...[...languages.values()].map((l): [string, string] => [l.code, l.name])], u.language)}
    <button class="btn">Save profile</button></form>
  <form method="post" action="/account/email" class="panel form"><h2>Email address</h2>
    <p>${u.email}${mailEnabled && html` <span class="tag${u.email_verified_at ? " good" : " bad"}">${u.email_verified_at ? tr("Confirmed") : tr("Not confirmed")}</span>`}</p>
    ${lost && html`<p class="note bad">Our email to <b>${lost.email}</b> could not be delivered, so your address stays the same. Check the new one for typing errors.</p>`}
    ${field({ label: tr("New address"), name: "email", type: "email", attrs: 'required autocomplete="email"' })}
    ${reauthFields(u, "email")}
    <button class="btn">Change address</button></form>
  <form method="post" action="/account/password" class="panel form"><h2>${u.no_password ? tr("Choose a password") : tr("Change password")}</h2>
    ${reauthFields(u, "pw")}
    ${field({ label: tr("New password"), name: "password", type: "password", hint: tr("At least 10 characters. Other devices will be logged out."), attrs: 'required minlength="10" autocomplete="new-password"' })}
    ${!u.no_password && forgetOthers(u, false)}<button class="btn">${u.no_password ? tr("Save password") : tr("Change password")}</button></form>
  <section class="panel form"><h2>Your data</h2><p>Download everything the forum has stored about you as a JSON file.</p>
    <a class="btn quiet" href="/account/data" download>Download data</a></section>
  <form method="post" action="/account/delete" class="panel form" data-confirm="Delete your account permanently?"><h2>Delete account</h2>
    <p>Your name, email, profile and avatar are removed immediately and permanently. Your posts and private messages stay without your name, unless you remove their text here. Titles stay, and so does text where others quoted or mentioned you.</p>
    <label class="check"><input type="checkbox" name="posts"> Also remove the text of my posts</label>
    <label class="check"><input type="checkbox" name="messages"> Also remove the text of private messages I sent</label>
    ${reauthFields(u, "delete", "confirm")}
    <button class="btn danger">Delete account</button></form>` });
};
get("/account", (c) => c.html(accountPage(c)));
post("/account", async (c) => {
  const u = c.need();
  const f = await c.form();
  const theme = ["auto", "light", "dark"].includes(f.str("theme")) ? f.str("theme") : "auto";
  const values = C.fields().filter((x) => f.has(`pf-${x.id}`)).map((x) => ({ x, v: x.kind === "long" ? f.text(`pf-${x.id}`).slice(0, 1000) : f.str(`pf-${x.id}`, x.kind === "link" ? 300 : 100) }));
  // Only what is stored gets checked. The form itself can be far longer
  const bio = f.text("bio").slice(0, 1000), signature = signaturesOn() && f.has("signature") ? f.text("signature").trim() : undefined;
  const wrong = values.map(({ x, v }) => C.checkValue(x, v)).find(Boolean);
  if (wrong) return c.html(accountPage(c, wrong), 422);
  const no = signature === undefined ? "" : signatureProblem(signature);
  if (no) return c.html(accountPage(c, no), 422);
  if (!c.access.team("fast") && checkText(`${f.str("title", 40)} ${f.str("location", 60)} ${bio} ${signature ?? ""} ${values.map((x) => x.v).join(" ")}`)) return c.html(accountPage(c, REFUSED), 422);
  if (signature !== undefined) {
    db.run("UPDATE users SET signature = ?, show_signatures = ? WHERE id = ?", signature, f.str("show_signatures") === "0" ? 0 : 1, u.id);
  }
  for (const { x, v } of values) C.setValue(u.id, x.id, v);
  if (["s", "m", "l", "xl"].includes(f.str("font_size"))) db.run("UPDATE users SET font_size = ? WHERE id = ?", f.str("font_size"), u.id);
  if (f.has("language") && (f.str("language") === "" || languages.has(f.str("language")))) db.run("UPDATE users SET language = ? WHERE id = ?", f.str("language"), u.id);
  if (settings().themeChoice === "1" && f.has("skin") && (f.str("skin") === "" || hasTheme(f.str("skin")))) db.run("UPDATE users SET skin = ? WHERE id = ?", f.str("skin"), u.id);
  db.run("UPDATE users SET title = ?, location = ?, bio = ?, theme = ? WHERE id = ?", f.str("title", 40), f.str("location", 60), bio, theme, u.id);
  return c.redirect("/account", "Profile saved.");
});
post("/account/password", async (c) => {
  const u = c.need();
  const f = await c.form();
  const error = checkPassword(f.secret("password"), u as any) || await reauth(u, f);
  if (error) return c.html(accountPage(c, error), 422);
  await setPassword(u.id, f.secret("password"));
  if (f.has("others")) { removeOtherLogins(u.id); forgetDevices(u.id); }
  sendPasswordChanged(u);
  signIn(c, u.id);
  return c.redirect("/account", "Password changed.");
});

get("/account/data", (c) => {
  const res = c.json(exportUser(c.need()));
  res.headers["Content-Disposition"] = 'attachment; filename="my-forum-data.json"';
  return res;
});
post("/account/delete", async (c) => {
  const u = c.need();
  const f = await c.form();
  if (isLastAdmin(u)) return c.html(accountPage(c, "You are the only administrator. Appoint someone else first."), 422);
  const error = await reauth(u, f, "confirm");
  if (error) return c.html(accountPage(c, `${tr(error)} ${tr("Your account was not deleted.")}`), 422);
  await deleteAccount(u, { posts: f.has("posts"), messages: f.has("messages") });
  c.setCookie("sid", "", 0);
  return c.redirect("/", "Your account has been deleted.");
});

/** Goes by the content, not by what the browser claims, and leaves out where and when a photo was taken. */
function picture(b: Buffer): Image | undefined {
  try { return readImage(b) ?? undefined; } catch { return undefined; }
}
const NO_PICTURE = () => tr("Please choose a PNG, JPEG or WebP image.");
post("/account/avatar", async (c) => {
  const u = c.need();
  const x = picture(await c.raw(GIF_MB * MB));
  if (!x) return c.json({ error: tr("Please choose a PNG, JPEG, WebP or GIF image.") }, 422);
  // GIFs arrive as they are, because cropping in the browser would stop them. A small file can still unpack to a huge picture.
  if (x.mime === "image/gif" && Math.max(x.width, x.height) > GIF_SIDE) return c.json({ error: tr`This GIF is too large. It may have up to ${GIF_SIDE} × ${GIF_SIDE} pixels.` }, 422);
  db.tx(() => {
    db.run("INSERT INTO avatars VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET mime = excluded.mime, data = excluded.data", u.id, x.mime, x.data);
    db.run("UPDATE users SET avatar_at = ? WHERE id = ?", Date.now(), u.id);
  });
  return c.json({ ok: true });
});
post("/account/avatar/remove", (c) => {
  const u = c.need();
  db.run("DELETE FROM avatars WHERE user_id = ?", u.id);
  db.run("UPDATE users SET avatar_at = NULL WHERE id = ?", u.id);
  return c.redirect("/account", "Avatar removed.");
});
post("/account/cover", async (c) => {
  const u = c.need(), x = picture(await c.raw(1_500_000));
  if (!x || x.mime === "image/gif") return c.json({ error: NO_PICTURE() }, 422);
  db.tx(() => {
    db.run("INSERT INTO covers VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET mime = excluded.mime, data = excluded.data", u.id, x.mime, x.data);
    db.run("UPDATE users SET cover_at = ? WHERE id = ?", Date.now(), u.id);
  });
  return c.json({ ok: true });
});
post("/account/cover/remove", (c) => {
  const u = c.need();
  db.run("DELETE FROM covers WHERE user_id = ?", u.id);
  db.run("UPDATE users SET cover_at = NULL WHERE id = ?", u.id);
  return c.redirect("/account", "Cover removed.");
});
get("/cover/:id", (c) => {
  const a = db.get("SELECT mime, data, u.id, u.see_profile FROM covers x JOIN users u ON u.id = x.user_id WHERE x.user_id = ?", c.id);
  if (!a || !seesProfile(c.access, a)) throw notFound();
  return { status: 200, headers: { "Content-Type": a.mime, "Cache-Control": a.see_profile === "all" ? "public, max-age=31536000, immutable" : "private, no-store" }, body: a.data };
});
get("/avatar/:id", (c) => {
  const a = db.get("SELECT mime, data FROM avatars WHERE user_id = ?", c.id);
  if (!a) throw notFound();
  return { status: 200, headers: { "Content-Type": a.mime, "Cache-Control": "public, max-age=31536000, immutable" }, body: a.data };
});
