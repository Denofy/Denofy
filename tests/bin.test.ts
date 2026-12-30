import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const B = await import("../src/bin.ts");
const Rep = await import("../src/reports.ts");
const { Access } = await import("../src/access.ts");
const { signups } = await import("../src/auth.ts");
const { exportUser } = await import("../src/privacy.ts");
const { saveSettings } = await import("../src/settings.ts");

const PW = "a-long-test-password", DAY = 86400_000, names = ["Mod", "Anna", "Ben", "Cara"] as const;
const admin = new Browser(), b = Object.fromEntries(names.map((n) => [n, new Browser()])) as Record<(typeof names)[number], Browser>;
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
const user = (n: string) => db.get("SELECT * FROM users WHERE username = ?", n)!;
const topic = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!;
const post = (id: number) => db.get("SELECT * FROM posts WHERE id = ?", id)!;
const reply = (t: number, n: string, body: string) => F.createReply(topic(t), uid(n), body);
const sound = () => assert.equal(db.value("SELECT COUNT(*) FROM post_search WHERE post_id NOT IN (SELECT id FROM posts)"), 0);
let open = 0, secret = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const n of names) { await b[n].post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  await admin.post(`/admin/members/${uid("Mod")}/group`, { group: "3" });
  const all = Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply", "3-view", "3-topic", "3-reply", "3-moderate"].map((r) => [`r-${r}`, "on"]));
  await admin.post("/admin/forums/new", { type: "forum", title: "Open", ...all });
  await admin.post("/admin/forums/new", { type: "forum", title: "Secret" });
  [open, secret] = db.all("SELECT id FROM nodes ORDER BY id").map((n) => n.id);
});
after(() => { server.close(); server.closeAllConnections(); });

test("The bin shows moderators what was removed where they moderate, and nobody else anything", async () => {
  const t = F.createTopic(open, uid("Anna"), "Loud advertising", "Buy now"), s = F.createTopic(secret, 1, "Secret plans", "Hidden"), keep = F.createTopic(open, uid("Anna"), "A fine topic", "Text"), p = reply(keep, "Ben", "A rude reply"), waits = F.createTopic(open, uid("Ben"), "Waits for approval", "Text", { pending: true });
  await b.Mod.post(`/topic/${t}/moderate`, { action: "delete", reason: "Just advertising" });
  await b.Mod.post(`/post/${p}/delete`, { reason: "Rude" });
  await admin.post(`/topic/${s}/moderate`, { action: "delete", reason: "Old" });
  for (const x of [b.Anna, new Browser()]) assert.notEqual((await x.get("/mod/bin")).status, 200);
  const page = (await b.Mod.get("/mod/bin")).text;
  for (const x of [/Loud advertising/, /Just advertising/, /Removed by <a[^>]*>Mod/]) assert.match(page, x);
  for (const x of [/Secret plans/, /Waits for approval/, /A fine topic/, /Delete for good/]) assert.doesNotMatch(page, x);
  assert.match((await b.Mod.get("/mod/bin?show=post")).text, /A rude reply[\s\S]*Rude/);
  assert.match((await admin.get("/mod/bin")).text, /Secret plans[\s\S]*Delete for good/);
  // Bringing something back works only where somebody moderates
  assert.equal((await b.Mod.post("/mod/bin", { kind: "topic", id: String(s), action: "restore" })).status, 422);
  assert.equal((await b.Mod.post("/mod/bin", { kind: "topic", id: String(waits), action: "restore" })).status, 422);
  assert.equal((await b.Anna.post("/mod/bin", { kind: "topic", id: String(t), action: "restore" })).status, 403);
  assert.equal((await b.Mod.post("/mod/bin", { kind: "post", id: String(p), action: "restore" })).status, 303);
  assert.equal(post(p).deleted_at, null);
  assert.ok(db.value("SELECT withdrawn_at FROM decisions WHERE post_id = ? AND kind = 'post'", p));
});

