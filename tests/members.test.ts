/** Names, privacy, choices for notifications, the card at names, filters for topics. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Browser, listen } from "./browser.ts";
import { FakeSmtp } from "./smtp-server.ts";

const smtp = new FakeSmtp();
await smtp.start();
Object.assign(process.env, { GUEST_LIMIT: "0", SMTP_URL: `smtp://127.0.0.1:${smtp.port}`, MAIL_FROM: "forum@forum.example", BASE_URL: "http://forum.example" });
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const { flush } = await import("../src/mail.ts");
const { queueDigests } = await import("../src/mails.ts");
const { migrations } = await import("../src/import/old-migrations.ts");
const { Access } = await import("../src/access.ts");
const { signups } = await import("../src/auth.ts");
const F = await import("../src/forum.ts");
const C = await import("../src/community.ts");
const N = await import("../src/names.ts");
const { KINDS } = await import("../src/notices.ts");
const { saveSettings, settings } = await import("../src/settings.ts");
const { levelAt, levelsOf } = await import("../src/levels.ts");
const { exportUser } = await import("../src/privacy.ts");

const PW = "a-long-test-password", MIN = 60_000, DAY = 86_400_000;
const guest = new Browser(), b: Record<string, Browser> = {}, id: Record<string, number> = {};
const user = (n: string) => db.get("SELECT * FROM users WHERE id = ?", id[n])!;
const access = (n: string) => new Access(user(n));
async function digest(n: string) { queueDigests(Date.now() + 5 * MIN); smtp.inbox = []; await flush(); return smtp.inbox.filter((m) => m.to === user(n).email).map((m) => m.text).join("\n"); }
let forum = 0, oak = 0, first = 0;
const topicOf = (n: string, title: string, body = "Some text") => F.createTopic(forum, id[n], title, body);
const reply = (topic: number, n: string, body: string) => F.createReply(db.get("SELECT * FROM topics WHERE id = ?", topic)!, id[n], body);

before(async () => {
  await listen(server);
  for (const n of ["Boss", "Mod", "Anna", "Ben", "Cleo", "Dora"]) {
    b[n] = new Browser();
    await b[n].post(n === "Boss" ? "/setup" : "/register", { username: n, email: `${n.toLowerCase()}@mail.example`, password: PW });
    id[n] = db.value("SELECT id FROM users WHERE username = ?", n); signups.clear("127.0.0.1");
  }
  db.run("UPDATE users SET email_verified_at = 1");
  db.run("UPDATE users SET group_id = 3 WHERE id = ?", id.Mod);
  await flush();
  const all = Object.fromEntries([1, 2, 3].flatMap((g) => ["view", "topic", "reply"].map((r) => [`r-${g}-${r}`, "on"])));
  await b.Boss.post("/admin/forums/new", { type: "forum", title: "Wood", ...all, "r-3-moderate": "on" });
  forum = db.value("SELECT id FROM nodes");
  await b.Anna.post("/new-topic", { forum: String(forum), title: "Oak or beech", body: "What do you think?" });
  oak = db.value("SELECT id FROM topics"); first = db.value("SELECT id FROM posts");
});
after(() => { server.close(); server.closeAllConnections(); smtp.server.close(); });

test("Updating keeps every choice about emails", () => {
  const d = new DatabaseSync(":memory:");
  for (const sql of migrations.slice(0, 14)) d.exec(sql);
  const add = d.prepare("INSERT INTO users (username, username_key, email, pass_hash, created_at, last_seen_at, mail_mentions, mail_replies, mail_messages, mail_topics, mail_weekly) VALUES (?1, ?1, ?1, 'x', 1, 1, ?, ?, ?, ?, ?)");
  add.run("on", 1, 1, 1, 1, 1); add.run("off", 0, 0, 0, 0, 0); add.run("some", 0, 1, 0, 1, 0);
  d.exec(migrations[14]);
  const of = (n: string) => { const u = d.prepare("SELECT * FROM users WHERE username = ?").get(n) as any; return KINDS.filter((k) => k.mail && u[`mail_${k.mail}`]).map((k) => k.key).join(" "); };
  assert.equal(of("on"), "mention reply solution topic message reminder group");
  assert.equal(of("off"), "");
  assert.equal(of("some"), "reply topic");
  assert.deepEqual({ ...d.prepare("SELECT here_off, push_off, see_profile, see_online, may_write FROM users LIMIT 1").get() }, { here_off: "", push_off: "decision", see_profile: "all", see_online: "all", may_write: "members" });
});

test("Every kind of notification can be chosen for the site, emails and devices", async () => {
  const page = (await b.Anna.get("/account/notifications")).text;
  for (const k of KINDS.filter((k) => !k.team)) { assert.equal(page.includes(`name="here-${k.key}"`), k.here !== false); assert.equal(page.includes(`name="push-${k.key}"`), !k.whole); if (k.mail) assert.ok(page.includes(`name="${k.mail}"`)); }
  assert.equal((await guest.get("/account/notifications")).status, 303);
  assert.equal((await guest.post("/account/notifications", { all: "1" })).status, 303);

  // Only by email: not on the site, not on the device
  await b.Anna.post("/account/notifications", { all: "1", replies: "on", "here-mention": "on", "push-message": "on" });
  reply(oak, "Ben", "Oak, no doubt");
  assert.equal(F.unreadNotices(access("Anna")), 0);
  assert.ok(!(await b.Anna.get("/notifications")).text.includes("Oak or beech"));
  assert.deepEqual(F.newsToPush(access("Anna")), []);
  assert.match(await digest("Anna"), /Oak or beech/);

  // Only on the site
  reply(oak, "Ben", "What does @Anna say?");
  assert.equal(F.unreadNotices(access("Anna")), 1);
  assert.deepEqual(F.newsToPush(access("Anna")), []);
  assert.equal(await digest("Anna"), "");

  // Nowhere: nothing is stored
  const count = () => db.value("SELECT COUNT(*) FROM notifications WHERE user_id = ?", id.Anna), before = count();
  F.react(db.get("SELECT * FROM posts WHERE id = ?", first)!, id.Ben, "like");
  assert.equal(count(), before);

  // Only on the device
  await b.Anna.post("/account/notifications", { all: "1", "push-reply": "on" });
  reply(oak, "Cleo", "Beech");
  assert.deepEqual(F.newsToPush(access("Anna")).map((x) => x.type), ["reply"]);
  assert.match((await b.Anna.get("/api/news")).text, /Oak or beech/);

  // Badges and groups go through alerts
  C.alert(id.Anna, () => "A badge for you", "/badges", "badge");
  assert.equal(db.value("SELECT COUNT(*) FROM alerts WHERE user_id = ? AND kind = 'badge'", id.Anna), 0);
  await b.Anna.post("/account/notifications", { all: "1", badges: "on" });
  C.alert(id.Anna, () => "Another badge for you", "/badges", "badge");
  assert.ok(!(await b.Anna.get("/notifications")).text.includes("Another badge"));
  assert.match(await digest("Anna"), /Another badge/);
});

test("An old form only changes emails, and one click still turns all of them off", async () => {
  await b.Anna.post("/account/notifications", { all: "1", "here-reply": "on", "push-reply": "on", replies: "on", badges: "on" });
  const off = user("Anna").here_off;
  await b.Anna.post("/account/notifications", { mentions: "on", weekly: "on" });
  assert.equal(user("Anna").here_off, off);
  assert.deepEqual([user("Anna").mail_mentions, user("Anna").mail_replies, user("Anna").mail_weekly], [1, 0, 1]);
  await b.Anna.post("/account/notifications", { all: "1", ...Object.fromEntries(KINDS.flatMap((k) => [[k.mail ?? "x", "on"], [`here-${k.key}`, "on"], [`push-${k.key}`, "on"]])), weekly: "on" });
  // An unread one that was never shown doesn't keep the next one quiet once it should be shown
  db.run("UPDATE notifications SET read_at = 1 WHERE user_id = ?", id.Anna);
  db.run("UPDATE notifications SET read_at = NULL, hidden = 1, mailed_at = 1, created_at = 1 WHERE id = ?", db.value("SELECT MAX(id) FROM notifications WHERE user_id = ? AND type = 'reply'", id.Anna));
  await b.Anna.post("/account/notifications", { all: "1", ...Object.fromEntries(KINDS.flatMap((k) => [[k.mail ?? "x", "on"], [`here-${k.key}`, "on"]])), weekly: "on" });
  reply(oak, "Ben", "One more reply");
  assert.equal(F.unreadNotices(access("Anna")), 1);
  const link = /http:\/\/forum\.example(\/unsubscribe\/[\w-]+)/.exec(await digest("Anna"))![1];
  assert.equal((await guest.post(link, { "List-Unsubscribe": "One-Click" }, { origin: "https://mail.example" })).status, 303);
  const u = user("Anna");
  assert.deepEqual(KINDS.filter((k) => k.mail && u[`mail_${k.mail}`]), []); assert.equal(u.mail_weekly, 0);
  assert.equal(u.here_off, "", "the site isn't part of it");
});

test("Members can only change their name if the administrators allow it", async () => {
  assert.match((await b.Ben.get("/account/name")).text, /Members can't change their name here themselves/);
  assert.equal((await b.Ben.post("/account/name", { username: "Benno", current: PW })).status, 403);
  saveSettings({ nameChange: "1", nameWait: "90", nameShow: "365" });
  assert.equal((await guest.post("/account/name", { username: "Benno" })).status, 303);
  const fails = async (username: string, text: RegExp, current = PW) => { const r = await b.Ben.post("/account/name", { username, current }); assert.equal(r.status, 422); assert.match(r.text, text); };
  await fails("Benno", /password/i, "wrong password");
  await fails("Be", /3 to 24 characters/);
  await fails("<b>Ben</b>", /3 to 24 characters/);
  await fails("anna", /already taken/);
  await b.Boss.post("/admin/rules", { kind: "name", pattern: "*support*", action: "refuse" });
  await fails("Support-Ben", /This name is reserved/);
  await fails("Ben", /already your name/);
  assert.equal(user("Ben").username, "Ben");
  assert.equal((await b.Ben.post("/account/name", { username: "Benno", current: PW })).status, 303);
  assert.equal(user("Ben").username, "Benno");
  await fails("Benni", /not long ago/);
  assert.equal(db.value("SELECT target FROM mod_log WHERE action = 'Name changed'"), "Ben → Benno");
  smtp.inbox = []; await flush();
  assert.match(smtp.inbox[0].text, /changed from Ben to Benno/);
});

test("Old names stay reserved and lead to the member", async () => {
  assert.match((await guest.get(`/member/${id.Ben}`)).text, /Formerly Ben/);
  const x = new Browser(); signups.clear("127.0.0.1");
  assert.match((await x.post("/register", { username: "BEN", email: "fake@mail.example", password: PW })).text, /already taken/);
  assert.match((await b.Cleo.post("/account/name", { username: "ben", current: PW })).text, /already taken/);
  assert.equal((await x.post("/login", { name: "Ben", password: PW })).status, 303, "browsers have the old name saved");
  reply(oak, "Cleo", "I agree with @Ben");
  assert.ok(db.get("SELECT 1 FROM notifications WHERE user_id = ? AND type = 'mention'", id.Ben));
  assert.match(db.value("SELECT html FROM posts ORDER BY id DESC LIMIT 1"), new RegExp(`/member/${id.Ben}">@Benno`));
  const later = Date.now() + 366 * DAY;
  assert.deepEqual(N.formerNames(user("Ben"), later), []);
  assert.equal(N.nextChange(user("Ben"), later), 0);
  saveSettings({ nameShow: "0" });
  assert.ok(!(await guest.get(`/member/${id.Ben}`)).text.includes("Formerly"));
  assert.match((await b.Mod.get(`/member/${id.Ben}`)).text, /Formerly Ben/, "the team sees it");
  saveSettings({ nameShow: "365" });
});

test("Administrators rename, too, and can give a name free", async () => {
  for (const who of [guest, b.Anna, b.Mod]) {
    assert.notEqual((await who.get(`/admin/members/${id.Cleo}/name`)).status, 200);
    await who.post(`/admin/members/${id.Cleo}/name`, { username: "Hacked" });
    await who.post(`/admin/members/${id.Ben}/name/1/release`);
  }
  assert.equal(user("Cleo").username, "Cleo"); assert.equal(N.oldNames(id.Ben).length, 1);
  assert.equal((await b.Boss.post(`/admin/members/${id.Cleo}/name`, { username: "Benno" })).status, 422);
  assert.equal((await b.Boss.post(`/admin/members/${id.Cleo}/name`, { username: "Clea" })).status, 303);
  assert.match((await b.Cleo.get("/notifications")).text, /changed your name from Cleo to Clea/);
  assert.equal(N.nextChange(user("Cleo")), 0, "doesn't use up the member's own change");
  // back and forth: one click forgets the name completely
  for (const n of ["Cleo", "Clea"]) await b.Boss.post(`/admin/members/${id.Cleo}/name`, { username: n });
  const row = N.oldNames(id.Cleo).find((o) => o.name === "Cleo")!;
  assert.equal((await b.Boss.post(`/admin/members/${id.Ben}/name/${row.id}/release`)).status, 404, "belongs to somebody else");
  assert.equal((await b.Boss.post(`/admin/members/${id.Cleo}/name/${row.id}/release`)).status, 303);
  assert.ok(!N.oldNames(id.Cleo).some((o) => o.name === "Cleo"));
  assert.equal(F.lookupUser("Cleo"), undefined);
});

const see = (n: string, o: Record<string, string>) => b[n].post("/account/privacy", { see_profile: "all", see_online: "all", may_write: "members", ...o });
async function apiKey(who: Browser): Promise<string> {
  const r = await who.send("POST", "/account/keys", Buffer.from(`name=x&current=${encodeURIComponent(PW)}&scope=read&scopes=read&days=30`), { "content-type": "application/x-www-form-urlencoded" });
  return /dnf_[\w-]+/.exec(r.text)?.[0] ?? "";
}

test("Profile details are only there for the chosen people, on every way in", async () => {
  db.run("UPDATE users SET location = 'Leipzig-Plagwitz', bio = 'Secret hobby: owls', cover_at = 5 WHERE id = ?", id.Dora);
  await b.Dora.post("/watch", { kind: "member", ref: String(id.Anna), level: "1" });
  topicOf("Dora", "Lime wood");
  const key = await apiKey(b.Ben);
  const ways = async (who: Browser) => [(await who.get(`/member/${id.Dora}`)).text, (await who.get(`/member/${id.Dora}/card`)).text, (await who.get("/members")).text, (await who.get("/feed")).text, (await who.get(`/topic/${db.value("SELECT MAX(id) FROM topics")}`)).text].join();
  const shows = async (who: Browser) => /Plagwitz|owls|<dt>Reactions/.test(await ways(who));
  const table: [string, string[]][] = [["all", ["guest", "Ben", "Anna", "Mod", "Boss", "Dora"]], ["members", ["Ben", "Anna", "Mod", "Boss", "Dora"]], ["follow", ["Anna", "Mod", "Boss", "Dora"]], ["nobody", ["Mod", "Boss", "Dora"]]];
  for (const [choice, may] of table) {
    await see("Dora", { see_profile: choice });
    for (const n of ["guest", "Ben", "Anna", "Mod", "Boss", "Dora"]) {
      const who = n === "guest" ? guest : b[n];
      assert.equal(await shows(who), may.includes(n), `${choice} for ${n}`);
      if (!may.includes(n)) assert.equal((await who.get(`/cover/${id.Dora}`)).status, 404);
      assert.equal((await ways(who)).includes(`/cover/${id.Dora}`), may.includes(n), `cover, ${choice} for ${n}`);
      const topic = (await who.get(`/topic/${db.value("SELECT MAX(id) FROM topics")}`)).text;
      assert.deepEqual([/<img class="cover"/.test(topic), /<dt>Replies/.test(topic)], [may.includes(n), may.includes(n)], `beside the post, ${choice} for ${n}`);
    }
    assert.ok(key, "the key for the API");
    const r = await new Browser().send("GET", `/api/v1/members/${id.Dora}`, undefined, { authorization: `Bearer ${key}` });
    assert.equal(r.status, 200); assert.equal(/Plagwitz|owls/.test(r.text), may.includes("Ben"), `API, ${choice}`);
  }
  await see("Dora", { see_profile: "everything'; DROP TABLE users" });
  assert.equal(user("Dora").see_profile, "nobody", "unknown choices change nothing");
  await see("Dora", {});
});

test("Levels: XP for posts, topics, reactions and solutions, a switch, and hidden with the profile", async () => {
  assert.deepEqual([0, 99, 100, 299, 300, 600].map((xp) => levelAt(xp).level), [1, 1, 2, 2, 3, 4]); assert.deepEqual(levelAt(150), { level: 2, xp: 150, from: 100, next: 300 });
  const xp = () => levelsOf([{ id: id.Dora, post_count: user("Dora").post_count }]).get(id.Dora)!.xp, before = xp();
  const own = topicOf("Dora", "Level up"); assert.equal(xp(), before + 20, "a post and a topic");
  const first = db.value("SELECT first_post_id FROM topics WHERE id = ?", own);
  await b.Ben.post(`/post/${first}/react`, { type: "thanks" }); assert.equal(xp(), before + 25);
  await b.Ben.post(`/post/${first}/react`, { type: "thanks" }); assert.equal(xp(), before + 20, "taken back");
  const reply = async (topic: number) => { await b.Dora.post(`/topic/${topic}/reply`, { body: "Try it like this, that should do." }); return db.value("SELECT MAX(id) FROM posts WHERE user_id = ?", id.Dora) as number; };
  const mine = await reply(own); await b.Dora.post(`/post/${mine}/solution`); assert.equal(xp(), before + 30, "solving one's own topic brings nothing");
  const other = topicOf("Ben", "Who can help me"), help = await reply(other); assert.equal(xp(), before + 40);
  await b.Ben.post(`/post/${help}/solution`); assert.equal(db.value("SELECT solution_id FROM topics WHERE id = ?", other), help); assert.equal(xp(), before + 90);
  const ways = [`/topic/${other}`, `/member/${id.Dora}`, `/member/${id.Dora}/card`], bar = new RegExp(`<div class="level"[^>]*><b>Level ${levelAt(xp()).level}</b>`);
  const shown = async (who: Browser) => Promise.all(ways.map(async (w) => bar.test((await who.get(w)).text)));
  assert.deepEqual(await shown(guest), [true, true, true]);
  await see("Dora", { see_profile: "nobody" }); assert.deepEqual((await shown(guest)).slice(1), [false, false]); assert.equal(((await guest.get(ways[0])).text.match(/class="level"/g) ?? []).length, 1, "only the one of Ben"); await see("Dora", {});
  assert.equal((await b.Ben.post("/admin/levels", {})).status, 403);
  const values = { xpPost: "10", xpTopic: "10", xpReaction: "5", xpSolution: "50" };
  await b.Boss.post("/admin/levels", values);
  for (const w of ways) assert.doesNotMatch((await guest.get(w)).text, /class="level"/, `off on ${w}`);
  await b.Boss.post("/admin/levels", { ...values, levels: "on", xpPost: "0", xpTopic: "99999", xpReaction: "-4" });
  assert.deepEqual([settings().xpPost, settings().xpTopic, settings().xpReaction], ["0", "1000", "0"]);
  await b.Boss.post("/admin/levels", { ...values, levels: "on" }); assert.equal(xp(), before + 90);
});

test("Beside a post stand the posts, replies and first day of its author", async () => {
  const topic = topicOf("Dora", "Numbers at the side");
  await b.Dora.post(`/topic/${topic}/reply`, { body: "One reply of my own." });
  const count = (sql: string) => db.value(`SELECT COUNT(*) FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.user_id = ? AND p.deleted_at IS NULL AND t.deleted_at IS NULL${sql}`, id.Dora);
  const page = (await guest.get(`/topic/${topic}`)).text, replies = count(" AND p.id <> t.first_post_id");
  assert.ok(replies > 0);
  assert.match(page, new RegExp(`<dl class="ustats"><div><dt>Posts</dt><dd>${count("")}</dd></div><div><dt>Replies</dt><dd>${replies}</dd></div><div><dt>Joined</dt>`));
});

test("The profile lists the latest posts as plain text, with forum, reactions and what else there is", async () => {
  const topic = topicOf("Dora", "Marks & signs"), post = db.value("SELECT first_post_id FROM topics WHERE id = ?", topic);
  await b.Dora.post(`/post/${post}/edit`, { title: "Marks & signs", body: "Some **bold** words, <b>really</b>.\n\n::: spoiler\nThe butler did it\n:::" });
  await b.Ben.post(`/post/${post}/react`, { type: "thanks" });
  const page = (await guest.get(`/member/${id.Dora}`)).text, item = new RegExp(`<li><h3><a href="/post/${post}">[\\s\\S]*?</li>`).exec(page)?.[0] ?? "";
  assert.match(item, /Some bold words, &lt;b&gt;really&lt;\/b&gt;\./); assert.doesNotMatch(page, /butler|\*\*bold/);
  assert.match(item, /class="in [^>]*href="\/forum\//); assert.match(item, /1 reaction</); assert.match(item, /Started /);
  assert.match(page, new RegExp(`<dt>Topics</dt><dd>${db.value("SELECT COUNT(*) FROM topics WHERE user_id = ? AND deleted_at IS NULL", id.Dora)}</dd>`));
  assert.match(page, /href="\/search\?author=Dora&amp;sort=new"/);
});

test("Being online is only visible to the chosen people", async () => {
  await b.Dora.get("/"); db.run("UPDATE users SET last_seen_at = ? WHERE id = ?", Date.now(), id.Dora);
  const online = async (who: Browser) => /class="[^"]*online[\s\S]*?Dora/.test((await who.get("/")).text);
  const topic = Number(/\/topic\/(\d+)/.exec((await b.Dora.post("/new-topic", { forum: String(db.value("SELECT id FROM nodes WHERE type = 'forum' AND private_topics = 0 AND parent_id IS NULL LIMIT 1")), title: "Who is there", body: "Text" })).location)?.[1]);
  const dot = async (who: Browser) => /class="here"/.test((await who.get(`/topic/${topic}`)).text);
  const seen = async (who: Browser) => /last seen/i.test((await who.get(`/member/${id.Dora}/card`)).text) || /last seen|class="here"/i.test((await who.get(`/member/${id.Dora}`)).text);
  assert.ok(await online(b.Ben), "the list is there at all");
  for (const [choice, may] of [["all", ["guest", "Ben", "Anna", "Mod"]], ["members", ["Ben", "Anna", "Mod"]], ["follow", ["Anna", "Mod"]], ["nobody", ["Mod"]]] as [string, string[]][]) {
    await see("Dora", { see_online: choice });
    for (const n of ["guest", "Ben", "Anna", "Mod"]) {
      const who = n === "guest" ? guest : b[n];
      assert.equal(await seen(who), may.includes(n), `last seen, ${choice} for ${n}`);
      if (await online(who)) assert.ok(may.includes(n), `online, ${choice} for ${n}`);
      assert.equal(await dot(who), may.includes(n), `dot beside a post, ${choice} for ${n}`);
    }
  }
  await see("Dora", {});
});

test("Private messages only from the chosen people, answers always", async () => {
  const write = async (n: string, to = "Dora") => (await b[n].post("/messages/new", { to, title: "Hello there", body: "A message" })).status;
  await see("Dora", { may_write: "follow" });
  assert.equal(await write("Ben"), 422);
  assert.equal(await write("Ben", "Anna, Dora"), 422, "not through a conversation of several either");
  assert.equal(await write("Anna"), 303);
  await see("Dora", { may_write: "nobody" });
  assert.equal(await write("Anna"), 422);
  assert.equal(await write("Mod"), 303);
  assert.ok(!(await b.Ben.get(`/member/${id.Dora}/card`)).text.includes("/messages/new"));
  assert.equal((await b.Dora.post("/messages/new", { to: "Benno", title: "My question", body: "Can you help?" })).status, 303);
  const talk = db.value("SELECT MAX(id) FROM conversations");
  assert.equal((await b.Ben.post(`/messages/${talk}`, { body: "Of course" })).status, 303, "who was asked can answer");
  await see("Dora", {});
});

test("The card is a piece of a page with the right buttons", async () => {
  const card = await b.Anna.get(`/member/${id.Dora}/card`);
  assert.match(card.text, /Send message/); assert.match(card.text, /name="kind" value="member"/); assert.equal(card.headers["cache-control"], "private, no-store");
  assert.ok(!card.text.includes("<html"));
  assert.match(card.text, new RegExp(`class="cover" src="/cover/${id.Dora}\\?v=5"`));
  assert.match((await b.Anna.get(`/member/${id.Ben}/card`)).text, /class="cover none"/);
  assert.ok(!(await guest.get(`/member/${id.Dora}/card`)).text.includes("<form"));
  assert.ok(!(await b.Dora.get(`/member/${id.Dora}/card`)).text.includes("<form"), "nobody follows themselves");
  assert.equal((await guest.get("/member/999/card")).status, 404);
  const r = await guest.send("GET", `/member/${id.Dora}/card`, undefined, { "sec-fetch-mode": "navigate" });
  assert.equal(r.status, 303); assert.match(r.location, /^\/member\/\d+-dora$/);
  assert.equal((await guest.get("/static/card.js")).status, 200);
});

test("Topics of a forum can be filtered and sorted", async () => {
  const t = Object.fromEntries(["Alder", "Birch", "Cherry", "Douglas fir"].map((x) => { topicOf("Anna", x); return [x, db.value("SELECT MAX(id) FROM topics") as number]; }));
  reply(t.Birch, "Ben", "Yes"); reply(t.Birch, "Ben", "And no");
  db.run("UPDATE topics SET solution_id = last_post_id WHERE id = ?", t.Birch);
  db.run("UPDATE topics SET last_post_at = ? WHERE id = ?", Date.now() - 40 * DAY, t.Cherry);
  db.run("UPDATE topics SET pinned = 1 WHERE id = ?", t.Alder);
  const page = async (q: string, who = guest) => (await who.get(`/forum/${forum}?${q}`)).text;
  const titles = async (q: string, who = guest) => { const x = await page(q, who); return ["Oak or beech", "Lime wood", ...Object.keys(t)].map((n) => [n, x.indexOf(`>${n}<`)] as const).filter(([, i]) => i > 0).sort((p, q) => p[1] - q[1]).map(([n]) => n); };
  assert.ok(!(await titles("since=30")).includes("Cherry")); assert.ok((await titles("since=90")).includes("Cherry"));
  assert.deepEqual(await titles("author=dora"), ["Lime wood"]);
  assert.deepEqual(await titles("state=solved"), ["Birch"]);
  assert.ok(!(await titles("state=unanswered")).includes("Birch"));
  assert.ok(!(await titles("state=unsolved")).includes("Birch"));
  assert.equal((await titles("order=new"))[0], "Douglas fir", "pinned topics don't get in the way of an order");
  assert.equal((await titles("state=unanswered"))[0], "Alder");
  assert.deepEqual(await titles("author=anna&state=solved&since=7&order=replies"), ["Birch"]);
  // Old names work, unknown ones explain themselves
  await b.Boss.post(`/admin/members/${id.Dora}/name`, { username: "Dorothea" });
  assert.deepEqual(await titles("author=Dora"), ["Lime wood"]);
  assert.match(await page("author=Nobody99"), /There is no member “Nobody99”/);
  assert.match(await page("author=%3Cscript%3Ealert(1)"), /&lt;script&gt;/);
  assert.equal((await guest.get(`/forum/${forum}?since=1%27%20OR%201&state=x&order=id;--`)).status, 200);
  // Chips, search engines, labels
  const one = await page("state=solved&order=new");
  assert.match(one, /noindex/); assert.match(one, new RegExp(`href="/forum/${forum}[^"]*\\?order=new"`)); assert.match(one, new RegExp(`href="/forum/${forum}[^"]*\\?state=solved"`));
  assert.ok(!/noindex/.test((await guest.get(`/forum/${forum}`)).text));
  const label = db.run("INSERT INTO labels (name, color) VALUES ('Guide', 2)").id;
  db.run("INSERT INTO topic_labels (topic_id, label_id) VALUES (?, ?)", t.Birch, label);
  assert.deepEqual(await titles(`label=${label}&state=solved`), ["Birch"]); assert.deepEqual(await titles(`label=${label}&state=unanswered`), []);
  assert.match(await page(`label=${label}&state=solved`), new RegExp(`name="label" value="${label}"`));
  // Pages keep the filter; hidden and deleted topics stay out
  for (let i = 0; i < 60; i++) topicOf("Anna", `Many ${i}`);
  assert.match(await page("author=anna&order=new"), /author=anna[^"]*order=new[^"]*page=2/);
  db.run("UPDATE topics SET deleted_at = 1 WHERE id = ?", t.Birch);
  assert.deepEqual(await titles("state=solved"), []);
  db.run("UPDATE permissions SET view = 0 WHERE group_id = 1");
  assert.notEqual((await guest.get(`/forum/${forum}?state=solved`)).status, 200);
});

test("Export and deletion include all of it", async () => {
  const x = exportUser(user("Ben")) as any;
  assert.deepEqual(x.earlier_names.map((o: any) => [o.name, o.changed_by]), [["Ben", "me"]]);
  assert.equal(x.account.who_may_write, "members"); assert.equal(typeof x.account.email_notifications.badges, "boolean");
  const { deleteUser } = await import("../src/privacy.ts");
  await deleteUser(user("Ben"), false);
  assert.equal(db.value("SELECT COUNT(*) FROM old_names WHERE user_id = ?", id.Ben), 0);
  assert.equal(db.value("SELECT COUNT(*) FROM mod_log WHERE target LIKE '%Benno%'"), 0);
  assert.equal(F.lookupUser("Ben"), undefined);
  assert.equal((await guest.get(`/member/${id.Ben}/card`)).status, 404);
});

test("The page of all members sorts, searches and filters, and tells only what each member shows", async () => {
  const names = (html: string) => [...(html.split('class="people crew"')[1] ?? "").split("</ul>")[0].matchAll(/<a class="user[^"]*" href="[^"]*">([^<]+)</g)].map((m) => m[1]);
  const page = async (who: Browser, query = "") => (await who.get(`/members${query}`)).text, list = async (who: Browser, query = "") => names(await page(who, query));
  const name = (n: string): string => user(n).username, dora = name("Dora"), now = Date.now(), before = db.all("SELECT id, last_seen_at FROM users");
  const place = (n: string, t: number) => db.run("UPDATE users SET last_seen_at = ? WHERE id = ?", t, id[n]);
  await see("Dora", {}); db.run("UPDATE users SET last_seen_at = ?", now - 5 * DAY); db.run("UPDATE users SET location = 'Leipzig-Plagwitz' WHERE id = ?", id.Dora); place("Dora", now);

  // Online, the last visit and its order
  assert.ok((await list(guest, "?show=online")).includes(dora)); assert.equal((await list(guest, "?sort=active"))[0], dora);
  assert.match(await page(guest), /class="here"/); assert.match(await page(guest, "?sort=active"), /Last seen/);
  await see("Dora", { see_online: "nobody" }); place("Dora", now);
  assert.ok(!(await list(guest, "?show=online")).includes(dora)); assert.equal((await list(guest, "?sort=active")).at(-1), dora, "comes last, whenever it was");
  assert.doesNotMatch(await page(guest, `?name=${encodeURIComponent(dora)}&sort=active`), /class="here"|Last seen/);
  assert.ok((await list(b.Mod, "?show=online")).includes(dora), "the team sees it");
  await see("Dora", {});

  // Groups are part of the profile
  const club = Number(db.run("INSERT INTO groups (name, joining) VALUES ('Whittlers', 'open')").id), closed = Number(db.run("INSERT INTO groups (name, joining) VALUES ('Hush', 'closed')").id);
  for (const g of [club, closed]) db.run("INSERT INTO user_groups (user_id, group_id, auto, created_at) VALUES (?, ?, 0, ?)", id.Dora, g, now);
  assert.deepEqual(await list(guest, `?group=${club}`), [dora]); assert.doesNotMatch(await page(guest, `?group=${closed}`), /Hush/); assert.ok((await list(guest, `?group=${closed}`)).length > 1, "a closed group is no filter");
  await see("Dora", { see_profile: "nobody" });
  assert.deepEqual(await list(guest, `?group=${club}`), []); assert.deepEqual(await list(b.Mod, `?group=${club}`), [dora]);
  assert.doesNotMatch(await page(guest, `?name=${encodeURIComponent(dora)}`), /Plagwitz|Level \d/); await see("Dora", {});
  assert.match(await page(guest, `?name=${encodeURIComponent(dora)}`), /Level \d[^]*Plagwitz/);

  // The team, new people, and searching
  assert.deepEqual((await list(guest, "?show=team")).sort(), [name("Boss"), name("Mod")].sort());
  assert.match(await page(guest), /<h2>Team<\/h2>[^]*<h2>New here<\/h2>[^]*<h2>All members<\/h2>/); assert.doesNotMatch(await page(guest, "?sort=name"), /<h2>New here/);
  db.run("UPDATE users SET username = 'Zoanna', username_key = 'zoanna', post_count = 9999 WHERE id = ?", id.Cleo);
  assert.deepEqual((await list(guest, "?name=ANNA")), [name("Anna"), "Zoanna"], "names that begin with it come first");
  const none = await page(guest, "?name=%3Cb%3Ex%25"); assert.match(none, /Nobody found for “&lt;b&gt;x%”\.[^]*href="\/members">Show all members/);
  assert.equal((await guest.get("/members?sort=constructor&show=toString&group=x&page=2")).status, 200);

  // Banned members are for the team only, until the ban is over
  const ban = (until: number | null) => db.run("UPDATE users SET banned_at = ?, banned_until = ? WHERE id = ?", now, until, id.Cleo);
  ban(null); assert.ok(!(await list(guest)).includes("Zoanna")); assert.ok(!(await page(b.Anna)).includes("Zoanna")); assert.match(await page(b.Mod, "?name=zoanna"), /Banned/);
  ban(now + DAY); assert.ok(!(await list(guest)).includes("Zoanna")); ban(now - DAY); assert.ok((await list(guest)).includes("Zoanna"));
  db.run("UPDATE users SET banned_at = NULL, banned_until = NULL WHERE id = ?", id.Cleo);
  for (const u of before) db.run("UPDATE users SET last_seen_at = ? WHERE id = ?", u.last_seen_at, u.id);
});
