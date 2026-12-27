/** Reactions of the forum's own, polls with rules, official answers and replies that appear later. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const { publishDue } = await import("../src/drafts.ts");
const { signups } = await import("../src/auth.ts");
const { exportUser } = await import("../src/privacy.ts");

const PW = "a-long-test-password", HOUR = 3600_000, names = ["Mod", "Anna", "Ben", "Cara"] as const;
const admin = new Browser(), guest = new Browser(), b = Object.fromEntries(names.map((n) => [n, new Browser()])) as Record<(typeof names)[number], Browser>;
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
const topic = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!;
const reply = (t: number, who: string, text = "A reply") => F.createReply(topic(t), uid(who), text, false);
let open = 0;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const n of names) { await b[n].post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  await admin.post(`/admin/members/${uid("Mod")}/group`, { group: "3" });
  open = db.run("INSERT INTO nodes (type, title, position) VALUES ('forum', 'Open', 1)").id;
});
after(() => { server.close(); server.closeAllConnections(); });

/** What the form sends if nothing is changed. */
const asIs = (over: Record<string, string> = {}) => ({ ...Object.fromEntries(F.reactions().flatMap((r, i) => [[`at-${r.key}`, String(i + 1)], [`icon-${r.key}`, r.icon], [`label-${r.key}`, r.label], ...(r.on ? [[`on-${r.key}`, "on"]] : [])])), ...over });
const without = (o: Record<string, string>, ...keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

test("Administrators decide which reactions there are", async () => {
  const t = F.createTopic(open, uid("Anna"), "Reactions", "What do you think?"), p = topic(t).first_post_id;
  assert.equal((await b.Ben.post(`/post/${p}/react`, { type: "party" })).status, 400);
  assert.equal((await b.Ben.post(`/post/${p}/react`, { type: "haha" })).status, 303);
  for (const who of [b.Anna, b.Mod]) { assert.equal((await who.get("/admin/reactions")).status, 403); assert.equal((await who.post("/admin/reactions", asIs())).status, 403); }
  for (const bad of [{ "new-label": "Party" }, { "new-icon": "🎉" }, { "new-icon": "ab", "new-label": "Party" }, { "new-icon": "🎉🎉", "new-label": "Party" }, { "new-icon": "🎉", "new-label": "Haha" }, { "label-haha": "" }] as Record<string, string>[]) assert.equal((await admin.post("/admin/reactions", asIs(bad))).status, 422, JSON.stringify(bad));
  assert.equal((await admin.post("/admin/reactions", asIs({ "new-icon": "👩‍🚀", "new-label": "To the moon", "at-hmm": "1", "at-thanks": "2", "gone-haha": "on", "gone-hmm": "on" }))).status, 303);
  assert.ok(F.reactions().some((r) => r.key === "haha"), "one in use stays");
  assert.ok(!F.reactions().some((r) => r.key === "hmm"), "one nobody used goes");
  assert.equal((await b.Ben.post(`/post/${p}/react`, { type: "hmm" })).status, 400);
  assert.equal((await b.Ben.post(`/post/${p}/react`, { type: "tothemoon" })).status, 303);
  assert.match((await guest.get(`/topic/${t}`)).text, /👩‍🚀<\/span> To the moon <b>1/);
  // Turned off: what was given stays and can be taken back, but nobody else can choose it
  assert.equal((await admin.post("/admin/reactions", without(asIs({ "label-tothemoon": "<i>Moon</i>" }), "on-tothemoon"))).status, 303);
  assert.match((await guest.get(`/topic/${t}`)).text, /&lt;i&gt;Moon/);
  assert.doesNotMatch((await b.Cara.get(`/topic/${t}`)).text, /value="tothemoon"/);
  assert.equal((await b.Cara.post(`/post/${p}/react`, { type: "tothemoon" })).status, 400);
  assert.equal((await b.Ben.post(`/post/${p}/react`, { type: "tothemoon" })).status, 303);
  assert.equal(db.value("SELECT COUNT(*) FROM reactions WHERE post_id = ? AND type = 'tothemoon'", p), 0);
});

test("Polls can limit answers, allow a change of mind, show names and hold back results", async () => {
  const send = (over: Record<string, string>) => b.Anna.post("/new-topic", { forum: String(open), title: "Which day?", body: "Please vote", question: "Which day?", options: "Monday\nTuesday\nFriday", days: "7", ...over });
  assert.equal((await send({ multi: "on", most: "1" })).status, 422);
  assert.equal((await send({ multi: "on", most: "4" })).status, 422);
  const r = await send({ multi: "on", most: "2", change: "on", names: "on", later: "on" }), t = db.value("SELECT MAX(id) FROM topics") as number;
  assert.equal(r.status, 303);
  const [mon, tue, fri] = db.all("SELECT id FROM poll_options WHERE topic_id = ? ORDER BY id", t).map((o) => o.id as number);
  const voted = (n: string) => db.all("SELECT v.option_id id FROM poll_votes v JOIN poll_options o ON o.id = v.option_id WHERE o.topic_id = ? AND v.user_id = ? ORDER BY 1", t, uid(n)).map((x) => x.id);
  assert.match(F.vote(t, uid("Ben"), [mon, tue, fri]), /at most 2 answers/);
  assert.equal(F.vote(t, uid("Ben"), [mon, tue]), "");
  // Before voting nobody sees results, not even through the address
  for (const who of [guest, b.Cara]) for (const q of ["", "?results=1"]) { const text = (await who.get(`/topic/${t}${q}`)).text; assert.doesNotMatch(text, /<\/b><progress/); assert.doesNotMatch(text, /100 %/); }
  assert.match((await b.Cara.get(`/topic/${t}`)).text, /Everyone can see who voted for what/);
  const seen = (await b.Ben.get(`/topic/${t}`)).text;
  assert.match(seen, /<\/b><progress/); assert.match(seen, /Change my vote/); assert.match(seen, /member\/\d+-ben/);
  // A new vote replaces the old one
  assert.equal((await b.Ben.post(`/topic/${t}/vote`, { option: String(fri) })).status, 303);
  assert.deepEqual(voted("Ben"), [fri]);
  // Once it is over, everyone sees the results and nobody changes anything
  db.run("UPDATE polls SET closes_at = ? WHERE topic_id = ?", Date.now() - 1, t);
  assert.match((await guest.get(`/topic/${t}`)).text, /<\/b><progress/);
  assert.match(F.vote(t, uid("Ben"), [mon]), /has ended/);
  assert.deepEqual(voted("Ben"), [fri]);
});

test("Polls without these rules work as before", async () => {
  const t = F.createTopic(open, uid("Anna"), "Plain", "Vote", { poll: { question: "Yes?", options: ["Yes", "No"], multi: false, days: 0 } });
  const [yes, no] = db.all("SELECT id FROM poll_options WHERE topic_id = ? ORDER BY id", t).map((o) => o.id as number);
  assert.equal(F.vote(t, uid("Ben"), [yes]), "");
  assert.match(F.vote(t, uid("Ben"), [no]), /already voted/);
  const text = (await b.Cara.get(`/topic/${t}?results=1`)).text;
  assert.match(text, /<\/b><progress/); assert.doesNotMatch(text, /member\/\d+-ben/);
  assert.deepEqual(F.voters(t), []);
});

test("The team marks its own replies as official", async () => {
  const t = F.createTopic(open, uid("Anna"), "When does it open?", "Does anybody know?"), byMod = reply(t, "Mod", "On Monday"), byBen = reply(t, "Ben", "No idea");
  for (const [who, p] of [[b.Ben, byBen], [b.Mod, byBen], [b.Mod, topic(t).first_post_id], [b.Anna, byMod]] as const) assert.equal((await who.post(`/post/${p}/official`)).status, 403);
  assert.notEqual((await guest.post(`/post/${byMod}/official`)).status, 200);
  assert.equal(db.value("SELECT COUNT(*) FROM posts WHERE official = 1"), 0);
  assert.equal((await b.Mod.post(`/post/${byMod}/official`)).status, 303);
  const text = (await guest.get(`/topic/${t}`)).text;
  assert.match(text, /Official answer/); assert.match(text, new RegExp(`href="/post/${byMod}"`));
  // Other moderators can take the mark away, members can't
  assert.equal((await b.Anna.post(`/post/${byMod}/official`)).status, 403);
  assert.equal((await admin.post(`/post/${byMod}/official`)).status, 303);
  assert.doesNotMatch((await guest.get(`/topic/${t}`)).text, /Official answer/);
});

test("Moderators write replies that appear later", async () => {
  const t = F.createTopic(open, uid("Anna"), "Meeting", "See you there"), at = (h: number) => new Date(Date.now() + h * HOUR).toISOString().slice(0, 16);
  const count = () => db.value("SELECT COUNT(*) FROM posts WHERE topic_id = ?", t);
  assert.doesNotMatch((await b.Ben.get(`/topic/${t}`)).text, /Publish later/);
  assert.equal((await b.Mod.post(`/topic/${t}/reply`, { body: "Too late", at: "2020-01-01T10:00", tz: "0" })).status, 422);
  assert.equal((await b.Mod.post(`/topic/${t}/reply`, { body: "Doors are open now", at: at(3), tz: "0" })).location, "/drafts");
  assert.equal(count(), 1);
  const s = db.get("SELECT * FROM scheduled")!;
  assert.match((await b.Mod.get("/drafts")).text, /Reply to Meeting/);
  assert.match((await b.Mod.get(`/scheduled/${s.id}`)).text, /Doors are open now/);
  for (const [m, p] of [["get", `/scheduled/${s.id}`], ["post", `/scheduled/${s.id}`], ["post", `/scheduled/${s.id}/publish`], ["post", `/scheduled/${s.id}/delete`]] as const) assert.equal((await b.Ben[m](p)).status, 404);
  assert.equal((await b.Mod.post(`/scheduled/${s.id}`, { body: "", at: at(4), tz: "0" })).status, 422);
  assert.equal((await b.Mod.post(`/scheduled/${s.id}`, { body: "The doors are open", at: at(4), tz: "0" })).status, 303);
  assert.match(JSON.stringify(exportUser(db.get("SELECT * FROM users WHERE id = ?", uid("Mod"))!)), /The doors are open/);
  // It follows the topic, and rights count when it is published
  const to = F.createTopic(open, uid("Anna"), "All meetings", "A list"); F.mergeTopics(topic(t), topic(to));
  db.run("UPDATE scheduled SET publish_at = 1"); db.run("UPDATE topics SET locked = 1 WHERE id = ?", to);
  db.run("UPDATE users SET group_id = 2 WHERE id = ?", uid("Mod")); publishDue();
  assert.match(db.value("SELECT error FROM scheduled"), /no longer reply/);
  db.run("UPDATE users SET group_id = 3 WHERE id = ?", uid("Mod")); db.run("UPDATE topics SET locked = 0 WHERE id = ?", to);
  const done = await b.Mod.post(`/scheduled/${s.id}/publish`);
  assert.match(done.location, /^\/post\/\d+$/);
  assert.equal(db.value("SELECT body FROM posts WHERE topic_id = ? ORDER BY id DESC LIMIT 1", to), "The doors are open");
  assert.equal(db.value("SELECT COUNT(*) FROM scheduled"), 0);
});