test("After a mistake, everything of one member comes back at once, and the log says what was removed", async () => {
  db.run("INSERT INTO users (username, username_key, email, pass_hash, group_id, created_at, last_seen_at) VALUES ('Dora', 'dora', 'dora@mail.example', 'x', 2, 1, 1)");
  const mine = [1, 2].map((n) => F.createTopic(open, uid("Dora"), `By Dora ${n}`, "Text")), other = F.createTopic(open, uid("Anna"), "By Anna, removed", "Text"), answer = reply(other, "Dora", "An answer by Dora");
  const M = await import("../src/moderation.ts"), user = () => db.get("SELECT * FROM users WHERE id = ?", uid("Dora"))!;
  M.removeSpammer(user(), uid("Boss")); M.removeTopic(topic(other), uid("Boss"), "Reason"); M.unban(user(), uid("Boss"));
  F.setTopicDeleted(topic(other), false); F.setTopicDeleted(topic(F.createTopic(open, uid("Anna"), "Stays removed", "Text")), true, 1);
  assert.match((await admin.get(`/member/${uid("Dora")}`)).text, /href="\/mod\/bin\?member=\d+">In the bin: 2 topics, 1 post</);
  assert.doesNotMatch((await b.Anna.get(`/member/${uid("Dora")}`)).text, /In the bin/);
  const at = `/mod/bin?member=${uid("Dora")}`, page = (await b.Mod.get(at)).text;
  assert.match(page, /By Dora 1/); assert.match(page, /Only what Dora wrote/); assert.doesNotMatch(page, /Stays removed/); assert.match((await b.Mod.get("/mod/bin")).text, /Stays removed/);
  assert.match(page, /data-choose/);
  for (const t of mine) assert.equal((await b.Mod.post("/mod/bin", { kind: "topic", member: String(uid("Dora")), id: String(t), action: "restore" })).location, at);
  assert.ok(mine.every((t) => topic(t).deleted_at === null)); assert.ok(post(answer).deleted_at, "posts are on the other tab");
  // Actions are chosen by their kind, whatever the language
  const log = async (q: string) => (await admin.get(`/admin/log?${q}`)).text.split("<tbody>")[1] ?? "";
  assert.match(await log("kind=Removed+as+spam"), /Dora: 2 topics, 1 post/); assert.doesNotMatch(await log("kind=Removed+as+spam"), /Ban lifted/);
  assert.match(await log("kind=Member+banned"), /Member banned: /); assert.equal(await log("day=2020-01-01"), ""); assert.match(await log("day=2999-01-01"), /Ban lifted/); assert.match(await log("day=nonsense&kind=nonsense"), /Ban lifted/);
});

test("Only administrators delete for good, after being asked, and then nothing is left", async () => {
  const t = F.createTopic(open, uid("Anna"), "Zebracrossing", "The zebraword stands here", { poll: { question: "Yes?", options: ["a", "b"], multi: false, days: 0 } }), p = reply(t, "Ben", "Answer @Anna"), old = F.createTopic(open, uid("Anna"), "Goes into it", "Text");
  F.vote(t, uid("Ben"), [db.value("SELECT id FROM poll_options WHERE topic_id = ?", t)]); F.react(post(p), uid("Anna"), "thanks"); F.editPost(post(p), topic(t), uid("Ben"), "Changed answer");
  F.setSolution(topic(t), post(p), uid("Anna")); F.mergeTopics(topic(old), topic(t));
  await b.Cara.post(`/post/${p}/report`, { reason: "Strange" }); await b.Cara.post(`/post/${p}/bookmark`, { note: "x", remind: "keep" });
  await b.Mod.post(`/topic/${t}/moderate`, { action: "delete", reason: "Gone" });
  const form = { kind: "topic", id: String(t), action: "erase" };
  assert.equal((await b.Mod.post("/mod/bin", { ...form, sure: "1" })).status, 403);
  const asked = await admin.post("/mod/bin", form);
  assert.equal(asked.status, 200); assert.match(asked.text, /Nobody can bring them back/); assert.ok(topic(t));
  // Whoever objects gets an answer first
  db.run("UPDATE decisions SET objection = 'Why?', objected_at = 1 WHERE topic_id = ?", t);
  assert.equal((await admin.post("/mod/bin", { ...form, sure: "1" })).status, 422);
  db.run("UPDATE decisions SET answered_at = 2 WHERE topic_id = ?", t);
  assert.equal((await admin.post("/mod/bin", { ...form, sure: "1" })).status, 303);
  assert.equal(topic(t), undefined); assert.equal(topic(old), undefined);
  for (const [table, column, id] of [["posts", "topic_id", t], ["revisions", "post_id", p], ["reactions", "post_id", p], ["reports", "post_id", p], ["bookmarks", "post_id", p], ["polls", "topic_id", t], ["follows", "topic_id", t]] as const) assert.equal(db.value(`SELECT COUNT(*) FROM ${table} WHERE ${column} = ?`, id), 0, table);
  assert.equal(db.value("SELECT COUNT(*) FROM post_search WHERE body LIKE '%zebraword%'"), 0);
  assert.ok(db.get("SELECT 1 FROM decisions WHERE reason = 'Gone' AND post_id IS NULL AND topic_id IS NULL"));
  assert.ok(db.get("SELECT 1 FROM mod_log WHERE action = 'Topic deleted for good' AND target = 'Zebracrossing'"));
  assert.equal((await b.Anna.get(`/topic/${t}`)).status, 404);
  assert.equal((await b.Anna.get("/notifications")).status, 200);
  sound();
});

