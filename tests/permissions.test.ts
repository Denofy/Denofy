import "./database.ts";
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Browser, listen } from "./browser.ts";

Object.assign(process.env, { FORUM_FILES: mkdtempSync(join(tmpdir(), "denofy-permissions-")), GUEST_LIMIT: "0" });
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const { Access, FINE, MOD, RIGHTS, TEAM } = await import("../src/access.ts");
const AR = await import("../src/admin-rights.ts");
const { inLanguage } = await import("../src/i18n.ts");
const { signups } = await import("../src/auth.ts");
const { saveSettings } = await import("../src/settings.ts");
const { explain } = await import("../src/explain.ts");
const { exportUser, deleteUser } = await import("../src/privacy.ts");
type Any = Parameters<typeof explain>[2];

const PW = "a-long-test-password";
const boss = new Browser(), mod = new Browser(), anna = new Browser(), ben = new Browser(), lim = new Browser(), guest = new Browser();
const uid = (n: string): number => db.value("SELECT id FROM users WHERE username = ?", n);
const user = (n: string) => db.get("SELECT * FROM users WHERE username = ?", n)!;
const access = (n: string) => new Access(user(n));
const setGroup = (n: string, g: number) => db.run("UPDATE users SET group_id = ? WHERE id = ?", g, uid(n));
const topic = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!;
const write = (title = "A topic", forum = open, by = "Anna") => F.createTopic(forum, uid(by), title, "Some text", {} as any);
const answer = (t: number, by = "Anna") => F.createReply(topic(t), uid(by), "An answer", false);
const post = (id: number) => db.get("SELECT * FROM posts WHERE id = ?", id)!;
const act = (b: Browser, t: number, action: string, extra = {}) => b.post(`/topic/${t}/moderate`, { action, ...extra }).then((r) => r.status);
const newForum = async (title: string, extra: Record<string, string> = {}) => { await boss.post("/admin/forums/new", { type: "forum", title, rights: "1", inherit: "on", ...every(""), ...extra }); return db.value("SELECT MAX(id) FROM nodes") as number; };
/** What the form sends if every group is left at "as above". */
const every = (value: string) => Object.fromEntries(db.all("SELECT id FROM groups WHERE is_admin = 0").flatMap((g) => Object.keys(RIGHTS).map((r) => [`r-${g.id}-${r}`, value])));
const MODS = Object.keys(MOD) as (keyof typeof MOD)[], TEAMS = Object.keys(TEAM) as (keyof typeof TEAM)[];
let cat = 0, open = 0, sub = 0, other = 0, hosts = 0, friends = 0;

before(async () => {
  await listen(server);
  await boss.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const [n, b] of [["Mod", mod], ["Anna", anna], ["Ben", ben], ["Lim", lim]] as const) { await b.post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  await boss.post("/admin/forums/new", { type: "category", title: "Rooms" }); cat = db.value("SELECT MAX(id) FROM nodes");
  open = await newForum("Open", { parent: String(cat) }); sub = await newForum("Below", { parent: String(open) }); other = await newForum("Other");
  await boss.post("/admin/groups", { name: "Hosts" }); hosts = db.value("SELECT MAX(id) FROM groups");
  await boss.post("/admin/groups", { name: "Friends" }); friends = db.value("SELECT MAX(id) FROM groups");
  await boss.post(`/admin/groups/${hosts}/rights`, { areas: "1", area: "forums" });
});
beforeEach(() => {
  for (const t of ["permissions", "fine_rights", "member_rights", "user_groups"]) db.run(`DELETE FROM ${t}`);
  db.run("UPDATE nodes SET inherit = 1"); db.run("UPDATE nodes SET parent_id = ? WHERE id = ?", cat, open); db.run("UPDATE nodes SET parent_id = ? WHERE id = ?", open, sub); db.run("UPDATE groups SET joining = 'closed'");
  setGroup("Mod", 3); setGroup("Lim", hosts); for (const n of ["Anna", "Ben"]) setGroup(n, 2);
  saveSettings({ staff2fa: "0", approval: "0", holdLinks: "0" });
});
after(() => { server.close(); server.closeAllConnections(); });

/* ---------- Single rights ---------- */

