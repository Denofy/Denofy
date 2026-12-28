/** Prepared replies, notes on topics for the team, and topics that lock themselves. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const T = await import("../src/topic-care.ts");
const { erase } = await import("../src/bin.ts");
const { exportUser } = await import("../src/privacy.ts");
const { signups } = await import("../src/auth.ts");

const PW = "a-long-test-password", DAY = 86400_000, guest = new Browser(), admin = new Browser(), b: Record<string, Browser> = {};
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number, topic = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!;
const start = (title: string, forum = open) => F.createTopic(forum, uid("Anna"), title, "Text");
let open = 0, secret = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  for (const n of ["Mod", "Anna", "Ben"]) { b[n] = new Browser(); await b[n].post("/register", { username: n, email: `${n}@x.example`, password: PW }); for (const k of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) signups.clear(k); }
  await admin.post(`/admin/members/${uid("Mod")}/group`, { group: "3" });
  await admin.post("/admin/forums/new", { type: "forum", title: "Open", ...Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply", "3-view", "3-topic", "3-reply", "3-moderate"].map((r) => [`r-${r}`, "on"])) });
  await admin.post("/admin/forums/new", { type: "forum", title: "Secret" });
  [open, secret] = db.all("SELECT id FROM nodes ORDER BY id").map((n) => n.id);
});
after(() => { server.close(); server.closeAllConnections(); });

test("Administrators write prepared replies, the team inserts them", async () => {
  assert.equal((await b.Mod.get("/admin/replies")).status, 403); assert.equal((await b.Anna.post("/admin/replies", { title: "x", body: "y" })).status, 403);
  assert.equal((await admin.post("/admin/replies", { title: "Empty", body: " " })).status, 422);
  assert.equal((await admin.post("/admin/replies", { title: "Search first", body: "Please use the **search** & <read>.", position: "2" })).status, 303);
  const id = db.value("SELECT id FROM prepared_replies") as number, t = start("A question"), form = `/topic/${t}/reply`;
  assert.match((await b.Mod.get(`/topic/${t}`)).text, /data-text="Please use the \*\*search\*\* &amp; &lt;read&gt;\."/);
  assert.doesNotMatch((await b.Anna.get(`/topic/${t}`)).text, /Search first/);
  // Without the script, the button shows the form again, with the text below what was there
  const r = await b.Mod.post(form, { body: "Hello Anna", prepared: String(id), insert: "1" });
  assert.equal(r.status, 200); assert.match(r.text, /Hello Anna\n\nPlease use the \*\*search\*\*/); assert.equal(topic(t).reply_count, 0);
  for (const [path, body] of [["/new-topic", { forum: String(open), title: "News" }], [`/post/${topic(t).first_post_id}/edit`, { title: "A question" }], ["/messages/new", { to: "Anna", title: "Hello" }]] as [string, Record<string, string>][]) {
    const p = await b.Mod.post(path, { ...body, body: "", prepared: String(id), insert: "1" });
    assert.equal(p.status, 200, path); assert.match(p.text, />\nPlease use the/, path);
  }
  // Nobody else gets the text that way: it is a reply like any other
  const other = await b.Anna.post(form, { body: "Mine", prepared: String(id), insert: "1" });
  assert.equal(other.status, 303); assert.equal(db.value("SELECT body FROM posts WHERE topic_id = ? ORDER BY id DESC LIMIT 1", t), "Mine");
  assert.equal((await b.Mod.post(form, { body: "Without a choice", prepared: "", insert: "1" })).status, 303);
  await admin.post(`/admin/replies/${id}`, { title: "Search", body: "Changed", position: "1" }); assert.equal(db.value("SELECT body FROM prepared_replies"), "Changed");
  assert.equal((await admin.post(`/admin/replies/${id}/delete`)).status, 303); assert.equal((await admin.post(`/admin/replies/${id}/delete`)).status, 404);
});

