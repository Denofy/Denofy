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
/** Many at once would run into the limit for writing. */
const filed = (n: string, p: number, reason = "Look at this") => db.run("INSERT INTO reports (post_id, user_id, reason, created_at) VALUES (?, ?, ?, ?)", p, uid(n), reason, Date.now()).id;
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
  assert.equal((await b.Mod.post(`/mod/report/${r}`, { action: "keep", note: "All fine" })).status, 404);
  assert.equal((await b.Mod.post("/mod/team", { item: `report:${r}`, action: "take" })).status, 404);
  assert.equal(db.value("SELECT handled_at FROM reports WHERE id = ?", r), null);
  for (const x of [b.Second, admin]) assert.match((await x.get("/mod")).text, /Abuse of power/);
  assert.equal((await b.Second.post(`/mod/report/${r}`, { action: "keep" })).status, 303);
  assert.equal(db.value("SELECT handled_by FROM reports WHERE id = ?", r), uid("Second"));
  // An administrator may be the only one there is
  const mine = await report("Ben", topic(thread).first_post_id, "About the boss");
  assert.equal((await admin.post(`/mod/report/${mine}`, { action: "keep" })).status, 303);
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
  assert.doesNotMatch((await b.Mod.get("/mod")).text, /Regretted words/); assert.match((await b.Mod.get("/mod?show=log")).text, /Reported post deleted by its author/);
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
  await b.Mod.post(`/mod/report/${r}`, { action: "keep" });
  assert.match((await b.Mod.post(`/member/${uid("Cara")}/warn`, form)).location, /^\/member\//);
});

const page = async (x: Browser, query = "") => (await x.get(`/mod${query}`)).text;
test("Tabs show one kind each, with how many wait", async () => {
  assert.match(await page(b.Mod), /All done/);
  const p = reply(thread, "Anna", "Tabbed words"); await report("Ben", p, "Reported reason");
  const waits = reply(thread, "Cara", "Waiting words"); db.run("UPDATE posts SET pending = 1, deleted_at = 1 WHERE id = ?", waits);
  await b.Mod.post(`/member/${uid("Anna")}/warn`, { type: "1", reason: "Calm down", points: "2", days: "1" });
  await b.Anna.post(`/decision/${db.value("SELECT MAX(id) FROM decisions")}`, { text: "Unfair, I say" });
  const all = await page(b.Mod), found = (text: string) => [/Reported reason/, /Waiting words/, /Unfair, I say/].map((x) => x.test(text));
  assert.deepEqual(found(all), [true, true, true]);
  for (const x of [/Everything \(3\)/, /Reports \(1\)/, /Approval \(1\)/, /Objections \(1\)/]) assert.match(all, x);
  assert.deepEqual(found(await page(b.Mod, "?show=reports")), [true, false, false]); assert.deepEqual(found(await page(b.Mod, "?show=approval")), [false, true, false]);
  assert.deepEqual(found(await page(b.Mod, "?show=objections")), [false, false, true]); assert.deepEqual(found(await page(b.Mod, "?show=constructor")), [true, true, true]);
  // Messages through the contact form are for administrators
  assert.doesNotMatch(all, /show=messages/); assert.match(await page(admin), /show=messages/);
});

test("What is known about the author stands beside the case, as far as one may see it", async () => {
  const text = await page(b.Mod, "?show=reports"); assert.match(text, /Joined /); assert.match(text, /2 warning points/); assert.match(await page(b.Second, "?show=reports"), /2 warning points/);
  const helper = await page(b.Helper, "?show=reports"); assert.match(helper, /Tabbed words/); assert.match(helper, /Joined /); assert.doesNotMatch(helper, /warning point/);
  const gone = reply(thread, "Anna", "Bad"); await b.Mod.post(`/post/${gone}/delete`, { reason: "Bad" }); assert.match(await page(b.Mod, "?show=reports"), /1 post removed before/);
  await b.Mod.post(`/post/${gone}/restore`); assert.doesNotMatch(await page(b.Mod, "?show=reports"), /removed before/, "taken back");
});

test("Hidden posts and those many people report come first", async () => {
  const twice = reply(thread, "Anna", "Reported twice"), hidden = reply(thread, "Anna", "Hidden one");
  filed("Ben", twice); filed("Cara", twice); filed("Ben", hidden); F.hide(post(hidden), topic(thread));
  const text = await page(b.Mod, "?show=reports"), at = ["Hidden one", "Reported twice", "Tabbed words"].map((x) => text.indexOf(x));
  assert.ok(at.every((n) => n > 0)); assert.deepEqual(at, [...at].sort((x, y) => x - y));
});