test("Moderators can do everything as before, except deleting for good", () => {
  const a = access("Mod");
  assert.deepEqual(MODS.filter((r) => !a.can(r, open)), ["erase"]); assert.deepEqual(TEAMS.filter((r) => !a.team(r)), []);
  const b = access("Anna");
  assert.deepEqual([...MODS.filter((r) => b.can(r, open)), ...TEAMS.filter((r) => b.team(r))], []); assert.equal(b.moderatesAny, false);
  assert.deepEqual([...MODS.filter((r) => !access("Boss").can(r, open)), ...TEAMS.filter((r) => !access("Boss").team(r))], []);
  assert.deepEqual([...MODS.filter((r) => new Access(null).can(r, open)), ...TEAMS.filter((r) => new Access(null).team(r))], []);
});
test("Every part of moderating opens exactly its own actions", async () => {
  const done = async () => {
    const t = write(), p = answer(t), x = write(), removed = write(); F.setTopicDeleted(topic(removed), true, uid("Boss") as any);
    const out: string[] = [], ok = (name: string, status: number) => { if (status === 303 || status === 200) out.push(name); else assert.ok([403, 404].includes(status), `${name} ${status}`); };
    ok("pin", await act(ben, t, "pin")); ok("lock", await act(ben, t, "lock")); await act(boss, t, "unlock"); ok("slow", await act(ben, t, "slow", { slow: "5" })); await act(boss, t, "slow", { slow: "0" });
    ok("move", await act(ben, t, "move", { forum: String(sub) })); await act(boss, t, "move", { forum: String(open) });
    ok("edit", (await ben.get(`/post/${p}/edit`)).status); ok("history", (await ben.get(`/post/${p}/remove`)).status);
    ok("restore", await act(ben, removed, "restore")); ok("stops", (await ben.get(`/topic/${t}/stops`)).status); ok("merge", (await ben.get(`/topic/${t}/merge`)).status);
    ok("bulk pin", (await ben.post("/mod/topics", { action: "pin", topic: String(x), back: "/" })).status === 303 && topic(x).pinned ? 303 : 403);
    return out;
  };
  setGroup("Ben", 2);
  const give = (names: string[]) => { db.run("DELETE FROM member_rights"); for (const n of names) AR.setException(uid("Ben"), open, n as Any, 1); if (names.includes("move")) AR.setException(uid("Ben"), sub, "move", 1); };
  give([]); assert.deepEqual(await done(), []);
  give(["pin"]); assert.deepEqual(await done(), ["pin", "bulk pin"]);
  give(["lock"]); assert.deepEqual(await done(), ["lock", "slow"]);
  give(["move"]); assert.deepEqual(await done(), ["move", "merge"]);
  give(["editall"]); assert.deepEqual(await done(), ["edit"]);
  give(["remove"]); assert.deepEqual(await done(), ["history", "restore"]);
  give(["stop"]); assert.deepEqual(await done(), ["stops"]);
});
test("The menu at a topic offers only what works", async () => {
  AR.setException(uid("Ben"), open, "pin", 1);
  const t = write(), page = (await ben.get(`/topic/${t}`)).text;
  assert.match(page, /value="pin"/); assert.doesNotMatch(page, /value="lock"|name="slow"|\/merge"|\/remove"|value="move"/);
  assert.doesNotMatch((await anna.get(`/topic/${t}`)).text, /value="pin"/);
});
test("Removing by /delete and by the API takes the same right", async () => {
  const t = write(), p = answer(t);
  AR.setException(uid("Ben"), open, "editall", 1);
  assert.equal((await ben.post(`/post/${p}/delete`, { reason: "x" })).status, 403); assert.equal(post(p).deleted_at, null);
  db.run("DELETE FROM member_rights"); AR.setException(uid("Ben"), open, "remove", 1);
  assert.equal((await ben.post(`/post/${p}/edit`, { body: "Changed" })).status, 403);
  assert.equal((await ben.post(`/post/${p}/delete`, { reason: "x" })).status, 303); assert.ok(post(p).deleted_at);
});
test("Approving shows and decides about what waits, and nothing else", async () => {
  saveSettings({ approval: "100" });
  await anna.post("/new-topic", { forum: String(open), title: "Waits for approval", body: "Text" });
  const t: number = db.value("SELECT MAX(id) FROM topics"), away = write("Removed one"); F.setTopicDeleted(topic(away), true);
  assert.equal(topic(t).pending, 1);
  assert.equal((await ben.get(`/topic/${t}`)).status, 404);
  AR.setException(uid("Ben"), open, "approve", 1);
  assert.match((await ben.get("/mod")).text, /Waits for approval/);
  assert.equal(await act(ben, away, "restore"), 403, "removed ones are for others");
  assert.equal(await act(ben, t, "pin"), 403);
  assert.equal(await act(ben, t, "restore"), 303); assert.equal(topic(t).pending, 0);
  assert.equal(await act(ben, t, "delete", { reason: "x" }), 403, "once it is approved");
});
test("Deleting for good has to be allowed by name", async () => {
  const gone = () => { const t = write(); F.setTopicDeleted(topic(t), true); return t; }, erase = (b: Browser, t: number) => b.post("/mod/bin", { kind: "topic", id: String(t), action: "erase", sure: "on" }).then((r) => r.status);
  const a = gone();
  assert.doesNotMatch((await mod.get("/mod/bin")).text, /value="erase"/); assert.equal(await erase(mod, a), 403); assert.ok(topic(a));
  AR.setValue(3, open, "erase", 1);
  assert.match((await mod.get("/mod/bin")).text, /value="erase"/); assert.equal(await erase(mod, a), 303); assert.equal(topic(a), undefined);
  const b = write("Elsewhere", other); F.setTopicDeleted(topic(b), true); assert.equal(await erase(mod, b), 403); assert.ok(topic(b));
});
test("The work of the team can be given and taken away one by one", async () => {
  const at = uid("Anna"), tries: Record<string, () => Promise<number>> = {
    warn: async () => (await mod.get(`/member/${at}/warn`)).status, ban: async () => (await mod.post(`/member/${at}/ban`, { days: "1", reason: "x" })).status,
    notes: async () => (await mod.post(`/member/${at}/note`, { text: "Hello" })).status, badges: async () => (await mod.post(`/member/${at}/badge`, { badge: "1" })).status,
  };
  for (const r of Object.keys(tries)) {
    db.run("DELETE FROM fine_rights"); assert.notEqual(await tries[r](), 403, r);
    AR.setValue(3, 0, r as Any, 0); assert.equal(await tries[r](), 403, r);
    db.run("UPDATE users SET banned_at = NULL, ban_id = NULL WHERE id = ?", at);
  }
  await anna.post("/login", { name: "Anna", password: PW }); // the ban ended the session
  // Without a team group, but by name
  db.run("DELETE FROM fine_rights"); AR.setException(uid("Ben"), 0, "warn", 1);
  assert.equal((await ben.get(`/member/${at}/warn`)).status, 200); assert.equal((await ben.post(`/member/${at}/ban`, { reason: "x" })).status, 403);
  assert.equal((await ben.get(`/member/${uid("Mod")}/warn`)).status, 403, "the team is out of reach");
  const page = (await ben.get(`/member/${at}`)).text; assert.match(page, new RegExp(`/member/${at}/warn`)); assert.doesNotMatch(page, new RegExp(`/member/${at}/(ban|note|spam)"`));
});