test("Notes on a topic stay in the team", async () => {
  const t = start("Trouble"), other = start("Calm"), hidden = start("Hidden", secret);
  assert.equal((await b.Mod.post(`/topic/${t}/notes`, { text: "Watch <Ben> here" })).status, 303);
  assert.equal((await b.Mod.post(`/topic/${t}/notes`, { text: " " })).status, 422);
  assert.match((await b.Mod.get(`/topic/${t}`)).text, /Watch &lt;Ben&gt; here/);
  for (const who of [b.Anna, guest]) assert.doesNotMatch((await who.get(`/topic/${t}`)).text, /Watch|Notes for the team/);
  assert.equal((await b.Anna.get(`/topic/${t}/notes`)).status, 403); assert.equal((await b.Anna.post(`/topic/${t}/notes`, { text: "x" })).status, 403);
  assert.equal((await b.Mod.get(`/topic/${hidden}/notes`)).status, 404);
  assert.doesNotMatch((await guest.get(`/api/v1/topics/${t}`)).text, /Watch/);
  // Only the author and administrators delete a note
  await admin.post(`/topic/${t}/notes`, { text: "By the boss" });
  const [mine, boss] = db.all("SELECT id FROM topic_notes ORDER BY id").map((n) => n.id);
  assert.equal((await b.Mod.post(`/topic/${t}/notes/${boss}/delete`)).status, 404); assert.equal((await b.Mod.post(`/topic/${other}/notes/${mine}/delete`)).status, 404);
  assert.match(JSON.stringify(exportUser(db.get("SELECT * FROM users WHERE username = 'Mod'")!).notes_on_topics_for_the_team), /Watch/);
  F.mergeTopics(topic(t), topic(other)); assert.deepEqual(T.notesOf(other).map((n) => n.id), [mine, boss]);
  assert.equal((await admin.post(`/topic/${other}/notes/${mine}/delete`)).status, 303);
  erase("topic", other); assert.equal(db.value("SELECT COUNT(*) FROM topic_notes"), 0);
});

test("Topics lock themselves on a date or when nobody replies", async () => {
  const t = start("Closes soon"), quiet = start("Falls asleep"), now = Date.now(), at = (ms: number) => new Date(ms).toISOString().slice(0, 16);
  assert.equal((await b.Anna.get(`/topic/${t}/lock-later`)).status, 403); assert.equal((await b.Anna.post(`/topic/${t}/lock-later`, { days: "7" })).status, 403);
  assert.equal((await b.Mod.post(`/topic/${t}/lock-later`, { at: at(now - DAY), days: "0" })).status, 422); assert.equal((await b.Mod.post(`/topic/${t}/lock-later`, { days: "8" })).status, 422);
  assert.equal((await b.Mod.post(`/topic/${t}/lock-later`, { at: at(now + 2 * DAY), tz: "0", days: "0" })).status, 303);
  await b.Mod.post(`/topic/${quiet}/lock-later`, { days: "7" });
  assert.match((await b.Mod.get(`/topic/${t}`)).text, /locks itself on/); assert.doesNotMatch((await b.Anna.get(`/topic/${t}`)).text, /locks itself/);
  T.lockDue(); assert.deepEqual([topic(t).locked, topic(quiet).locked], [0, 0]);
  T.lockDue(now + 3 * DAY); assert.deepEqual([topic(t).locked, topic(quiet).locked], [1, 0]);
  assert.equal(db.value("SELECT user_id FROM mod_log WHERE action = 'Topic locked by itself'"), uid("Mod"));
  assert.equal((await b.Anna.post(`/topic/${t}/reply`, { body: "Too late" })).status, 403);
  // A reply starts the time again
  db.run("UPDATE topics SET last_post_at = ? WHERE id = ?", now + 2 * DAY, quiet);
  T.lockDue(now + 8 * DAY); assert.equal(topic(quiet).locked, 0); T.lockDue(now + 10 * DAY); assert.equal(topic(quiet).locked, 1);
  // Unlocked by hand, it stays open
  await b.Mod.post(`/topic/${quiet}/moderate`, { action: "unlock" }); T.lockDue(now + 900 * DAY); assert.equal(topic(quiet).locked, 0);
  await b.Mod.post(`/topic/${quiet}/lock-later`, { days: "7" }); await b.Mod.post(`/topic/${quiet}/lock-later`, { off: "1", days: "7" }); T.lockDue(now + 900 * DAY); assert.equal(topic(quiet).locked, 0);
});
