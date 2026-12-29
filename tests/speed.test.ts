/** What keeps the forum quick: few questions per page, and none that lasts. */
process.env.TRUST_PROXY = "1";
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { MessagePort } from "node:worker_threads";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db, DbError, perRow } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const { settings, saveSettings } = await import("../src/settings.ts");
const { searches } = await import("../src/routes/forums.ts");

const admin = new Browser(), guest = new Browser(), PW = "a-long-test-password";
let forum = 0, asked = 0;
const send = MessagePort.prototype.postMessage;
const questions = async (fn: () => unknown) => { asked = 0; await fn(); return asked; };

before(async () => {
  await listen(server);
  MessagePort.prototype.postMessage = function (this: MessagePort, ...m: Parameters<typeof send>) { if (m[0]?.do) asked++; return send.apply(this, m); };
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  forum = db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Open')").id;
  for (const g of [1, 2]) db.run("INSERT INTO permissions (node_id, group_id, view, topic, reply) VALUES (?, ?, 1, ?, ?)", forum, g, g - 1, g - 1);
});
after(() => { MessagePort.prototype.postMessage = send; server.close(); server.closeAllConnections(); });

test("A long page asks no more questions than a short one", async () => {
  const people = Array.from({ length: 12 }, (_, i) => db.run("INSERT INTO users (username, username_key, email, pass_hash, group_id, created_at, last_seen_at) VALUES (?, ?, ?, 'x', 2, 1, 1)", `P${i}`, `p${i}`, `p${i}@mail.example`).id);
  const topic = (posts: number) => { const id = F.createTopic(forum, people[0], `With ${posts}`, "Text"); for (let i = 1; i < posts; i++) F.createReply(db.get("SELECT * FROM topics WHERE id = ?", id)!, people[i], "Text"); return id; };
  const short = topic(2), long = topic(12);
  for (const b of [guest, admin]) {
    const visit = (id: number) => questions(async () => { const r = await b.get(`/topic/${id}`); assert.equal(r.status, 200); assert.equal(r.text.match(/<article class="post/g)?.length, id === long ? 12 : 2); });
    await visit(short); await visit(long);
    const few = await visit(short), many = await visit(long);
    assert.ok(many - few <= 2, `${few} for 2 posts, ${many} for 12`); assert.ok(many < 90, `${many} questions`);
  }
});

test("What is asked only once is forgotten with every change", async () => {
  assert.equal(await questions(() => { settings(); settings(); settings(); }), 1);
  const name = settings().name;
  saveSettings({ name: "Other" }); assert.equal(settings().name, "Other");
  assert.throws(() => db.tx(() => { saveSettings({ name: "Never" }); assert.equal(settings().name, "Never"); throw new Error("no"); }));
  assert.equal(settings().name, "Other", "also when a change is taken back");
  saveSettings({ name }); settings(); await null;
  assert.equal(await questions(() => settings()), 1, "and for the next one");

  const title = perRow((list, ids) => new Map(db.all(`SELECT id, title FROM topics WHERE id IN ${list}`, ...ids).map((t) => [t.id as number, t.title as string])));
  assert.equal(await questions(() => { title.ahead([1, 2, 2, 999]); assert.deepEqual([title(1), title(2), title(999)], ["With 2", "With 12", undefined]); }), 1);
  assert.equal(title(1), "With 2");
});

test("The database stops what takes too long, and goes on", () => {
  const forever = "SELECT COUNT(*) FROM information_schema.columns a CROSS JOIN information_schema.columns b CROSS JOIN information_schema.columns c CROSS JOIN information_schema.columns d";
  const start = Date.now();
  assert.throws(() => db.within(300, () => db.value(forever)), (e) => e instanceof DbError && e.late);
  assert.ok(Date.now() - start < 4000, "the database gave up, not the forum");
  assert.throws(() => db.tx(() => db.within(300, () => db.value(forever))), (e) => e instanceof DbError && e.late);
  assert.equal(db.value("SELECT COUNT(*) FROM topics"), 2);
});

test("Nobody can search all the time", async () => {
  const from = (ip: string) => ({ "x-forwarded-for": ip }), find = (b: Browser, ip: string) => b.send("GET", "/search?q=text", undefined, from(ip));
  for (let i = 0; i < 20; i++) assert.equal((await find(guest, "198.51.100.7")).status, 200);
  assert.equal((await find(guest, "198.51.100.7")).status, 429); assert.equal((await guest.send("GET", "/search", undefined, from("198.51.100.7"))).status, 200, "the empty form");
  assert.equal((await find(guest, "198.51.100.8")).status, 200, "others can"); assert.equal((await find(admin, "198.51.100.7")).status, 200, "members count on their own");
  searches.clear("198.51.100.7"); assert.equal((await find(guest, "198.51.100.7")).status, 200);
});