test("Only what I look after, or what nobody does", async () => {
  const r = db.value("SELECT MIN(id) FROM reports WHERE handled_at IS NULL"), item = `report:${r}`;
  assert.equal((await b.Mod.post("/mod/team", { item, action: "take", show: "reports" })).location, `/mod?show=reports#report-${r}`);
  assert.equal((await b.Mod.post("/mod/team", { item, action: "take", show: "//evil.example" })).location, `/mod#report-${r}`);
  const mine = await page(b.Mod, "?show=reports&who=mine"); assert.match(mine, /Tabbed words/); assert.doesNotMatch(mine, /Hidden one/);
  const free = await page(b.Second, "?show=reports&who=free"); assert.doesNotMatch(free, /Tabbed words/); assert.match(free, /Hidden one/);
  assert.match(await page(b.Second, "?who=mine"), /Nothing fits this choice/);
});

test("The log can be searched, within what one may see", async () => {
  db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Closed')"); const closed = db.value("SELECT MAX(id) FROM nodes");
  F.logAction(uid("Boss"), "Topic locked", "Findable topic", "", open); F.logAction(uid("Boss"), "Topic locked", "Findable secret", "", closed); F.logAction(uid("Boss"), "Ban lifted", "Findable member");
  db.run("INSERT INTO member_rights (user_id, node_id, name, value) VALUES (?, ?, 'view', -1)", uid("Mod"), closed); db.run("INSERT INTO member_rights (user_id, node_id, name, value) VALUES (?, ?, 'view', -1)", uid("Helper"), closed);
  const mod = (await page(b.Mod, "?show=log&q=findable")).replace(/<select[\s\S]*?<\/select>/g, ""); assert.match(mod, /Findable topic/); assert.match(mod, /Findable member/); assert.doesNotMatch(mod, /Findable secret|Report closed/);
  const helper = await page(b.Helper, "?show=log&q=findable"); assert.match(helper, /Findable topic/); assert.doesNotMatch(helper, /Findable secret|Findable member/);
  // What the administration does stays there
  const office = ["Password link created", "Email address changed", "Mail server changed", "Webhook saved", "Settings changed", "Group changed: Moderators", "Template for warnings saved", "Badge saved"], work = ["Member banned: 1 day", "Warning: Advertising", "Warning withdrawn", "Report of illegal content: kept", "Name changed", "Note for the team saved"];
  for (const x of [...office, ...work]) F.logAction(uid("Boss"), x, `Sorted ${x}`);
  const sorted = await page(b.Mod, "?show=log&q=sorted"), all = (await admin.get("/admin/log?q=sorted")).text;
  for (const x of office) { assert.ok(!sorted.includes(`Sorted ${x}`), x); assert.ok(all.includes(`Sorted ${x}`), x); }
  for (const x of work) assert.ok(sorted.includes(`Sorted ${x}`), x);
  db.run("INSERT INTO member_rights (user_id, node_id, name, value) VALUES (?, NULL, 'notes', -1)", uid("Mod")); assert.doesNotMatch(await page(b.Mod, "?show=log&q=sorted"), /Sorted Note/); db.run("DELETE FROM member_rights WHERE user_id = ? AND name = 'notes'", uid("Mod"));
  assert.match((await admin.get("/admin/log?q=findable")).text, /Findable secret/); assert.match(await page(b.Mod, "?show=log&q=100%25"), /No entries/);
  for (let i = 0; i < 51; i++) F.logAction(uid("Boss"), "Topic locked", `Many ${i}.`, "", open);
  assert.doesNotMatch(await page(b.Mod, "?show=log&q=many"), /Many 0\./); assert.match(await page(b.Mod, "?show=log&q=many&page=2"), /Many 0\./);
});

/** Everything decided, so that a test starts with an empty page. */
const clear = () => { db.run("UPDATE reports SET handled_at = 1, outcome = 'kept' WHERE handled_at IS NULL"); db.run("UPDATE posts SET pending = 0 WHERE pending = 1"); db.run("UPDATE decisions SET answered_at = 1 WHERE answered_at IS NULL"); };
/** A form with several boxes checked, which the browser of the tests has no way to say. */
const several = (ids: number[], rest: Record<string, string>) => b.Mod.send("POST", "/mod/posts", Buffer.from(new URLSearchParams([...ids.map((id) => ["post", String(id)]), ...Object.entries(rest)]).toString()));
const waits = (t: number, n: string, body: string) => { const p = reply(t, n, body); db.run("UPDATE posts SET pending = 1, deleted_at = 1 WHERE id = ?", p); return p; };

