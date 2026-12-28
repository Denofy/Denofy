/** The bot: its account, welcome, tour, reminder, levels, unanswered topics, and how members turn it off. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const Bot = await import("../src/bot.ts");
const { signups, login } = await import("../src/auth.ts");
const { deleteUser, exportUser } = await import("../src/privacy.ts");
const { settings } = await import("../src/settings.ts");
const { DAY, HOUR } = await import("../src/util.ts");

const PW = "a-long-test-password", admin = new Browser(), b: Record<string, Browser> = {};
const user = (n: string) => db.get("SELECT * FROM users WHERE username = ?", n)!, uid = (n: string): number => user(n).id;
const join = async (n: string) => { b[n] = new Browser(); await b[n].post("/register", { username: n, email: `${n}@x.example`, password: PW }); for (const k of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) signups.clear(k); };
/** What the bot wrote to this member, oldest first. */
const said = (n: string): string[] => db.all("SELECT m.body FROM messages m JOIN bot_members x ON x.conversation_id = m.conversation_id WHERE x.user_id = ? AND m.user_id <> ? ORDER BY m.id", uid(n), uid(n)).map((m) => m.body);
const talk = (n: string): number => db.value("SELECT conversation_id FROM bot_members WHERE user_id = ?", uid(n));
const SET = { bot: "on", name: "Robo", botWelcome: "now", botTour: "on", botWelcomeText: "Hi {name}, this is {forum}. {other}" };
let open = 0, closed = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  await admin.post("/admin/forums/new", { type: "forum", title: "Open", ...Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply"].map((r) => [`r-${r}`, "on"])) });
  await admin.post("/admin/forums/new", { type: "forum", title: "Read only", "r-2-view": "on", "r-2-topic": "on" });
  [open, closed] = db.all("SELECT id FROM nodes ORDER BY id").map((n) => n.id);
  await join("Early");
});
after(() => { server.close(); server.closeAllConnections(); });

test("Off at first, and only administrators set it up", async () => {
  Bot.work();
  assert.equal(db.value("SELECT COUNT(*) FROM users WHERE is_bot = 1"), 0);
  assert.equal(db.value("SELECT COUNT(*) FROM messages"), 0);
  assert.equal((await b.Early.get("/admin/bot")).status, 403);
  assert.equal((await b.Early.post("/admin/bot", SET)).status, 403);
  assert.equal((await admin.post("/admin/bot", { ...SET, name: "Early" })).status, 422, "A name somebody has");
  assert.equal((await admin.post("/admin/bot", SET)).status, 303);
  const robo = user("Robo");
  assert.equal(robo.is_bot, 1);
  assert.ok((await login("Robo", robo.pass_hash, "9.9.9.9")).error, "Nobody logs in as the bot");
  assert.match((await b.Early.get(`/member/${robo.id}`)).text, /tag bot/);
  assert.doesNotMatch((await b.Early.get("/members")).text, /Robo/, "Not counted as a member");
});

test("New members are welcomed once, others are left alone", async () => {
  await join("Anna");
  assert.equal(said("Anna").length, 1);
  assert.match(said("Anna")[0], /^Hi Anna, this is .+\. \{other\}\n\n/);
  Bot.work(); Bot.work();
  assert.equal(said("Anna").length, 1);
  assert.equal(db.value("SELECT COUNT(*) FROM bot_members WHERE user_id = ?", uid("Early")), 0, "Whoever was here before gets nothing");
  const page = (await b.Anna.get(`/messages/${talk("Anna")}`)).text;
  assert.match(page, /tag bot[\s\S]*Start the tour/);
  assert.equal((await b.Early.get(`/messages/${talk("Anna")}`)).status, 404);
  assert.equal((await b.Early.post(`/messages/${talk("Anna")}/tour`)).status, 404);
});

