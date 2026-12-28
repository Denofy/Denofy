import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const { exportUser } = await import("../src/privacy.ts");

const PW = "a-long-test-password", DAY = 86400_000;
const admin = new Browser(), anna = new Browser();
const all = Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply"].map((r) => [`r-${r}`, "on"]));
const read = Object.fromEntries(["1-view", "2-view"].map((r) => [`r-${r}`, "on"]));
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
const topic = (t: string) => db.value("SELECT id FROM topics WHERE title = ?", t) as number;
const settings = { name: "F", registration: "1", editMinutes: "0", linkPreviews: "1", fileTypes: "pdf" };
const signUp = (b: Browser, n: string) => b.post("/register", { username: n, email: `${n}@mail.example`, password: PW });

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  await admin.post("/admin/forums/new", { type: "forum", title: "Open", ...all });
  await admin.post("/admin/forums/new", { type: "forum", title: "Only read", ...read });
  await admin.post("/admin/forums/new", { type: "forum", title: "Team" });
  const [a, b, c] = db.all("SELECT id FROM nodes ORDER BY id").map((n) => String(n.id));
  for (const g of [1, 2]) db.put("permissions", ["node_id", "group_id"], { node_id: c, group_id: g, view: 0, topic: 0, reply: 0, moderate: 0 });
  for (const [f, t] of [[a, "Welcome"], [b, "Rules"], [c, "Secret"]]) await admin.post("/new-topic", { forum: f, title: t, body: "Text" });
  await signUp(anna, "Anna");
});
after(() => { server.close(); server.closeAllConnections(); });

test("Visitors write first, sign up, and find their text as a draft", async () => {
  const b = new Browser(), id = topic("Welcome");
  assert.match((await b.get(`/topic/${id}`)).text, /action="\/topic\/\d+\/first"/);
  assert.equal((await b.post(`/topic/${id}/first`, { body: "  ", to: "register" })).status, 422);
  assert.equal((await b.post(`/topic/${id}/first`, { body: "Hello from <b>outside</b>", to: "register" })).location, "/register");
  assert.equal(db.value("SELECT COUNT(*) FROM posts WHERE body LIKE '%outside%'"), 0);
  assert.doesNotMatch(JSON.stringify(db.all("SELECT token_hash FROM guest_texts")), new RegExp(b.jar.get("text")!));
  const r = await signUp(b, "Nina");
  assert.match(r.location, new RegExp(`^/topic/${id}[^?]*\\?draft=1#reply$`));
  assert.match((await b.get(r.location.split("#")[0])).text, /Hello from &lt;b&gt;outside&lt;\/b&gt;<\/textarea>/);
  assert.equal(db.value("SELECT body FROM drafts WHERE user_id = ?", uid("Nina")), "Hello from <b>outside</b>");
  assert.equal(db.value("SELECT COUNT(*) FROM guest_texts"), 0);
});

test("The same with an account that is already there, and a draft isn't lost", async () => {
  const b = new Browser(), id = topic("Welcome");
  await anna.post("/api/draft", { key: `topic-${id}`, body: "Started earlier" });
  const r = await b.post(`/topic/${id}/first`, { body: "Second part", to: "login" });
  const next = decodeURIComponent(r.location.split("next=")[1]);
  assert.equal((await b.post("/login", { name: "Anna", password: PW, next })).location, next);
  assert.equal(db.value("SELECT body FROM drafts WHERE user_id = ?", uid("Anna")), "Started earlier\n\nSecond part");
});

