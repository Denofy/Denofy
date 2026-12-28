/** The page for moderators: what waits, who may decide it, and what happens then. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const M = await import("../src/moderation.ts");
const { Access } = await import("../src/access.ts");
const { signups } = await import("../src/auth.ts");

const PW = "a-long-test-password", names = ["Mod", "Second", "Helper", "Anna", "Ben", "Cara"] as const;
const admin = new Browser(), b = Object.fromEntries(names.map((n) => [n, new Browser()])) as Record<(typeof names)[number], Browser>;
const user = (n: string) => db.get("SELECT * FROM users WHERE username = ?", n)!, uid = (n: string) => user(n).id as number;
const topic = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!, post = (id: number) => db.get("SELECT * FROM posts WHERE id = ?", id)!;
const start = (n: string, title: string, body = "Text") => F.createTopic(open, uid(n), title, body), reply = (t: number, n: string, body: string) => F.createReply(topic(t), uid(n), body);
/** Reports a post and returns the number of the report. */
const report = async (n: (typeof names)[number], p: number, reason = "Look at this") => { assert.equal((await b[n].post(`/post/${p}/report`, { reason })).status, 303); return db.value("SELECT MAX(id) FROM reports") as number; };
const count = (n: string) => M.openCases(new Access(user(n)));
const decisions = (n: string) => db.all("SELECT kind, reason, points, post_id, by_id FROM decisions WHERE user_id = ? ORDER BY id", uid(n));
let open = 0, thread = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  for (const n of names) { await b[n].post("/register", { username: n, email: `${n}@x.example`, password: PW }); signups.clear("127.0.0.1"); }
  db.run("UPDATE users SET email_verified_at = 1"); db.run("UPDATE users SET group_id = 3 WHERE username IN ('Mod', 'Second')");
  const rights = Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply", "3-view", "3-topic", "3-reply", "3-moderate"].map((r) => [`r-${r}`, "on"]));
  await admin.post("/admin/forums/new", { type: "forum", title: "Open", ...rights });
  open = db.value("SELECT MAX(id) FROM nodes");
  // Not in the team, but decides about reports in this forum
  db.run("INSERT INTO member_rights (user_id, node_id, name, value) VALUES (?, ?, 'approve', 1)", uid("Helper"), open);
  thread = start("Boss", "A long thread");
});
after(() => { server.close(); server.closeAllConnections(); });

test("Nobody but an administrator decides about reports of their own posts", async () => {
  const p = reply(thread, "Mod", "Words by a moderator"), before = count("Mod"), r = await report("Ben", p, "Abuse of power");
  assert.equal(count("Mod"), before); assert.equal(count("Second"), before + 1);
  assert.doesNotMatch((await b.Mod.get("/mod")).text, /Abuse of power/);
  assert.equal((await b.Mod.post(`/mod/report/${r}`, { note: "All fine" })).status, 404);
  assert.equal((await b.Mod.post("/mod/team", { item: `report:${r}`, action: "take" })).status, 404);
  assert.equal(db.value("SELECT handled_at FROM reports WHERE id = ?", r), null);
  for (const x of [b.Second, admin]) assert.match((await x.get("/mod")).text, /Abuse of power/);
  assert.equal((await b.Second.post(`/mod/report/${r}`)).status, 303);
  assert.equal(db.value("SELECT handled_by FROM reports WHERE id = ?", r), uid("Second"));
  // An administrator may be the only one there is
  const mine = await report("Ben", topic(thread).first_post_id, "About the boss");
  assert.equal((await admin.post(`/mod/report/${mine}`)).status, 303);
});

test("Nor do they bring back what was hidden after reports", async () => {
  const p = reply(thread, "Helper", "Hidden words"), t = start("Helper", "Hidden topic"), first = topic(t).first_post_id;
  F.hide(post(p), topic(thread)); F.hide(post(first), topic(t));
  assert.equal((await b.Helper.post(`/post/${p}/restore`)).status, 403); assert.equal(post(p).pending, 2);
  assert.equal((await b.Helper.post(`/topic/${t}/moderate`, { action: "restore" })).status, 403); assert.equal(topic(t).pending, 2);
  assert.equal((await b.Mod.post(`/post/${p}/restore`)).status, 303); assert.equal(post(p).deleted_at, null);
  assert.equal((await b.Mod.post(`/topic/${t}/moderate`, { action: "restore" })).status, 303); assert.equal(topic(t).deleted_at, null);
});

test("A report ends when the author deletes the post, and the log says so", async () => {
  const p = reply(thread, "Anna", "Regretted words"), r = await report("Ben", p);
  assert.match((await b.Mod.get("/mod")).text, /Regretted words/);
  assert.equal((await b.Anna.post(`/post/${p}/delete`)).status, 303);
  assert.equal(db.value("SELECT outcome FROM reports WHERE id = ?", r), "removed");
  const page = (await b.Mod.get("/mod")).text; assert.doesNotMatch(page, /Regretted words/); assert.match(page, /Reported post deleted by its author/);
  assert.match((await b.Ben.get("/notifications")).text, /The post you reported was removed/);
  // Without a report, nobody is told about it
  const logged = db.value("SELECT COUNT(*) FROM mod_log"); await b.Anna.post(`/post/${reply(thread, "Anna", "Typo")}/delete`); assert.equal(db.value("SELECT COUNT(*) FROM mod_log"), logged);
  // Reports from before, about posts that are gone
  const old = reply(thread, "Anna", "Long gone"); await report("Ben", old); F.setPostDeleted(post(old), topic(thread), uid("Anna"), true);
  assert.doesNotMatch((await b.Mod.get("/mod")).text, /Long gone/); assert.equal(count("Mod"), 0);
  F.setPostDeleted(post(old), topic(thread), uid("Mod"), false); assert.equal(count("Mod"), 1, "back online, so it has to be decided"); db.run("UPDATE reports SET handled_at = 1, outcome = 'kept' WHERE handled_at IS NULL");
});

test("After a warning for a reported post, the report is next", async () => {
  const p = reply(thread, "Cara", "Rude words"), r = await report("Ben", p), form = { type: "1", reason: "Be kind", points: "0", days: "1", post: String(p) };
  assert.equal((await b.Mod.post(`/member/${uid("Cara")}/warn`, form)).location, `/mod#report-${r}`);
  await b.Mod.post(`/mod/report/${r}`);
  assert.match((await b.Mod.post(`/member/${uid("Cara")}/warn`, form)).location, /^\/member\//);
});