test("The tour goes on when a step worked", async () => {
  const at = `/messages/${talk("Anna")}`, send = async (body: string) => { await b.Anna.post(at, { body }); return said("Anna").at(-1)!; };
  await b.Anna.post(`${at}/tour`);
  assert.match(said("Anna").at(-1)!, /1 of 3/);
  assert.match(await send("no idea"), /Not quite yet[\s\S]*1 of 3/);
  assert.match(await send("> Hi Anna\n\nHello"), /2 of 3/);
  assert.match(await send("Hey @Robo"), /3 of 3/);
  assert.match(await send("This is **bold**"), /whole tour/);
  assert.match(await send("What is the weather?"), /I'm a program/);
  const n = said("Anna").length; await send("Hello?");
  assert.equal(said("Anna").length, n, "Explained once, not after every message");
  assert.match(await send("Tour"), /1 of 3/);
  assert.match(await send("stop"), /tour is over/);
});

test("After the first post, reminder, and levels", async () => {
  await admin.post("/admin/bot", { ...SET, botWelcome: "post", botReminder: "7", botLevel: "on" });
  await join("Ben"); await join("Cara");
  Bot.work();
  assert.deepEqual([said("Ben").length, said("Cara").length], [0, 0]);
  F.createTopic(open, uid("Ben"), "My first topic", "Text"); Bot.work();
  assert.equal(said("Ben").length, 1);
  Bot.work(Date.now() + 8 * DAY); Bot.work(Date.now() + 8 * DAY);
  assert.deepEqual([said("Ben").length, said("Cara").length], [1, 1]);
  assert.match(said("Cara")[0], /Hello Cara, you have been a member/);
  const level = (n: number) => { db.run("UPDATE users SET trust_fixed = ?, last_seen_at = ? WHERE id = ?", n, Date.now(), uid("Ben")); Bot.work(); return said("Ben").length; };
  assert.equal(level(0), 1);
  assert.equal(level(1), 2); assert.match(said("Ben")[1], /Congratulations, Ben! You have reached the level “Member”/);
  assert.equal(level(1), 2); assert.equal(level(0), 2); assert.equal(level(1), 2, "Lost and back again is nothing new"); assert.equal(level(2), 3);
});

test("A topic without an answer gets one reply and still counts as unanswered", async () => {
  await admin.post("/admin/bot", { ...SET, botUnanswered: "24" });
  const t = F.createTopic(open, uid("Ben"), "Nobody knows", "Text"), other = F.createTopic(closed, uid("Ben"), "No replies here", "Text"), team = F.createTopic(open, uid("Boss"), "From the team", "Text");
  Bot.work(); assert.equal(db.value("SELECT reply_count FROM topics WHERE id = ?", t), 0, "Not yet");
  Bot.work(Date.now() + 25 * HOUR); Bot.work(Date.now() + 25 * HOUR);
  assert.deepEqual([t, other, team].map((id) => db.value("SELECT reply_count FROM topics WHERE id = ?", id)), [1, 0, 0]);
  assert.match((await b.Anna.get("/unanswered")).text, /Nobody knows/);
  assert.match((await b.Anna.get(`/topic/${t}`)).text, /tag bot/);
  F.createReply(db.get("SELECT * FROM topics WHERE id = ?", t)!, uid("Anna"), "I do");
  assert.doesNotMatch((await b.Anna.get("/unanswered")).text, /Nobody knows/);
});

test("Members turn it off, and what it knows is part of their data", async () => {
  await admin.post("/admin/bot", { ...SET, botReminder: "3" });
  await join("Dora");
  assert.match((await b.Dora.get("/account/notifications")).text, /here-bot/);
  await b.Dora.post("/account/notifications", { all: "1" });
  Bot.work(Date.now() + 4 * DAY);
  assert.equal(said("Dora").length, 1, "Only the welcome from before");
  assert.equal((exportUser(user("Anna")) as any).from_the_bot[0].welcomed, true);
  const id = uid("Anna"); await deleteUser(user("Anna"), false);
  assert.equal(db.value("SELECT COUNT(*) FROM bot_members WHERE user_id = ?", id), 0);
  await admin.post("/admin/bot", { ...SET, bot: "" , name: "Robo2" });
  assert.equal(settings().bot, "1");
  await admin.post("/admin/bot", { name: "Robo2" });
  await join("Emil");
  assert.equal(db.value("SELECT COUNT(*) FROM bot_members WHERE user_id = ?", uid("Emil")), 0);
  assert.equal(db.value("SELECT COUNT(*) FROM users WHERE is_bot = 1"), 1);
});