test("Not where members can't reply either, not in hidden forums, not after a day, not when it is turned off", async () => {
  const b = new Browser();
  assert.doesNotMatch((await b.get(`/topic/${topic("Rules")}`)).text, /\/first"/);
  assert.equal((await b.post(`/topic/${topic("Rules")}/first`, { body: "x", to: "register" })).status, 403);
  assert.equal((await b.post(`/topic/${topic("Secret")}/first`, { body: "x", to: "register" })).status, 404);
  await b.post(`/topic/${topic("Welcome")}/first`, { body: "Too late", to: "register" });
  db.run("UPDATE guest_texts SET created_at = ?", Date.now() - DAY - 1000);
  assert.equal((await signUp(b, "Olga")).location, "/");
  assert.equal(db.value("SELECT COUNT(*) FROM drafts WHERE user_id = ?", uid("Olga")), 0);
  for (const change of [{ guestWriting: "0" }, { guestWriting: "1", registration: "0" }]) {
    await admin.post("/admin", { ...settings, ...change });
    assert.equal((await new Browser().post(`/topic/${topic("Welcome")}/first`, { body: "x", to: "register" })).status, 403);
  }
  await admin.post("/admin", { ...settings, guestWriting: "1" });
});

test("Announcements: for groups, for places, from a date, with a look", async () => {
  const say = (text: string, more: Record<string, string>) => admin.post("/admin/announcements", { text, members: "0", days: "7", ...more });
  await say("Only home", { place: "home", tone: "good" });
  await say("Only topics", { place: "forums" });
  await say("Only team", { group: "4", tone: "bad" });
  await say("Later on", { at: new Date(Date.now() + 2 * DAY).toISOString().slice(0, 16) });
  const g = new Browser(), home = (await g.get("/")).text, inside = (await g.get(`/topic/${topic("Welcome")}`)).text;
  assert.match(home, /class="note announce good"[\s\S]*Only home/);
  assert.doesNotMatch(home, /Only topics|Only team|Later on/);
  assert.match(inside, /Only topics/);
  assert.doesNotMatch(inside, /Only home/);
  assert.doesNotMatch((await anna.get("/")).text, /Only team/);
  assert.match((await admin.get("/")).text, /class="tone-word">Important<\/p>[\s\S]*?Only team/, "in words, not only in red");
  assert.doesNotMatch(home, /class="tone-word"/);
  db.run("UPDATE announcements SET starts_at = ? WHERE text = 'Later on'", Date.now() - 1000);
  assert.match((await g.get("/")).text, /Later on/);
  assert.equal((await anna.post("/admin/announcements", { text: "x" })).status, 403);
  db.run("DELETE FROM announcements");
});

test("What new members hear about is chosen by the administrators and only counts from then on", async () => {
  const before = db.get("SELECT here_off, push_off, mail_replies FROM users WHERE id = ?", uid("Anna"));
  assert.deepEqual({ ...before }, { here_off: "", push_off: "decision", mail_replies: 1 });
  assert.equal((await anna.get("/admin/notices")).status, 403);
  await admin.post("/admin/notices", { "here:mention": "on", "mail:mentions": "on", "mail:mention": "on", "push:mention": "on" });
  await signUp(new Browser(), "Paul");
  const u = db.get("SELECT * FROM users WHERE id = ?", uid("Paul"))!;
  assert.deepEqual([u.mail_mentions, u.mail_replies, u.here_off.includes("mention"), u.here_off.includes("reply"), u.push_off.includes("reaction")], [1, 0, false, true, true]);
  assert.deepEqual({ ...db.get("SELECT here_off, push_off, mail_replies FROM users WHERE id = ?", uid("Anna")) }, { ...before });
});

test("Failed logins are noted without addresses and without names that don't exist", async () => {
  const b = new Browser();
  await b.post("/login", { name: "Anna", password: "wrong-password" });
  await b.post("/login", { name: "my-secret-password", password: "x" });
  const page = (await admin.get("/admin/log?part=logins")).text;
  assert.match(page, /Anna/);
  assert.match(page, /No such account/);
  assert.doesNotMatch(page + JSON.stringify(db.all("SELECT * FROM failed_logins")), /my-secret|127\.0\.0\.1|::1/);
  assert.equal((await anna.get("/admin/log?part=logins")).status, 403);
  assert.equal(exportUser(db.get("SELECT * FROM users WHERE id = ?", uid("Anna"))!).failed_logins.length, 1);
});

test("Texts of the interface can be changed, for full administrators only", async () => {
  const change = (key: string, text: string, language = "en") => admin.post("/admin/texts", { language, key, text, q: "x" });
  assert.equal((await anna.post("/admin/texts", { language: "en", key: "Log in", text: "x" })).status, 403);
  await change("Log in", "Come <b>in</b> & sit");
  const page = (await new Browser().get("/login")).text;
  assert.match(page, /Come &lt;b&gt;in&lt;\/b&gt; &amp; sit/);
  assert.doesNotMatch(page, /Come <b>/);
  await change("Log in", "Anmelden bitte", "de");
  const german = new Browser(); german.jar.set("lang", "de");
  assert.match((await german.get("/login")).text, /Anmelden bitte/);
  assert.equal((await change("Welcome, {0}!", "Hello")).status, 422);
  assert.equal((await change("No such text at all", "Hello")).status, 422);
  await change("Log in", "");
  assert.match((await new Browser().get("/login")).text, /<h1>Log in<\/h1>/);
  assert.match((await german.get("/login")).text, /Anmelden bitte/);
});
