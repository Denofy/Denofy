/** Reactions of the forum's own, polls with rules, official answers and replies that appear later. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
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

const readTo = (t: number, who: string) => db.value("SELECT last_post_id FROM topic_reads WHERE user_id = ? AND topic_id = ?", uid(who), t) as number;
test("Whose reply waits for approval follows the topic all the same", async () => {
  const t = F.createTopic(open, uid("Anna"), "Waiting", "x"), p = F.createReply(topic(t), uid("Cara"), "First", true), heard = () => db.value("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND post_id > ?", uid("Cara"), p);
  F.setPostDeleted(db.get("SELECT * FROM posts WHERE id = ?", p)!, topic(t), uid("Mod"), false);
  assert.equal(readTo(t, "Cara"), p); assert.equal(heard(), 0); reply(t, "Ben"); assert.equal(heard(), 1);
});

test("Posts that come from another topic are new to those who haven't read them", async () => {
  const make = () => { const a = F.createTopic(open, uid("Anna"), "From", "x"), one = reply(a, "Anna"), to = F.createTopic(open, uid("Anna"), "To", "x"), two = reply(a, "Anna"), last = reply(to, "Anna"); return { a, one, to, two, last }; };
  // Ben reads only the target, Cara both, Mod the first topic in part
  const read = (x: ReturnType<typeof make>) => { for (const n of ["Ben", "Cara", "Mod"]) F.markRead(uid(n), x.to, x.last); F.markRead(uid("Cara"), x.a, x.two); F.markRead(uid("Mod"), x.a, x.one); };
  db.run("UPDATE users SET read_all_id = 0");
  const x = make(), first = topic(x.a).first_post_id; read(x); F.mergeTopics(topic(x.a), topic(x.to));
  assert.deepEqual(["Ben", "Cara", "Mod", "Anna"].map((n) => readTo(x.to, n)), [first - 1, x.last, x.two - 1, x.last]);
  const y = make(); read(y); F.movePosts(topic(y.a), [y.two], topic(y.to));
  assert.deepEqual(["Ben", "Cara", "Mod", "Anna"].map((n) => readTo(y.to, n)), [y.two - 1, y.last, y.two - 1, y.last]);
  // Who marked everything as read has read it
  const z = make(); read(z); db.run("UPDATE users SET read_all_id = ? WHERE id = ?", z.last, uid("Ben")); F.mergeTopics(topic(z.a), topic(z.to)); assert.equal(readTo(z.to, "Ben"), z.last);
});

test("After a refused reply, all links lead to pages that exist", async () => {
  const poll = { question: "Which?", options: ["A", "B"], multi: false, days: 0 }, long = F.createTopic(open, uid("Anna"), "Long one", "x"), short = F.createTopic(open, uid("Anna"), "Long one", "x", { poll }); for (let i = 0; i < 25; i++) reply(long, "Anna");
  // The long topic shows its last page, the short one its first with the poll
  for (const [t, kinds] of [[long, ["page=|-one\"", "quote="]], [short, ["quote=", "results=1"]]] as const) {
    const r = await b.Ben.post(`/topic/${t}/reply`, { body: "" }); assert.equal(r.status, 422);
    const links = [...new Set([...r.text.matchAll(/<nav class="pager"[\s\S]*?<\/nav>|href="[^"]*(?:quote=|results=)[^"]*"/g)].flatMap((m) => [...m[0].matchAll(/href="([^"]*)"/g)].map((x) => x[1].replaceAll("&amp;", "&"))))];
    for (const kind of kinds) assert.ok(links.some((l) => new RegExp(kind).test(`${l}"`)), kind);
    for (const l of links) { assert.match(l, /^\/topic\/\d+-long-one(\?|$)/); assert.equal((await b.Ben.get(l.split("#")[0])).status, 200, l); }
  }
});

test("What happens while a slow line still sends the form counts", async () => {
  const t = F.createTopic(open, uid("Anna"), "Slow line", "Hello"), port = (server.address() as AddressInfo).port, body = new URLSearchParams({ body: "Too late" }).toString();
  const status = await new Promise<number>((ok, fail) => {
    const req = request({ port, method: "POST", path: `/topic/${t}/reply`, headers: { cookie: [...b.Ben.jar].map(([k, v]) => `${k}=${v}`).join("; "), "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length), origin: `http://localhost:${port}`, host: `localhost:${port}` } }, (res) => { res.resume(); ok(res.statusCode!); });
    req.on("error", fail);
    req.write(body.slice(0, 4));
    setTimeout(() => { db.run("UPDATE topics SET locked = 1 WHERE id = ?", t); req.end(body.slice(4)); }, 150);
  });
  assert.equal(status, 403);
  assert.equal(topic(t).reply_count, 0);
});

test("Two people editing the same post don't overwrite each other", async () => {
  const p = topic(F.createTopic(open, uid("Anna"), "Both at once", "First version")).first_post_id, at = `/post/${p}/edit`;
  const was = /name="was" value="(\w+)"/.exec((await b.Anna.get(at)).text)![1];
  const send = (who: Browser, text: string, from: string) => who.post(at, { title: "Both at once", body: text, was: from });
  assert.equal((await send(b.Mod, "Version of the moderator", was)).status, 303);
  const late = await send(b.Anna, "Version of Anna", was);
  assert.equal(late.status, 409);
  assert.match(late.text, /Somebody else changed this post/); assert.match(late.text, /Version of Anna/);
  assert.equal(db.value("SELECT body FROM posts WHERE id = ?", p), "Version of the moderator");
  assert.equal((await send(b.Anna, "Both versions", /name="was" value="(\w+)"/.exec(late.text)![1])).status, 303);
  assert.equal(db.value("SELECT body FROM posts WHERE id = ?", p), "Both versions");
});