test("One form decides about the post and its author", async () => {
  clear();
  const p = reply(thread, "Cara", "Really rude"), r = filed("Ben", p), kind = M.warningTypes()[0], before = decisions("Cara").length;
  const done = await b.Mod.post(`/mod/report/${r}`, { action: "remove", warn: "on", type: String(kind.id), reason: "Not in this tone", show: "reports" });
  assert.equal(done.status, 303); assert.match(done.location, /^\/mod\?show=reports/);
  assert.ok(post(p).deleted_at); assert.equal(db.value("SELECT outcome FROM reports WHERE id = ?", r), "removed");
  assert.deepEqual(decisions("Cara").slice(before).map((d) => [d.kind, d.reason, d.points]), [["post", "Not in this tone", 0], ["warning", "Not in this tone", kind.points]]);
  // The post may stay although its author is warned
  const q = reply(thread, "Cara", "Slightly rude"), s = filed("Ben", q);
  await b.Mod.post(`/mod/report/${s}`, { action: "keep", warn: "on", type: String(kind.id), reason: "Careful", note: "We talked to them" });
  assert.equal(post(q).deleted_at, null); assert.equal(decisions("Cara").at(-1)!.kind, "warning"); assert.equal(db.value("SELECT outcome FROM reports WHERE id = ?", s), "kept");
});

test("A decision with something missing shows the case again, and does nothing", async () => {
  clear();
  const p = reply(thread, "Cara", "Half decided"), r = filed("Ben", p), before = decisions("Cara").length, at = `/mod/report/${r}`;
  const none = await b.Mod.post(at, { note: "Kept <words>" }); assert.equal(none.status, 422); assert.match(none.text, /Choose what you decided/); assert.match(none.text, /Half decided/); assert.match(none.text, /value="Kept &lt;words&gt;"/);
  const why = await b.Mod.post(at, { action: "remove" }); assert.equal(why.status, 422); assert.match(why.text, /Give a reason/); assert.match(why.text, /value="remove" checked/);
  assert.equal((await b.Mod.post(at, { action: "keep", warn: "on", reason: "No kind chosen" })).status, 422);
  assert.equal(post(p).deleted_at, null); assert.equal(decisions("Cara").length, before); assert.equal(db.value("SELECT handled_at FROM reports WHERE id = ?", r), null);
});

test("A prepared text stands in for a reason, here and when removing a post elsewhere", async () => {
  clear();
  assert.doesNotMatch((await b.Mod.get(`/post/${reply(thread, "Cara", "x")}/remove`)).text, /data-templates/, "nothing to choose from yet");
  db.run("UPDATE warning_types SET text = 'Please read the rules.' WHERE id = 1");
  const kind = M.warningTypes().find((t) => t.text)!, p = reply(thread, "Cara", "Prepared one"), r = filed("Ben", p);
  await b.Mod.post(`/mod/report/${r}`, { action: "remove", type: String(kind.id) }); assert.ok(post(p).deleted_at); assert.equal(decisions("Cara").at(-1)!.reason, kind.text);
  const q = reply(thread, "Cara", "Prepared two"), form = (await b.Mod.get(`/post/${q}/remove?from=mod`)).text;
  assert.match(form, /Prepared two/); assert.match(form, /data-templates/);
  assert.match((await b.Mod.post(`/post/${q}/delete`, { type: String(kind.id), from: "mod" })).location, /^\/mod\?show=reports/); assert.equal(decisions("Cara").at(-1)!.reason, kind.text);
  const elsewhere = reply(thread, "Cara", "Prepared three"); assert.doesNotMatch((await b.Mod.post(`/post/${elsewhere}/delete`, { reason: "Rude" })).location, /^\/mod/);
});

test("The form gives nobody more rights than they have", async () => {
  clear();
  const type = String(M.warningTypes()[0].id), p = reply(thread, "Cara", "For the helper"), r = filed("Ben", p), before = decisions("Cara").length;
  const text = await page(b.Helper); assert.match(text, /For the helper/); assert.doesNotMatch(text, /value="remove"|name="warn"/);
  assert.equal((await b.Helper.post(`/mod/report/${r}`, { action: "remove", reason: "No" })).status, 403); assert.equal((await b.Helper.post(`/mod/report/${r}`, { action: "keep", warn: "on", type, reason: "No" })).status, 403);
  assert.equal((await b.Anna.post(`/mod/report/${r}`, { action: "keep" })).status, 404); assert.equal(post(p).deleted_at, null); assert.equal(decisions("Cara").length, before);
  // Moderators can't warn each other
  const s = filed("Ben", reply(thread, "Second", "By a colleague")); assert.equal((await b.Mod.post(`/mod/report/${s}`, { action: "keep", warn: "on", type, reason: "No" })).status, 403);
});