/* ---------- Never ---------- */

test("Never beats every yes, but not full administrators", () => {
  db.run("INSERT INTO user_groups VALUES (?, ?, 0, 1)", uid("Anna"), friends);
  AR.setValue(friends, 0, "reply", 0); assert.equal(access("Anna").can("reply", open), true, "a plain no only says nothing");
  AR.setValue(friends, 0, "reply", -1); assert.equal(access("Anna").can("reply", open), false);
  AR.setValue(2, open, "reply", 1); AR.setException(uid("Anna"), open, "reply", 1); assert.equal(access("Anna").can("reply", open), false, "neither the forum nor an exception helps");
  assert.equal(access("Ben").can("reply", open), true);
  AR.setValue(friends, 0, "react", -1); assert.equal(access("Anna").fine("react", open), false);
  AR.setValue(friends, 0, "warn", -1); AR.setException(uid("Anna"), 0, "warn", 1); assert.equal(access("Anna").team("warn"), false);
  // Never moderate takes every part of it with it, even one that is allowed by name
  setGroup("Anna", 3); AR.setValue(friends, 0, "moderate", -1); AR.setValue(3, open, "pin", 1);
  assert.deepEqual(MODS.filter((r) => access("Anna").can(r, open)), []);
  setGroup("Anna", 4); assert.deepEqual([access("Anna").can("reply", open), access("Anna").can("pin", open), access("Anna").team("warn")], [true, true, true]); setGroup("Anna", 2);
});
test("Never read hides the forum and everything in it", async () => {
  const t = write("Secret plan"); AR.setException(uid("Ben"), open, "view", -1);
  assert.equal((await ben.get(`/topic/${t}`)).status, 404); assert.equal((await ben.get(`/forum/${open}`)).status, 404); assert.equal((await ben.get(`/forum/${sub}`)).status, 404, "with what is below");
  assert.doesNotMatch((await ben.get("/new")).text, /Secret plan/); assert.equal((await anna.get(`/topic/${t}`)).status, 200);
  assert.deepEqual([...Object.keys(RIGHTS), ...MODS].filter((r) => access("Ben").can(r as "view", open)), []);
});

/* ---------- Taking over from above ---------- */

