/** Solved topics, who reacted, groups that can be mentioned, the calendar address, reactions and signs of reading in messages, guests. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const C = await import("../src/community.ts");
const K = await import("../src/calendar.ts");
const Msg = await import("../src/messages.ts");
const { guestsFull } = await import("../src/live.ts");
const { deleteUser, exportUser } = await import("../src/privacy.ts");
const { saveSettings } = await import("../src/settings.ts");
const { signups } = await import("../src/auth.ts");

const PW = "a-long-test-password", guest = new Browser(), admin = new Browser(), b: Record<string, Browser> = {};
const user = (n: string) => db.get("SELECT * FROM users WHERE username = ?", n)!, uid = (n: string): number => user(n).id;
const topic = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!, start = (title: string, forum = open, by = "Anna") => F.createTopic(forum, uid(by), title, "Text");
const heard = (n: string, type: string): number => db.value("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND type = ?", uid(n), type);
let open = 0, secret = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  for (const n of ["Mod", "Anna", "Ben", "Cara", "Dora"]) { b[n] = new Browser(); await b[n].post("/register", { username: n, email: `${n}@x.example`, password: PW }); for (const k of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) signups.clear(k); }
  await admin.post(`/admin/members/${uid("Mod")}/group`, { group: "3" });
  await admin.post("/admin/forums/new", { type: "forum", title: "Open", ...Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply", "2-react", "3-view", "3-topic", "3-reply", "3-moderate"].map((r) => [`r-${r}`, "on"])) });
  await admin.post("/admin/forums/new", { type: "forum", title: "Secret", "r-3-view": "on", "r-3-reply": "on", "r-3-topic": "on" });
  [open, secret] = db.all("SELECT id FROM nodes ORDER BY id").map((n) => n.id);
});
after(() => { server.close(); server.closeAllConnections(); });

test("Everyone who follows a topic hears once that it is solved", async () => {
  const t = start("How does it work?"), one = F.createReply(topic(t), uid("Ben"), "Like this"), two = F.createReply(topic(t), uid("Cara"), "Or like that");
  F.follow(uid("Dora"), t, true); db.run("UPDATE users SET here_off = 'solved', push_off = 'solved', mail_solved = 0 WHERE id = ?", uid("Cara"));
  await b.Anna.post(`/post/${one}/solution`);
  assert.equal(topic(t).solution_id, one);
  assert.deepEqual([heard("Ben", "solution"), heard("Ben", "solved"), heard("Dora", "solved"), heard("Anna", "solved"), heard("Cara", "solved")], [1, 0, 1, 0, 0]);
  F.setSolution(topic(t), db.get("SELECT * FROM posts WHERE id = ?", two)!, uid("Anna"));
  assert.equal(heard("Dora", "solved"), 1, "Only once per topic");
  assert.match((await b.Dora.get("/notifications")).text, /Anna marked a solution in <b>How does it work\?<\/b>/);
  const hidden = start("Hidden", secret, "Mod"), r = F.createReply(topic(hidden), uid("Boss"), "x");
  const before = heard("Ben", "solved"); F.follow(uid("Ben"), hidden, true); F.setSolution(topic(hidden), db.get("SELECT * FROM posts WHERE id = ?", r)!, uid("Mod"));
  assert.equal(heard("Ben", "solved"), before, "Nobody hears about what they can't see");
  assert.match((await b.Ben.get("/account/notifications")).text + (await b.Ben.get("/account/notices")).text, /A topic I follow is solved/);
});

test("Everybody who sees a post can see who reacted", async () => {
  const t = start("React to me"), p = topic(t).first_post_id;
  assert.doesNotMatch((await guest.get(`/topic/${t}`)).text, /\/reactions"/);
  await b.Ben.post(`/post/${p}/react`, { type: "thanks" }); await b.Cara.post(`/post/${p}/react`, { type: "haha" });
  assert.match((await guest.get(`/topic/${t}`)).text, new RegExp(`href="/post/${p}/reactions"`));
  const page = (await guest.get(`/post/${p}/reactions`)).text;
  assert.match(page, /Thanks \(1\)[\s\S]*Ben[\s\S]*Haha \(1\)[\s\S]*Cara/);
  const hidden = topic(start("Hidden too", secret, "Mod")).first_post_id;
  assert.equal((await b.Ben.get(`/post/${hidden}/reactions`)).status, 404);
});

test("A group can be mentioned if its settings allow it", async () => {
  await admin.post("/admin/groups", { name: "Helping hands" });
  const g = db.value("SELECT id FROM groups WHERE name = 'Helping hands'") as number, save = (mentions: string) => admin.post(`/admin/groups/${g}`, { name: "Helping hands", joining: "closed", mentions });
  C.joinGroup(uid("Cara"), g); C.joinGroup(uid("Dora"), g);
  const say = (by: string, text: string, forum = open) => { const t = F.createTopic(forum, uid(by), "Calling", text); return db.value("SELECT html FROM posts WHERE id = ?", topic(t).first_post_id) as string; };
  assert.doesNotMatch(say("Ben", "Hello @Helping-hands"), /class="mention"/); assert.equal((await b.Ben.get(`/groups/${g}`)).status, 404);
  assert.equal((await b.Ben.post(`/admin/groups/${g}`, { name: "x", mentions: "all" })).status, 403);
  await save("team");
  assert.match(say("Ben", "Hello @Helping-hands"), new RegExp(`<a class="mention" href="/groups/${g}">@Helping-hands</a>`)); assert.equal(heard("Cara", "mention"), 0, "Ben may not");
  say("Mod", "Hello @helping-hands and @Dora"); assert.deepEqual([heard("Cara", "mention"), heard("Dora", "mention"), heard("Ben", "mention")], [1, 1, 0]);
  await save("members");
  say("Ben", "@Helping-hands"); assert.equal(heard("Cara", "mention"), 1); say("Dora", "@Helping-hands"); assert.equal(heard("Cara", "mention"), 2);
  await save("all");
  say("Ben", "@Helping-hands"); assert.equal(heard("Cara", "mention"), 3);
  say("Mod", "@Helping-hands", secret); assert.equal(heard("Cara", "mention"), 3, "Only who can read it");
  assert.match((await b.Ben.get("/api/members?q=help")).text, /"Helping-hands"/);
  assert.doesNotMatch((await b.Ben.get(`/groups/${g}`)).text, /\/member\/\d+[^"]*">Cara/, "Who is in it stays inside"); assert.match((await b.Dora.get(`/groups/${g}`)).text, /Cara/);
  await save("nonsense"); assert.equal(db.value("SELECT mentions FROM groups WHERE id = ?", g), "");
});

test("A private address keeps another calendar up to date", async () => {
  saveSettings({ calendar: "members" });
  K.add(uid("Boss"), { title: "Summer party", place: "", body: "", starts: `${K.dayOf(Date.now() + 5 * 86400_000)}T18:00`, ends: `${K.dayOf(Date.now() + 5 * 86400_000)}T20:00`, allDay: false, repeats: "", until: "", seats: 0, topicId: null });
  assert.match((await guest.get("/calendar/address")).text + (await guest.get("/calendar/address")).status, /404/);
  await b.Ben.post("/calendar/address", { do: "new" });
  const key = user("Ben").calendar_key as string;
  assert.ok((await b.Ben.get("/calendar/address")).text.includes(`/calendar/feed/${key}`));
  const r = await guest.get(`/calendar/feed/${key}`);
  assert.equal(r.status, 200); assert.match(r.text, /REFRESH-INTERVAL[\s\S]*SUMMARY:Summer party/);
  assert.equal((await guest.get(`/calendar/feed/${"x".repeat(32)}`)).status, 404); assert.equal((await guest.get("/calendar.ics")).status, 404);
  await b.Ben.post("/calendar/address", { do: "new" });
  assert.equal((await guest.get(`/calendar/feed/${key}`)).status, 404, "The old one is over");
  const next = user("Ben").calendar_key as string;
  db.run("UPDATE users SET banned_at = 1 WHERE id = ?", uid("Ben")); assert.equal((await guest.get(`/calendar/feed/${next}`)).status, 404);
  db.run("UPDATE users SET banned_at = NULL WHERE id = ?", uid("Ben")); assert.equal((await guest.get(`/calendar/feed/${next}`)).status, 200);
  saveSettings({ calendar: "0" }); assert.equal((await guest.get(`/calendar/feed/${next}`)).status, 404); saveSettings({ calendar: "members" });
  await b.Ben.post("/calendar/address", { do: "off" }); assert.equal(user("Ben").calendar_key, null);
});

test("Reactions and signs of reading in private messages", async () => {
  const talk = F.startConversation(uid("Anna"), [uid("Ben")], "Plans", "Shall we?"), m = db.value("SELECT last_message_id FROM conversations WHERE id = ?", talk) as number, page = `/messages/${talk}`;
  assert.equal((await b.Cara.post(`/message/${m}/react`, { type: "thanks" })).status, 404); assert.equal((await b.Cara.get(`/message/${m}/reactions`)).status, 404);
  assert.equal((await b.Anna.post(`/message/${m}/react`, { type: "thanks" })).status, 403); assert.equal((await b.Ben.post(`/message/${m}/react`, { type: "nothing" })).status, 400);
  await b.Ben.post(`/message/${m}/react`, { type: "thanks" });
  const news = () => db.all("SELECT * FROM alerts WHERE user_id = ? AND kind = 'reaction'", uid("Anna"));
  assert.equal(news().length, 1); assert.match(news()[0].text, /Ben reacted to your message in “Plans”/);
  assert.match((await b.Anna.get(page)).text, /Thanks <b>1<\/b>/); assert.match((await b.Anna.get(`/message/${m}/reactions`)).text, /Ben/);
  assert.equal(exportUser(user("Ben")).reactions_to_messages.length, 1);
  await b.Ben.post(`/message/${m}/react`, { type: "thanks" }); assert.equal(db.value("SELECT COUNT(*) FROM message_reactions"), 0);
  await b.Ben.post(`/message/${m}/react`, { type: "haha" }); assert.equal(news().length, 1, "Told only once");
  // Both have to show it
  const read = async (n: string) => /Read by/.test((await b[n].get(page)).text), show = (n: string, on: boolean) => b[n].post("/account/privacy", on ? { show_read: "on" } : {});
  await b.Ben.get(page); assert.equal(await read("Anna"), false);
  await show("Anna", true); assert.equal(await read("Anna"), false); await show("Ben", true); assert.equal(await read("Anna"), true);
  await show("Anna", false); assert.equal(await read("Anna"), false); await show("Anna", true);
  const n = F.addMessage(talk, uid("Anna"), "And now?"), text = (await b.Anna.get(page)).text;
  assert.ok(text.indexOf("Read by Ben") < text.indexOf(`id="m${n}"`), "It stands below the last message that was read"); assert.equal(text.match(/Read by/g)!.length, 1);
  await b.Ben.get(page); const later = (await b.Anna.get(page)).text; assert.ok(later.indexOf("Read by Ben") > later.indexOf(`id="m${n}"`));
  Msg.deleteMessage(db.get("SELECT * FROM messages WHERE id = ?", m)!); assert.equal(db.value("SELECT COUNT(*) FROM message_reactions"), 0);
  await b.Ben.post(`/message/${n}/react`, { type: "haha" }); await deleteUser(user("Ben"), false);
  assert.equal(db.value("SELECT COUNT(*) FROM message_reactions"), 0);
});

test("Guests see new replies without loading the page again", async () => {
  const t = start("Live for guests"), first = topic(t).first_post_id, port = (server.address() as AddressInfo).port, hidden = start("Hidden live", secret, "Mod");
  assert.match((await guest.get(`/topic/${t}`)).text, new RegExp(`data-topic="${t}" data-last="${first}"`));
  let text = "";
  const req = request({ port, path: `/api/live?topic=${t}` }), res = await new Promise<any>((ok) => { req.on("response", ok); req.end(); });
  assert.equal(res.headers["content-type"], "text/event-stream"); res.setEncoding("utf8").on("data", (d: string) => (text += d));
  const p = F.createReply(topic(t), uid("Cara"), "Fresh words");
  for (let i = 0; i < 100 && !/event: posts/.test(text); i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.match(text, /event: posts/); assert.doesNotMatch(text, /status|Fresh/); req.destroy();
  assert.deepEqual(JSON.parse((await guest.get(`/api/status?topic=${t}&after=${first}`)).text), { fresh: 1 });
  assert.match(JSON.parse((await guest.get(`/api/posts/${t}?after=${first}`)).text).html, /Fresh words/);
  assert.match((await guest.get(`/topic/${t}?last=1`)).location, new RegExp(`#p${p}$`));
  for (const path of ["/api/status", "/api/live"]) assert.match((await guest.get(path)).location, /login/);
  for (const path of [`/api/status?topic=${hidden}`, `/api/live?topic=${hidden}`, `/api/posts/${hidden}`]) assert.equal((await guest.get(path)).status, 404);
  assert.equal(guestsFull("1.2.3.4"), false);
});

test("Browsers can search the forum from their address bar", async () => {
  assert.match((await guest.get("/")).text, /<link rel="search" type="application\/opensearchdescription\+xml" href="\/opensearch\.xml"/);
  const r = await guest.get("/opensearch.xml");
  assert.match(r.text, /<ShortName>[^<]{1,16}<\/ShortName>/); assert.match(r.text, /template="https?:\/\/[^"]+\/search\?q=\{searchTerms\}"/);
});