test("The first post goes with its topic", async () => {
  clear();
  const t = start("Cara", "Doomed topic"), r = filed("Ben", topic(t).first_post_id); assert.match(await page(b.Mod), /Remove the whole topic/);
  await b.Mod.post(`/mod/report/${r}`, { action: "remove", reason: "Advert" }); assert.ok(topic(t).deleted_at); assert.equal(decisions("Cara").at(-1)!.kind, "topic");
});

test("Several posts are approved or rejected at once", async () => {
  clear();
  const all = ["One", "Two", "Three", "Four"].map((x) => waits(thread, "Cara", `Waiting ${x}`)), before = decisions("Cara").length;
  assert.match(await page(b.Mod, "?show=approval"), /id="chosen"/);
  const done = await several([all[0], all[1]], { action: "approve", show: "approval" });
  assert.match(done.location, /^\/mod\?show=approval/); assert.deepEqual(all.map((id) => post(id).pending), [0, 0, 1, 1]); assert.equal(post(all[0]).deleted_at, null);
  assert.equal((await several([all[2], all[3]], { action: "reject" })).status, 422); assert.equal(post(all[2]).pending, 1);
  const one = await b.Mod.post("/mod/posts", { post: String(all[2]), action: "reject" }); assert.equal(one.status, 422); assert.match(one.text, /Waiting Three/);
  await several([all[2], all[3]], { action: "reject", reason: "Advert" });
  assert.ok(all.slice(2).every((id) => post(id).deleted_at && !post(id).pending)); assert.equal(decisions("Cara").length, before + 2);
  assert.equal((await b.Mod.post("/mod/posts", { action: "approve" })).status, 422); assert.equal((await b.Mod.post("/mod/posts", { post: String(all[0]), action: "burn" })).status, 422);
});

test("Only posts that wait, and only where one may approve", async () => {
  clear();
  const closed = db.value("SELECT id FROM nodes WHERE title = 'Closed'"), hiddenTopic = F.createTopic(closed, uid("Boss"), "Elsewhere", "Text"), far = waits(hiddenTopic, "Cara", "Far away"), here = waits(thread, "Cara", "Right here");
  assert.equal((await b.Anna.post("/mod/posts", { post: String(here), action: "approve" })).status, 403);
  await several([far, here], { action: "approve" }); assert.equal(post(far).pending, 1); assert.equal(post(here).pending, 0);
  // What was removed on purpose doesn't come back this way
  const gone = reply(thread, "Cara", "Removed for good"); await b.Mod.post(`/post/${gone}/delete`, { reason: "Bad" }); await b.Second.post("/mod/posts", { post: String(gone), action: "approve" }); assert.ok(post(gone).deleted_at);
});

test("A new topic that waits appears as a whole", async () => {
  clear();
  const t = start("Cara", "Fresh topic"), first = topic(t).first_post_id; db.run("UPDATE topics SET pending = 1, deleted_at = 1 WHERE id = ?", t);
  await b.Mod.post("/mod/posts", { post: String(first), action: "approve" }); assert.equal(topic(t).pending, 0); assert.equal(topic(t).deleted_at, null);
});

test("Every kind of case has its own limit, and the page says when there are more", async () => {
  const add = (kind: string, n: number) => { for (let i = 0; i < n; i++) db.run("INSERT INTO cases (token, kind, name, email, category, target, text, created_at) VALUES (?, ?, 'x', 'x@x.example', '', '', ?, 1)", `${kind}${i}`, kind, `${kind} number ${i}.`); };
  add("contact", 60); add("illegal", 55);
  const messages = await page(admin, "?show=messages"); assert.match(messages, /contact number 0\./); assert.match(messages, /contact number 49\./); assert.doesNotMatch(messages, /contact number 50\.|illegal number/); assert.match(messages, /60/);
  assert.match(await page(admin, "?show=reports"), /illegal number 49\./); assert.doesNotMatch(await page(b.Mod), /contact number/);
  assert.match(messages.replace(/<nav[\s\S]*?<\/nav>/g, ""), /\b60\b/, "not only in the tabs");
  db.run("DELETE FROM cases");
});

test("What a spammer wrote in a topic that is gone for now doesn't come back with it", async () => {
  const theirs = start("Anna", "Gone for a while"), spam = reply(theirs, "Cara", "Buy this"), kept = reply(theirs, "Ben", "Fine"), own = start("Cara", "Buy that"), more = reply(own, "Cara", "And more");
  F.setTopicDeleted(topic(theirs), true, uid("Boss"));
  M.removeSpammer(user("Cara"), uid("Boss"));
  assert.ok(post(spam).deleted_at); assert.ok(topic(own).deleted_at); assert.equal(post(more).deleted_at, null, "it goes with its topic");
  F.setTopicDeleted(topic(theirs), false); assert.equal(post(kept).deleted_at, null); assert.equal(topic(theirs).reply_count, 1);
});