test("Categories and forums pass permissions down until something else is set", () => {
  const reply = (n: number) => access("Anna").can("reply", n);
  AR.setValue(2, cat, "reply", 0); assert.deepEqual([reply(open), reply(sub), reply(other)], [false, false, true]);
  AR.setValue(2, open, "reply", 1); assert.deepEqual([reply(open), reply(sub)], [true, true], "the closest one counts");
  AR.setValue(2, sub, "reply", 0); assert.deepEqual([reply(open), reply(sub)], [true, false]);
  AR.setValue(2, cat, "reply", -1); assert.deepEqual([reply(open), reply(sub)], [false, false], "never can't be undone below");
  db.run("UPDATE nodes SET inherit = 0 WHERE id = ?", open); assert.deepEqual([reply(open), reply(sub)], [true, false], "unless the forum stands on its own");
  // The same for finer rights and for the time
  AR.setValue(2, cat, "poll", 0); AR.setValue(2, cat, "minutes", 5); db.run("UPDATE nodes SET inherit = 1 WHERE id = ?", open);
  assert.deepEqual([access("Anna").fine("poll", sub), access("Anna").fine("poll", other), access("Anna").minutes(sub), access("Anna").minutes(other)], [false, true, 5, 0]);
  AR.setValue(3, 0, "pin", 0); AR.setValue(3, open, "pin", 1); assert.deepEqual([open, sub, other].map((n) => access("Mod").can("pin", n)), [true, true, false]);
});
test("Forums from before keep what they had, whatever is set above", () => {
  db.run("UPDATE nodes SET inherit = 0"); db.run("INSERT INTO permissions VALUES (?, 2, 1, 1, 0, 0)", open); AR.setValue(2, cat, "view", 0); AR.setValue(2, cat, "topic", 0); AR.setValue(2, cat, "reply", 1);
  const a = access("Anna"); assert.deepEqual([a.can("view", open), a.can("topic", open), a.can("reply", open)], [true, true, false]);
});
test("The form of a forum stores yes, no, never and nothing", async () => {
  await boss.post(`/admin/forums/${open}`, { title: "Open", parent: String(cat), rights: "1", inherit: "on", ...every(""), "r-2-topic": "0", "r-2-reply": "-1", "r-3-moderate": "1", "r-1-topic": "1" });
  assert.deepEqual([AR.valuesOf(2, open), AR.valuesOf(3, open), AR.valuesOf(1, open).topic], [{ topic: 0, reply: -1 }, { moderate: 1 }, 0]);
  assert.equal(db.value("SELECT inherit FROM nodes WHERE id = ?", open), 1);
  const page = (await boss.get(`/admin/permissions?place=${open}&who=2`)).text; assert.match(page, new RegExp('name="2-reply" value="-1" checked')); assert.match(page, /set here follows “Rooms”/);
  await boss.post(`/admin/forums/${cat}`, { type: "category", title: "Rooms", rights: "1", ...every(""), "r-2-view": "0" });
  assert.deepEqual(AR.valuesOf(2, cat), { view: 0 }); assert.match((await boss.get(`/admin/permissions?place=${open}&who=2`)).text, /No<\/span> · <a [^>]*>as in “Rooms”/);
  assert.equal(access("Anna").can("view", open), false); assert.equal((await anna.get(`/forum/${open}`)).status, 404);
  // A form without the table, as from a script of before, changes nothing about a category
  await boss.post(`/admin/forums/${cat}`, { type: "category", title: "Rooms" }); assert.deepEqual(AR.valuesOf(2, cat), { view: 0 });
  assert.equal((await boss.post(`/admin/forums/${open}/plain`)).status, 303); assert.deepEqual(AR.valuesOf(2, open), {});
});

