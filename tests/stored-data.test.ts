/** What stays for how long, and what really goes when an account is deleted. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Browser, listen } from "./browser.ts";

process.env.MAIL_DIR = "unused"; // emails stay in the queue
const { server } = await import("../src/app.ts");
const { config } = await import("../src/config.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const D = await import("../src/deletions.ts");
const M = await import("../src/mail.ts");
const P = await import("../src/privacy.ts");
const R = await import("../src/reports.ts");
const U = await import("../src/unused.ts");
const { starter } = await import("../src/starters.ts");
const { cleanUp: cleanTeam } = await import("../src/team.ts");
const { saveSettings, settings } = await import("../src/settings.ts");
const { signups } = await import("../src/auth.ts");

const PW = "a-long-test-password", DAY = 86400_000, admin = new Browser(), b: Record<string, Browser> = {};
const user = (n: string) => db.get("SELECT * FROM users WHERE username = ?", n)!, uid = (n: string) => Number(user(n).id);
const byId = (id: number) => db.get("SELECT * FROM users WHERE id = ?", id)!, gone = (id: number) => !!byId(id).deleted_at;
const html = (id: number) => db.value("SELECT html FROM messages WHERE id = ?", id) as string;
async function join_(n: string, more = {}) { b[n] = new Browser(); const r = await b[n].post("/register", { username: n, email: `${n}@x.example`, password: PW, ...more }); signups.clear("127.0.0.1"); return r; }
let forum = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  await admin.post("/admin/forums/new", { type: "forum", title: "Open", ...Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply", "3-view"].map((r) => [`r-${r}`, "on"])) });
  forum = db.value("SELECT MAX(id) FROM nodes");
  for (const n of ["Anna", "Annabel", "Ben", "Carl"]) await join_(n);
  db.run("UPDATE users SET email_verified_at = 1");
});
after(() => { server.close(); server.closeAllConnections(); });

test("New forums start careful, older ones keep what they had", () => {
  assert.deepEqual([settings().outsidePictures, settings().logDays, settings().unusedDays, settings().unconfirmedDays, settings().minAge], ["1", "730", "0", "0", "0"]);
  db.run("DELETE FROM settings WHERE key IN ('outsidePictures', 'logDays')");
  assert.deepEqual([settings().outsidePictures, settings().logDays], ["0", "0"]);
});

test("The export has pictures, earlier versions and received messages", async () => {
  const t = F.createTopic(forum, uid("Ben"), "First", "Old text"), p = db.get("SELECT * FROM posts WHERE topic_id = ?", t)!;
  F.editPost(p, db.get("SELECT * FROM topics WHERE id = ?", t)!, uid("Ben"), "New text");
  const c = F.startConversation(uid("Anna"), [uid("Ben")], "Hello", "For Ben only");
  db.run("INSERT INTO avatars VALUES (?, 'image/png', ?)", uid("Ben"), Buffer.from("abc"));
  const x = JSON.parse((await b.Ben.get("/account/data")).text);
  assert.equal(x.pictures.avatar, "data:image/png;base64,YWJj"); assert.equal(x.pictures.cover, null);
  assert.deepEqual(x.earlier_versions_of_posts.map((v: any) => v.body), ["Old text"]);
  assert.deepEqual(x.received_messages.map((m: any) => [m.subject, m.sender, /For Ben only/.test(m.html)]), [["Hello", "Anna", true]]);
  F.leaveConversation(c, uid("Ben"));
  assert.deepEqual(P.exportUser(user("Ben")).received_messages, []); assert.deepEqual(P.exportUser(user("Carl")).received_messages, []);
});

test("The export names no topics of others in forums that are hidden now", async () => {
  const t = F.createTopic(forum, uid("Anna"), "Moved away", "Text"), own = F.createTopic(forum, uid("Ben"), "By myself", "Text"); F.createReply(db.get("SELECT * FROM topics WHERE id = ?", t)!, uid("Ben"), "My answer", true);
  const out = () => { const x = P.exportUser(user("Ben")) as any; return [x.posts.find((p: any) => p.body === "My answer")!.topic, x.followed_topics.find((f: any) => f.id === t)?.title, x.posts.some((p: any) => p.topic === "By myself")]; };
  assert.deepEqual(out(), ["Moved away", "Moved away", true]);
  const hidden = db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Hidden')").id; db.run("INSERT INTO permissions (node_id, group_id, view) VALUES (?, 2, 0)", hidden);
  db.run("UPDATE topics SET forum_id = ? WHERE id IN (?, ?)", hidden, t, own);
  assert.deepEqual(out(), ["", "", true]);
});

test("A deleted account leaves no name in the log", async () => {
  const id = uid("Anna"), boss = uid("Boss"), log = (action: string, target: string, link = "/topic/1") => F.logAction(boss, action, target, link);
  log("Replies stopped", "Anna in “First”: too loud"); log("Exceptions of a member changed", "Annabel, everywhere: x"); log("Topic deleted", "Anna Karenina"); log("Ban lifted", "Anna", `/member/${id}-anna`);
  assert.equal((await admin.post(`/admin/members/${id}/delete`, {})).status, 303);
  const all = db.all("SELECT action, target, link FROM mod_log ORDER BY id").slice(-5).map((l) => `${l.action}: ${l.target}`);
  assert.deepEqual(all, [`Replies stopped: Deleted member ${id} in “First”: too loud`, "Exceptions of a member changed: Annabel, everywhere: x", "Topic deleted: Anna Karenina", `Ban lifted: Deleted member ${id}`, `Account deleted: Deleted member ${id}`]);
});

test("A name without Latin letters disappears from the log as well", async () => {
  await join_("Иван", { email: "ivan@x.example" }); const id = uid("Иван");
  F.logAction(uid("Boss"), "Member banned: permanently", "Иван: Spam", `/member/${id}`); F.logAction(uid("Boss"), "Ban lifted", "Somebody", `/member/${id}0`);
  await P.deleteUser(user("Иван"), false);
  assert.deepEqual(db.all("SELECT target FROM mod_log ORDER BY id DESC LIMIT 2").map((l) => l.target), ["Somebody", `Deleted member ${id}`]);
});

test("Private messages: the text goes on request, and nobody is left waiting for an answer", async () => {
  await join_("Mia"); await join_("Tom");
  const mia = uid("Mia"), tom = uid("Tom"), ben = uid("Ben");
  const kept = F.startConversation(tom, [ben], "Kept", "Stays"), c = F.startConversation(mia, [ben], "Secret", "My secret"), alone = F.startConversation(mia, [tom], "Two go", "x");
  const mine = db.value("SELECT id FROM messages WHERE conversation_id = ?", c), answer = F.addMessage(c, ben, "Ben's answer"), reported = F.addMessage(c, mia, "An insult");
  R.report("message", reported, ben, mia, "Look at this");
  assert.match((await b.Mia.get("/account")).text, /name="messages"/);
  assert.equal((await b.Mia.post("/account/delete", { messages: "on", current: PW, confirm: PW })).status, 303);
  assert.ok(gone(mia));
  assert.match(html(mine), /Removed at the request/); assert.match(html(answer), /Ben/);
  assert.match(html(reported), /An insult/, "the team still has to look at it");
  P.eraseMessages(); assert.match(html(reported), /An insult/);
  R.close(db.get("SELECT * FROM other_reports WHERE ref = ?", reported)!, uid("Boss"), false, "x"); P.eraseMessages();
  assert.match(html(reported), /Removed at the request/);
  const page = (await b.Ben.get(`/messages/${c}`)).text; assert.match(page, /Everyone else has left/); assert.doesNotMatch(page, /Mia/);
  // Without the tick the text stays, and the last one to go takes the conversation along
  await D.deleteAccount(user("Tom"));
  assert.match(html(db.value("SELECT id FROM messages WHERE conversation_id = ?", kept)), /Stays/);
  assert.equal(db.get("SELECT 1 FROM conversations WHERE id = ?", alone), undefined);
  F.leaveConversation(kept, ben); assert.equal(db.get("SELECT 1 FROM conversations WHERE id = ?", kept), undefined);
});

test("A restored backup doesn't bring deleted accounts back", async () => {
  await join_("Nora"); await join_("Otto");
  const nora = user("Nora"), otto = user("Otto"), file = join(config.backupDir, "deleted-accounts.jsonl");
  F.createTopic(forum, nora.id, "By Nora", "Her words");
  await D.deleteAccount(nora, { posts: true });
  assert.ok(existsSync(file)); assert.doesNotMatch(readFileSync(file, "utf8"), /Nora/);
  assert.equal(await D.repeatDeletions(), 0, "nothing to do as long as nobody is back");
  // As a restore would do it
  db.run("UPDATE users SET username = 'Nora', username_key = 'nora', email = 'nora@x.example', deleted_at = NULL WHERE id = ?", nora.id);
  db.run("UPDATE posts SET body = 'Her words' WHERE user_id = ?", nora.id);
  // The number was given to somebody else after a restore
  writeFileSync(file, readFileSync(file, "utf8") + JSON.stringify({ id: otto.id, joined: otto.created_at - 5, at: Date.now(), posts: true, messages: true }) + "\nbroken\n");
  assert.equal(await D.repeatDeletions(), 1);
  assert.ok(gone(nora.id)); assert.equal(gone(otto.id), false);
  assert.match(db.value("SELECT body FROM posts WHERE user_id = ?", nora.id), /Removed/);
});

test("Accounts nobody uses get a reminder first, and one visit is enough", async () => {
  for (const n of ["Old1", "Old2", "Old3", "Robot", "Banned"]) await join_(n);
  db.run("UPDATE users SET email_verified_at = 1");
  const now = Date.now(), old = ["Old1", "Old2", "Old3", "Robot", "Banned", "Boss"], ids = Object.fromEntries(old.map((n) => [n, uid(n)]));
  for (const n of old) db.run("UPDATE users SET last_seen_at = ?, created_at = ? WHERE id = ?", now - 400 * DAY, now - 500 * DAY, ids[n]);
  db.run("UPDATE users SET banned_at = 1 WHERE id = ?", ids.Banned);
  db.run("INSERT INTO api_keys (user_id, name, key_hash, scopes, created_at) VALUES (?, 'x', 'x', 'read', 1)", ids.Robot);
  const mails = () => db.all("SELECT recipient FROM mail_queue WHERE subject LIKE 'Do you still need%' ORDER BY recipient").map((m) => m.recipient), at = (d: number) => U.cleanUp(now + d * DAY);
  await at(0); assert.deepEqual(mails(), [], "off at first");
  assert.equal((await admin.post("/admin", { name: "Denofy", unusedDays: "365", unconfirmedDays: "0", logDays: "365" })).status, 303);
  db.run("UPDATE users SET last_seen_at = ? WHERE id = ?", now - 400 * DAY, ids.Boss);
  assert.equal(settings().unusedDays, "365");
  await at(0); await at(1); assert.deepEqual(mails(), ["old1@x.example", "old2@x.example", "old3@x.example"]);
  db.run("UPDATE users SET last_seen_at = ? WHERE id = ?", now + 5 * DAY, ids.Old2);
  await at(29); assert.equal(gone(ids.Old1), false);
  await at(31); assert.ok(gone(ids.Old1)); assert.ok(gone(ids.Old3));
  for (const n of ["Old2", "Robot", "Banned", "Boss"]) assert.equal(gone(ids[n]), false, n);
  // Long after, there is a new reminder and not the end
  await at(500); assert.equal(gone(ids.Old2), false); assert.ok(mails().includes("old2@x.example")); assert.equal(Number(byId(ids.Old2).unused_mail_at), now + 500 * DAY);
  saveSettings({ unusedDays: "0" }); await at(501); assert.equal(byId(ids.Old2).unused_mail_at, null);
});

test("If the reminder can't be sent, the account stays", async () => {
  await join_("Lost"); const id = uid("Lost"), now = Date.now(), mailDir = config.mailDir;
  db.run("UPDATE users SET email_verified_at = 1, last_seen_at = ?, created_at = ? WHERE id = ?", now - 400 * DAY, now - 500 * DAY, id);
  saveSettings({ unusedDays: "365" }); await U.cleanUp(now); assert.equal(Number(byId(id).unused_mail_at), now);
  db.run("DELETE FROM mail_queue WHERE user_id IS NULL OR user_id <> ?", id);
  config.mailDir = join(import.meta.dirname, "stored-data.test.ts"); // a file, so nothing can be written there
  for (let d = 1; d < 15 && db.get("SELECT 1 FROM mail_queue"); d++) await M.flush(() => now + d * DAY);
  config.mailDir = mailDir;
  assert.equal(db.get("SELECT 1 FROM mail_queue"), undefined); assert.equal(byId(id).unused_mail_at, null);
  await U.cleanUp(now + 31 * DAY); assert.equal(gone(id), false); assert.equal(Number(byId(id).unused_mail_at), now + 31 * DAY);
  saveSettings({ unusedDays: "0" });
});

test("Accounts that were never confirmed", async () => {
  for (const n of ["Never", "Wrote", "Fresh"]) await join_(n);
  const now = Date.now();
  for (const n of ["Never", "Wrote"]) db.run("UPDATE users SET created_at = ?, last_seen_at = ? WHERE username = ?", now - 40 * DAY, now - 40 * DAY, n);
  F.createTopic(forum, uid("Wrote"), "Something", "x");
  const id = uid("Never");
  await U.cleanUp(now); assert.equal(gone(id), false);
  saveSettings({ unconfirmedDays: "30" }); await U.cleanUp(now);
  assert.ok(gone(id)); assert.equal(gone(uid("Wrote")), false); assert.equal(gone(uid("Fresh")), false);
  saveSettings({ unconfirmedDays: "0" });
});

test("The log and closed reports are not kept forever", () => {
  const now = Date.now(), post = db.value("SELECT MIN(id) FROM posts"), boss = uid("Boss");
  db.run("DELETE FROM mod_log"); for (const d of [10, 400]) db.run("INSERT INTO mod_log (user_id, action, target, created_at) VALUES (?, 'x', ?, ?)", boss, String(d), now - d * DAY);
  saveSettings({ logDays: "0" }); cleanTeam(now); assert.equal(db.value("SELECT COUNT(*) FROM mod_log"), 2);
  saveSettings({ logDays: "365" }); cleanTeam(now); assert.deepEqual(db.all("SELECT target FROM mod_log").map((l) => l.target), ["10"]);
  for (const [n, at] of [["Ben", now - 400 * DAY], ["Carl", null], ["Boss", now]] as const) db.run("INSERT INTO reports (post_id, user_id, reason, created_at, handled_at) VALUES (?, ?, 'x', 1, ?)", post, uid(n), at);
  R.cleanUp(now); assert.deepEqual(db.all("SELECT user_id FROM reports ORDER BY user_id").map((r) => Number(r.user_id)).sort((x, y) => x - y), [uid("Boss"), uid("Carl")].sort((x, y) => x - y));
});

test("A minimum age is confirmed at sign-up, and only the yes is kept", async () => {
  assert.doesNotMatch((await new Browser().get("/register")).text, /name="age"/);
  await admin.post("/admin", { name: "Denofy", minAge: "16" });
  assert.match((await new Browser().get("/register")).text, /I am at least 16 years old/);
  const no = await join_("Kid"); assert.equal(no.status, 422); assert.match(no.text, /at least 16 years old to sign up/); assert.equal((await join_("Kid", { age: "13" })).status, 422);
  assert.equal((await join_("Grown", { age: "16" })).status, 303);
  assert.equal(user("Grown").age_confirmed, 16); assert.equal(P.exportUser(user("Grown")).account.confirmed_to_be_at_least, 16);
});

test("The starting texts follow the language and the settings", async () => {
  saveSettings({ minAge: "0", spamDb: "0", outsidePictures: "0", unusedDays: "0", logDays: "0", calendar: "0", language: "en" });
  for (const lang of ["en", "de"]) for (const slug of ["terms", "rules", "privacy", "imprint"]) assert.doesNotMatch(starter(slug, lang), /\{\{|\}\}|undefined/, `${lang} ${slug}`);
  const plain = starter("privacy", "en"); assert.match(plain, /that website sees your IP address/); assert.doesNotMatch(plain, /stopforumspam|Exception|Calendar|days before/);
  saveSettings({ minAge: "16", spamDb: "hold", outsidePictures: "1", unusedDays: "730", logDays: "365", calendar: "members" });
  db.run("INSERT INTO rules (kind, pattern, action, created_at) VALUES ('ip', '203.0.113.7/32', 'block', 1)");
  const full = starter("privacy", "de");
  for (const x of [/stopforumspam/, /Ausnahme: Wir sperren/, /Kalender/, /die 730 Tage lang niemand/, /nach 365 Tagen/, /kein Geburtsdatum/, /lädt unser Server/]) assert.match(full, x);
  assert.doesNotMatch(full, /sieht deine IP-Adresse|\{\{|\}\}/); assert.match(starter("terms", "de"), /mindestens 16 Jahre/); assert.equal(starter("privacy", "fr"), starter("privacy", "en"));
  saveSettings({ language: "de" }); assert.match((await admin.get("/admin/pages/privacy")).text, /Wer verantwortlich ist/);
});