test("Somebody can still object after that, and the team hears about it", async () => {
  const keep = F.createTopic(open, 1, "For an objection", "Text"), p = reply(keep, "Anna", "My words");
  await b.Mod.post(`/post/${p}/delete`, { reason: "Too loud" });
  B.erase("post", p); sound();
  const d = db.get("SELECT * FROM decisions WHERE user_id = ? AND reason = 'Too loud'", uid("Anna"))!;
  assert.equal((await b.Anna.get(`/decision/${d.id}`)).status, 200);
  db.run("UPDATE decisions SET objection = 'I disagree', objected_at = ? WHERE id = ?", Date.now(), d.id);
  assert.match((await b.Mod.get("/mod")).text, /I disagree/);
  assert.equal((await b.Mod.post(`/mod/objection/${d.id}`, { action: "withdraw", answer: "You are right" })).status, 303);
});

test("The bin empties itself only if that is wanted", () => {
  const keep = F.createTopic(open, 1, "Keeps itself", "Text"), p = reply(keep, "Anna", "Old"), fresh = reply(keep, "Anna", "New");
  for (const x of [p, fresh]) F.setPostDeleted(post(x), topic(keep), 1, true);
  db.run("UPDATE posts SET deleted_at = ? WHERE id = ?", Date.now() - 40 * DAY, p);
  B.cleanUp(); assert.ok(post(p));
  saveSettings({ binDays: "30" }); B.cleanUp(); saveSettings({ binDays: "0" });
  assert.deepEqual([!!post(p), !!post(fresh)], [false, true]); sound();
});

test("Posts of one author become one, and that can be taken back", async () => {
  const t = F.createTopic(open, uid("Anna"), "Several posts in a row", "One"), p1 = reply(t, "Ben", "Two"), p2 = reply(t, "Ben", "Three"), other = reply(t, "Cara", "Four"), p3 = reply(t, "Ben", "Five");
  F.react(post(p3), uid("Anna"), "thanks"); F.react(post(p1), uid("Cara"), "thanks"); F.react(post(p3), uid("Cara"), "strong"); F.setSolution(topic(t), post(p2), uid("Anna"));
  const go = (who: Browser, ids: number[]) => who.post(`/topic/${t}/posts`, `${ids.map((i) => `post=${i}`).join("&")}&action=merge` as any);
  assert.equal((await go(b.Ben, [p1, p2])).status, 403);
  assert.equal((await go(b.Mod, [p1])).status, 422);
  assert.match((await go(b.Mod, [p1, other])).text, /same author/);
  assert.equal((await go(b.Mod, [p3, p1, p2])).location, `/post/${p1}`);
  assert.equal(post(p1).body, "Two\n\nThree\n\nFive");
  assert.ok(post(p2).deleted_at && post(p3).deleted_at);
  assert.deepEqual([topic(t).solution_id, topic(t).reply_count, topic(t).last_post_id], [p1, 2, other]);
  assert.deepEqual(db.all("SELECT user_id, type FROM reactions WHERE post_id = ? ORDER BY user_id", p1).map((r) => [r.user_id, r.type]), [[uid("Anna"), "thanks"], [uid("Cara"), "thanks"]]);
  assert.equal(db.value("SELECT body FROM revisions WHERE post_id = ?", p1), "Two");
  assert.equal(db.value("SELECT COUNT(*) FROM decisions WHERE post_id = ?", p2), 0);
  // The first post can take in others, but not go anywhere
  const x = reply(t, "Anna", "Forgotten");
  assert.equal((await go(b.Mod, [topic(t).first_post_id, x])).status, 303);
  assert.equal(post(topic(t).first_post_id).body, "One\n\nForgotten");
  assert.match((await b.Mod.get("/mod/bin?show=post")).text, /Forgotten/);
  sound();
});