test("Changing a forum leaves its permissions alone, and new ones start with a simple choice", async () => {
  AR.setValue(2, open, "topic", 0); AR.setValue(2, open, "pin", 1); const had = AR.valuesOf(2, open);
  const form = (await boss.get(`/admin/forums/${open}`)).text; assert.match(form, /name="keep" value="1"/); assert.match(form, /<dt>Start topics<\/dt><dd>Moderators/); assert.doesNotMatch(form, /name="r-2/);
  await boss.post(`/admin/forums/${open}`, { type: "forum", title: "Open", parent: String(cat), keep: "1" });
  assert.deepEqual(AR.valuesOf(2, open), had); assert.equal(db.value("SELECT inherit FROM nodes WHERE id = ?", open), 1);
  const start = async (access: string) => { await boss.post("/admin/forums/new", { type: "forum", title: "Started", parent: String(cat), access }); const id: number = db.value("SELECT MAX(id) FROM nodes"), who = [null, "Anna", "Mod"].map((n) => n ? access2(n) : new Access(null)); const out = who.map((a) => (["view", "topic", "reply"] as const).map((r) => a.can(r, id) ? r[0] : "-").join("")); db.run("DELETE FROM nodes WHERE id = ?", id); return out; }, access2 = access;
  assert.deepEqual([await start(""), await start("news"), await start("members"), await start("team")], [["v--", "vtr", "vtr"], ["v--", "v-r", "vtr"], ["---", "vtr", "vtr"], ["---", "---", "vtr"]]);
});
test("Following can be turned off and on, and guests can only be given reading", async () => {
  AR.setValue(2, cat, "reply", 0); assert.equal(access("Anna").can("reply", open), false);
  assert.equal((await boss.post(`/admin/forums/${open}/follow`, { to: "0", who: "3" })).location, `/admin/permissions?place=${open}&who=3`); assert.equal(access("Anna").can("reply", open), true);
  await boss.post(`/admin/forums/${open}/follow`, { to: "1" }); assert.equal(access("Anna").can("reply", open), false);
  assert.equal((await boss.post(`/admin/forums/${cat}/follow`, { to: "0" })).status, 422);
  await boss.post(`/admin/forums/${open}/rights`, { "1-view": "0", "1-reply": "1", "1-pin": "1" }); assert.deepEqual(AR.valuesOf(1, open), { view: 0 });
});
test("Every place opens for every group, and people see what they may change", async () => {
  for (const place of [0, cat, open, sub]) for (const who of ["1", "2", "3", String(hosts), "members", `u${uid("Ben")}`]) assert.equal((await boss.get(`/admin/permissions?place=${place}&who=${who}`)).status, 200, `${place} ${who}`);
  for (const q of ["place=999", "who=4", "who=u999", "who=x"]) assert.equal((await boss.get(`/admin/permissions?${q}`)).status, 404, q);
  AR.setValue(2, open, "reply", -1); assert.match((await boss.get(`/admin/permissions?place=${open}&who=u${uid("Ben")}`)).text, /Never<\/span> · <a [^>]*>from the groups/, "a yes wouldn't help");
  // Lim looks after forums, not after members
  const disabled = async (q: string) => /<fieldset class="plain" disabled>/.test((await lim.get(`/admin/permissions?${q}`)).text);
  assert.deepEqual([await disabled("place=0&who=2"), await disabled(`place=${open}&who=2`)], [true, false]);
  assert.equal((await lim.get(`/admin/permissions?place=${open}&who=u${uid("Ben")}`)).status, 403);
  assert.equal((await lim.get("/admin/permissions?place=0&member=Ben")).status, 422, "says nothing about who exists"); assert.equal((await lim.post("/admin/groups/2/rights", { poll: "0" })).status, 403);
});

test("A category says which forums don't follow it, and lets them follow at once", async () => {
  AR.setValue(2, cat, "reply", 0); AR.setValue(2, open, "topic", 1); db.run("UPDATE nodes SET inherit = 0 WHERE parent_id = ?", cat);
  const page = (await boss.get(`/admin/permissions?place=${cat}&who=2`)).text; assert.match(page, /follow this category|follows this category/); assert.match(page, new RegExp(`href="/admin/permissions\\?place=${open}&(?:amp;)?who=2">Open</a>`)); assert.equal(access("Anna").can("reply", open), true);
  assert.equal((await boss.post(`/admin/forums/${cat}/follow`, { to: "1", who: "2" })).location, `/admin/permissions?place=${cat}&who=2`);
  assert.equal(access("Anna").can("reply", open), false); assert.equal(AR.valuesOf(2, open).topic, 1, "what is set in the forum stays");
  assert.match((await boss.get(`/admin/permissions?place=${cat}&who=2`)).text, /This counts in all forums of this category/);
});
test("Starting over can begin with one of the simple choices", async () => {
  AR.setValue(2, open, "reply", -1); AR.setValue(2, open, "pin", 1);
  assert.equal((await boss.post(`/admin/forums/${open}/plain`, { access: "members" })).status, 303); assert.deepEqual([AR.valuesOf(2, open), AR.valuesOf(1, open)], [{}, { view: 0 }]);
  assert.equal((await boss.post(`/admin/forums/${open}/plain`, { access: "constructor" })).status, 422); assert.deepEqual(AR.valuesOf(1, open), { view: 0 });
});
test("Every line says what really counts", async () => {
  const line = async (q: string, r: string) => new RegExp(`<div class="perm([^"]*)"[^>]*data-right="${r}" data-falls="(-?\\d)"([^>]*)>(.*?)<div class="seg">`, "s").exec((await boss.get(`/admin/permissions?${q}`)).text)!, here = `place=${open}&who=2`;
  AR.setValue(2, cat, "reply", 0); AR.setValue(2, open, "reply", 1);
  const reply = await line(here, "reply"); assert.equal(reply[2], "0"); assert.match(reply[4], /otherwise.*No<\/span> · <a href="\/admin\/permissions\?place=\d+&(?:amp;)?who=2#p-reply">as in “Rooms”/s); assert.match(reply[4], /without “Read”/);
  // A never from above beats what is chosen here, so the line keeps saying that
  AR.setValue(2, cat, "reply", -1); assert.match((await line(here, "reply"))[1], /stuck/);
  // The parts of moderating follow the line above them, unless something is set further up
  assert.match((await line(here, "pin"))[3], /data-follows/); AR.setValue(2, cat, "pin", 1); assert.doesNotMatch((await line(here, "pin"))[3], /data-follows/); assert.doesNotMatch((await line(here, "view"))[4], /class="unread"/);
  AR.setValue(2, open, "view", 0); assert.match((await boss.get(`/admin/permissions?place=${sub}&who=2`)).text, /can.*t read “Open”, where this forum lies/);
});
test("One group can be compared in all forums", async () => {
  AR.setValue(2, open, "topic", 0); const page = (await boss.get("/admin/permissions/overview?by=forum&who=2")).text;
  const row = (title: string) => [...new RegExp(`<span class="deep-\\d">${title}</span></th>(.*?)</tr>`, "s").exec(page)![1].matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((m) => m[1].replace(/<span class="sr">.*?<\/span>/g, "").replace(/<[^>]*>/g, ""));
  assert.deepEqual(row("Open"), ["Yes", "No", "Yes", "No"]); assert.match(page, new RegExp(`place=${open}&(?:amp;)?who=2#p-topic"><span class="says no"><b>No`));
  const guests = (await boss.get("/admin/permissions/overview?by=forum&who=1")).text; assert.match(guests, />Read<\/th>/); assert.doesNotMatch(guests, />Start topics<\/th>/);
  assert.equal((await boss.get("/admin/permissions/overview?by=forum&who=99")).status, 200);
});
test("Everything about one member in one forum fits on one page", async () => {
  AR.setValue(2, open, "topic", 0); const page = (await boss.get(`/admin/permissions/check?name=Anna&forum=${open}&right=`)).text;
  const says = (l: string) => new RegExp(`<span class="perm-name">${l}</span><span class="says \\w+">(\\w+)</span></summary><ul class="why">(.*?)</ul>`, "s").exec(page)!;
  assert.deepEqual([says("Read")[1], says("Start topics")[1], says("Reply")[1], says("Pin topics")?.[1] ?? "No"], ["Yes", "No", "Yes", "No"]); assert.match(says("Start topics")[2], /not allowed in/);
  assert.match((await boss.get("/admin/permissions/check?name=Anna&right=")).text, /Choose a forum/);
});

/* ---------- Exceptions ---------- */

test("A member moderates one forum, with what is below it", async () => {
  assert.equal((await boss.post(`/admin/forums/${open}/members`, { name: "Ben", do: "moderate" })).status, 303);
  assert.deepEqual([open, sub, other].map((n) => access("Ben").can("lock", n)), [true, true, false]);
  assert.match((await boss.get(`/admin/permissions?place=${open}&who=members`)).text, /Ben<\/a><span>[^<]*Moderate: Yes/);
  assert.equal((await ben.get("/mod")).status, 200); assert.equal((await anna.get("/mod")).status, 403);
  const t = write(), far = write("Far away", other); assert.equal(await act(ben, t, "lock"), 303); assert.equal(await act(ben, far, "lock"), 403);
  assert.equal((await ben.post(`/member/${uid("Anna")}/ban`, { reason: "x" })).status, 403, "only the forum");
  assert.equal((await boss.post(`/admin/forums/${open}/members`, { user: String(uid("Ben")), do: "remove" })).status, 303); assert.equal(access("Ben").moderatesAny, false);
});
test("Exceptions are set on the page of the member", async () => {
  const at = `/admin/members/${uid("Ben")}/rights`, there = (place: number) => `/admin/permissions?place=${place}&who=u${uid("Ben")}`;
  assert.equal((await boss.get(at)).location, there(0)); assert.equal((await boss.get(`${at}?place=${open}`)).location, there(open)); assert.equal((await boss.get(`${at}?place=999`)).status, 404);
  assert.equal((await boss.get(there(open))).status, 200); assert.equal((await boss.get(`/admin/permissions?place=0&member=ben`)).location, there(0)); assert.equal((await boss.get("/admin/permissions?place=0&member=Nobody-here")).status, 422);
  assert.equal((await boss.post(at, { place: String(open), reply: "-1", pin: "1", topic: "0" })).location, there(open));
  assert.deepEqual(AR.exceptionsOf(uid("Ben"), open), { reply: -1, pin: 1 });
  assert.match((await boss.get(there(open))).text, /name="reply" value="-1" checked/); assert.match((await boss.get(`/admin/permissions?place=${sub}&who=members`)).text, /Ben<\/a><span>Open · Reply: Never/); assert.match((await boss.get(`/admin/members/${uid("Ben")}`)).text, /2 settings/);
  await boss.post(at, { place: String(open), reply: "", pin: "" }); assert.deepEqual(AR.exceptionsOf(uid("Ben"), open), {});
  assert.equal((await boss.post(`/admin/members/${uid("Boss")}/rights`, { reply: "-1" })).status, 422, "nothing holds back full administrators");
  assert.equal((await boss.post(`/admin/forums/${open}/members`, { name: "Nobody-here", do: "moderate" })).status, 422);
});
test("Required two-factor login counts for exceptions, too", async () => {
  AR.setException(uid("Ben"), open, "moderate", 1); AR.setException(uid("Ben"), 0, "warn", 1); saveSettings({ staff2fa: "1" });
  const a = access("Ben"); assert.deepEqual([a.paused, a.can("pin", open), a.team("warn"), a.can("reply", open)], [true, false, false, true]);
  assert.equal((await ben.get(`/member/${uid("Anna")}/warn`)).location, "/account/security");
  assert.equal(new Access({ ...user("Ben"), totp_at: 1 }).can("pin", open), true);
  db.run("DELETE FROM member_rights"); AR.setException(uid("Ben"), open, "reply", 1); assert.equal(access("Ben").paused, false, "only for power over others");
});
test("Nobody becomes a moderator by joining a group, not even in part", () => {
  db.run("INSERT INTO user_groups VALUES (?, ?, 0, 1)", uid("Anna"), friends); AR.setValue(friends, open, "pin", 1); AR.setValue(friends, 0, "warn", 1);
  assert.deepEqual([access("Anna").can("pin", open), access("Anna").team("warn")], [true, true]);
  for (const joining of ["open", "auto"]) { db.run("UPDATE groups SET joining = ? WHERE id = ?", joining, friends); assert.deepEqual([access("Anna").can("pin", open), access("Anna").team("warn")], [false, false], joining); }
});
test("An API key needs “moderate” for every kind of power", () => {
  const a = new Access(user("Mod"), new Set(["read", "write"])); assert.deepEqual([...MODS.filter((r) => a.can(r, open)), ...TEAMS.filter((r) => a.team(r))], []);
  assert.equal(new Access(user("Mod"), new Set(["moderate"])).team("warn"), true);
});
test("Exceptions are part of the data of a member and go with the account", async () => {
  AR.setException(uid("Ben"), open, "moderate", 1);
  assert.match(JSON.stringify(exportUser(user("Ben"))), /"permission":"Moderate","allowed":true,"place":"Open"/);
  const b = new Browser(); await b.post("/register", { username: "Gone", email: "gone@mail.example", password: PW });
  const id = uid("Gone"); AR.setException(id, 0, "warn", 1); await deleteUser(user("Gone"), false);
  assert.equal(db.value("SELECT COUNT(*) FROM member_rights WHERE user_id = ?", id), 0);
});

/* ---------- Limited administrators ---------- */

test("Limited administrators can't get around their limits, whatever they change", async () => {
  const all = () => JSON.stringify([db.all("SELECT * FROM permissions ORDER BY 1, 2"), db.all("SELECT * FROM fine_rights ORDER BY 1, 2, 3"), db.all("SELECT * FROM member_rights"), db.all("SELECT id, parent_id, inherit FROM nodes")]);
  const refused = async (path: string, body: Record<string, string>, what: string) => { const before = all(); assert.equal((await lim.post(path, body)).status, 403, what); assert.equal(all(), before, `${what}: nothing is left of it`); };
  const areas = (list: string) => db.run("UPDATE groups SET areas = ? WHERE id = ?", list, hosts);
  areas("forums,members"); db.run("UPDATE groups SET areas = '' WHERE id = ?", friends);
  await refused(`/admin/forums/${open}/rights`, { "2-pin": "1" }, "a part of moderating");
  await refused(`/admin/forums/${open}/rights`, { [`${hosts}-erase`]: "1" }, "for the own group");
  await refused(`/admin/forums/${cat}/rights`, { "2-moderate": "", "2-lock": "1" }, "by way of a category");
  await refused(`/admin/groups/${friends}/rights`, { moderate: "1" }, "everywhere");
  await refused(`/admin/groups/${friends}/rights`, { warn: "1" }, "the work of the team");
  await refused(`/admin/members/${uid("Ben")}/rights`, { place: "0", ban: "1" }, "an exception");
  await refused(`/admin/members/${uid("Lim")}/rights`, { place: "0", reply: "1" }, "for themselves");
  await refused(`/admin/forums/${open}/members`, { name: "Ben", do: "moderate" }, "a moderator");
  // What is stored above comes down when a forum starts to take it over
  db.run("UPDATE nodes SET inherit = 0 WHERE id = ?", open); AR.setValue(2, cat, "moderate", 1);
  await refused(`/admin/forums/${open}`, { title: "Open", parent: String(cat), rights: "1", inherit: "on", ...every("") }, "taking over from above");
  await refused(`/admin/forums/${open}/plain`, {}, "taking everything over");
  db.run("UPDATE nodes SET parent_id = NULL, inherit = 1 WHERE id = ?", other);
  await refused(`/admin/forums/${other}`, { title: "Other", parent: String(cat), rights: "1", inherit: "on", ...every("") }, "moving it there");
  db.run("DELETE FROM permissions");
  // Lifting a never, also for oneself
  AR.setValue(friends, 0, "reply", -1); db.run("INSERT INTO user_groups VALUES (?, ?, 0, 1)", uid("Lim"), friends);
  await refused(`/admin/groups/${friends}/rights`, { reply: "" }, "a never that holds them back");
  assert.equal((await lim.post(`/admin/groups/${friends}/members`, { name: "Lim", action: "remove" })).status, 403); assert.ok(db.get("SELECT 1 FROM user_groups"));
  assert.equal((await lim.post(`/admin/groups/${friends}/delete`)).status, 403);
  assert.equal((await lim.post(`/admin/groups/${friends}`, { name: "Friends", joining: "open" })).status, 403, "or everybody could leave it");
  assert.equal((await lim.post(`/admin/groups/${friends}`, { name: "Friends", joining: "closed", description: "Hello" })).status, 303, "everything else can be changed");
  setGroup("Ben", friends);
  assert.equal((await lim.post(`/admin/members/${uid("Ben")}/group`, { group: "2" })).status, 403, "as the main group"); await lim.post("/admin/members/bulk", { do: "group-2", member: String(uid("Ben")) });
  assert.equal(user("Ben").group_id, friends); assert.equal((await boss.post(`/admin/members/${uid("Ben")}/group`, { group: "2" })).status, 303); assert.equal(user("Ben").group_id, 2);
  // Accounts with more are out of reach
  AR.setException(uid("Ben"), open, "pin", 1); assert.equal((await lim.post(`/admin/members/${uid("Ben")}/link`)).status, 403); db.run("DELETE FROM member_rights"); db.run("DELETE FROM user_groups");
  // What they are there for
  assert.equal((await lim.post(`/admin/groups/${friends}/members`, { name: "Ben", action: "add" })).status, 303, "by name"); db.run("DELETE FROM user_groups");
  assert.equal((await lim.post(`/admin/forums/${open}/rights`, { "2-poll": "0", "2-pin": "0", "2-react": "-1" })).status, 303); assert.deepEqual(AR.valuesOf(2, open), { poll: 0, pin: 0, react: -1 });
  assert.equal((await lim.post(`/admin/forums/${open}/members`, { name: "Ben", do: "silent" })).status, 303); assert.equal(access("Ben").can("reply", open), false);
  assert.equal((await lim.post(`/admin/members/${uid("Ben")}/rights`, { place: String(open), topic: "", reply: "" })).status, 303); assert.equal(access("Ben").can("reply", open), true);
  // CSS that asks other sites could tell them what others have in their fields
  areas("looks"); const foreign = "input[value^=a] { background: url(https://elsewhere.example/a) }";
  assert.equal((await lim.post("/admin/style/css", { css: foreign })).status, 422); assert.equal((await lim.post("/admin/style/css", { css: "a { color: red }" })).status, 303);
  assert.equal((await boss.post("/admin/style/css", { css: foreign })).status, 303); saveSettings({ css: "" });
  areas("forums");
});

/* ---------- Pages ---------- */

test("New groups never start with more than the one they are made from", async () => {
  AR.setValue(3, open, "moderate", -1); AR.setValue(2, open, "moderate", 1); AR.setValue(2, open, "pin", 1); AR.setValue(2, 0, "warn", 1); AR.setValue(2, 0, "poll", 0);
  await boss.post("/admin/groups", { name: "Crew", staff: "on" }); const crew: number = db.value("SELECT MAX(id) FROM groups"); assert.equal(AR.valuesOf(crew, open).moderate, -1, "never stays never");
  await boss.post("/admin/groups", { name: "Plain" }); const plain: number = db.value("SELECT MAX(id) FROM groups");
  assert.deepEqual([AR.valuesOf(plain, open), AR.valuesOf(plain)], [{ moderate: 0 }, { poll: 0 }], "no power by accident");
  for (const g of [crew, plain]) db.run("DELETE FROM groups WHERE id = ?", g);
});
test("Copying takes never and the parts of moderating along, and works out what comes from above", async () => {
  AR.setValue(2, cat, "topic", 0); AR.setValue(2, open, "reply", -1); AR.setValue(3, open, "pin", 0);
  assert.match((await boss.get(`/admin/permissions/copy?from=${open}&to=${other}`)).text, /Never/);
  await boss.post("/admin/permissions/copy", { from: String(open), to: String(other) });
  const same = (n: string) => [...Object.keys(RIGHTS), ...MODS].filter((r) => access(n).can(r as "view", open) !== access(n).can(r as "view", other));
  assert.deepEqual([same("Anna"), same("Mod")], [[], []]); assert.equal(access("Anna").can("topic", other), false); assert.match((await boss.get(`/admin/permissions/copy?from=${open}&to=${other}`)).text, /the same already/);
});
test("The overview shows the same as what counts", async () => {
  AR.setValue(2, open, "reply", -1); AR.setValue(3, open, "pin", 0); AR.setException(uid("Ben"), open, "lock", 1);
  const all = async (at: number) => (await Promise.all([0, 1, 2, 3].map((n) => boss.get(`/admin/permissions/overview?place=${at}&part=${n}`)))).map((r) => r.text).join("");
  const page = (await all(open)).replace(/ data-th="[^"]*"/g, ""), row = (l: string) => [...new RegExp(`<th scope="row">${l}</th>(.*?)</tr>`).exec(page)![1].matchAll(/<td>(.*?)<\/td>/g)].map((m) => m[1].replace(/<span class="sr">.*?<\/span>/g, "").replace(/<[^>]+>/g, ""));
  assert.deepEqual(row("Reply").slice(0, 3), ["–", "Never", "Yes"]); assert.deepEqual(row("Pin topics").slice(0, 3), ["–", "No", "No"]); assert.deepEqual(row("Read").slice(0, 3), ["Yes", "Yes", "Yes"]);
  assert.match(await all(0), /Warn members/); assert.doesNotMatch(page, /Warn members/); assert.equal((await boss.get("/admin/permissions/overview?part=99")).status, 200); assert.equal((await boss.get("/admin/permissions/overview?part=-1.5")).status, 200);
  // Administrators of forums don't learn of hidden ones
  AR.setValue(hosts, other, "view", 0); assert.equal((await lim.get(`/admin/permissions/overview?place=${other}`)).status, 404); assert.doesNotMatch((await lim.get("/admin/permissions/overview")).text, /Other</);
});
test("The explanation agrees with the answer for every right", () => {
  const setups = [() => {}, () => { AR.setValue(2, cat, "reply", -1); AR.setValue(3, 0, "moderate", 0); AR.setValue(3, open, "pin", 1); }, () => { AR.setException(uid("Anna"), open, "moderate", 1); AR.setException(uid("Anna"), 0, "warn", 1); AR.setValue(2, 0, "react", -1); }, () => saveSettings({ staff2fa: "1" })];
  for (const [i, setup] of setups.entries()) {
    setup();
    for (const n of ["Boss", "Mod", "Anna", "Ben"]) for (const at of [open, sub, other]) {
      const a = access(n), says = (r: string) => inLanguage("en", () => explain(user(n), at, r as Any)).yes;
      for (const r of [...Object.keys(RIGHTS), ...MODS]) assert.equal(says(r), a.can(r as "view", at), `${i} ${n} ${r}`);
      for (const r of TEAMS) assert.equal(says(r), a.team(r), `${i} ${n} ${r}`);
    }
  }
  const why = (n: string, r: string) => inLanguage("en", () => explain(user(n), sub, r as Any).why.map((w) => w.text.s.replace(/<[^>]+>/g, "")).join(" "));
  assert.match(why("Anna", "pin"), /Exception for this member: allowed, but on hold until this member sets up two-factor login/); saveSettings({ staff2fa: "0" });
  assert.match(why("Anna", "pin"), /Exception for this member: allowed in Open\. It follows from “Moderate”\./); assert.match(why("Anna", "reply"), /never in Rooms\. That beats every yes/);
  assert.ok(Object.keys(FINE).length);
});