test("A reported message is all the team gets to see of a conversation", async () => {
  const id = F.startConversation(uid("Anna"), [uid("Ben")], "Between us", "A private opening"), bad = F.addMessage(id, uid("Anna"), "A nasty sentence"), mine = F.addMessage(id, uid("Ben"), "My own words");
  assert.equal((await b.Cara.get(`/message/${bad}/report`)).status, 404);
  assert.equal((await b.Ben.get(`/message/${mine}/report`)).status, 404);
  assert.match((await b.Ben.get(`/messages/${id}`)).text, new RegExp(`/message/${bad}/report`));
  assert.equal((await b.Ben.post(`/message/${bad}/report`, { reason: "" })).status, 422);
  assert.equal((await b.Ben.post(`/message/${bad}/report`, { reason: "This is an insult" })).status, 303);
  const page = (await b.Mod.get("/mod")).text;
  for (const x of [/A nasty sentence/, /This is an insult/]) assert.match(page, x);
  for (const x of [/A private opening/, /My own words/, /Between us/]) assert.doesNotMatch(page, x);
  assert.equal((await b.Mod.get(`/messages/${id}`)).status, 404);
  assert.equal(Rep.openCount(new Access(user("Anna"))), 0);
  const r = db.value("SELECT id FROM other_reports WHERE ref = ?", bad);
  assert.equal((await b.Anna.post(`/mod/other/${r}`, { action: "kept" })).status, 403);
  assert.equal((await b.Mod.post("/mod/team", { item: `other:${r}`, action: "take" })).location, `/mod#other-${r}`);
  assert.equal((await b.Mod.post(`/mod/other/${r}`, { action: "acted" })).status, 303);
  assert.doesNotMatch((await b.Mod.get("/mod")).text, /A nasty sentence/);
  assert.match((await b.Ben.get("/notifications")).text, /The moderators took action/);
  assert.match(JSON.stringify(exportUser(user("Ben"))), /This is an insult/);
});

test("Nobody handles reports about themselves", async () => {
  const id = F.startConversation(uid("Mod"), [uid("Cara")], "From the team", "Words by a moderator"), m = db.value("SELECT MAX(id) FROM messages WHERE conversation_id = ?", id);
  await b.Cara.post(`/message/${m}/report`, { reason: "Abuse of power" });
  assert.doesNotMatch((await b.Mod.get("/mod")).text, /Abuse of power/);
  assert.match((await admin.get("/mod")).text, /Abuse of power/);
});

test("Leaving a conversation", async () => {
  const id = F.startConversation(uid("Anna"), [uid("Ben"), uid("Cara")], "Three of us", "Hello");
  assert.equal((await b.Mod.post(`/messages/${id}/leave`)).status, 404);
  assert.equal((await b.Ben.post(`/messages/${id}/leave`)).location, "/messages");
  assert.equal((await b.Ben.get(`/messages/${id}`)).status, 404);
  F.addMessage(id, uid("Anna"), "Only for two now");
  assert.equal(F.unreadConversations(uid("Ben")), 0);
  assert.match((await b.Anna.get(`/messages/${id}`)).text, /No longer part of it: Ben/);
  await b.Cara.post(`/messages/${id}/leave`);
  assert.match((await b.Anna.get(`/messages/${id}`)).text, /Everyone else has left/);
  assert.equal((await b.Anna.post(`/messages/${id}`, { body: "Hello?" })).status, 422);
  const last = db.value("SELECT MAX(id) FROM messages WHERE conversation_id = ?", id);
  Rep.report("message", last, uid("Cara"), uid("Anna"), "Look at this");
  await b.Anna.post(`/messages/${id}/leave`);
  assert.match((await b.Mod.get("/mod")).text, /Only for two now/);
  await b.Mod.post(`/mod/other/${db.value("SELECT id FROM other_reports WHERE ref = ?", last)}`, { action: "kept" });
  assert.equal(db.value("SELECT COUNT(*) FROM messages WHERE conversation_id = ?", id), 0);
  sound();
});
