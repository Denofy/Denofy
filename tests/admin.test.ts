import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Browser, listen } from "./browser.ts";

Object.assign(process.env, { FORUM_FILES: mkdtempSync(join(tmpdir(), "denofy-admin-")) });
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const { Access } = await import("../src/access.ts");
const { menu, entryAt, pageAt, addAdminPage, areasAt } = await import("../src/admin-menu.ts");
const { inLanguage } = await import("../src/i18n.ts");
const { isLastAdmin } = await import("../src/privacy.ts");
const { publish, schedule } = await import("../src/drafts.ts");
const { signups } = await import("../src/auth.ts");
const { saveSettings, settings } = await import("../src/settings.ts");
const { createKey, SCOPES } = await import("../src/keys.ts");
const { explain } = await import("../src/explain.ts");

const PW = "a-long-test-password";
const boss = new Browser(), anna = new Browser(), ben = new Browser(), lim = new Browser(), guest = new Browser();
const uid = (n: string): number => db.value("SELECT id FROM users WHERE username = ?", n);
const user = (n: string) => db.get("SELECT * FROM users WHERE username = ?", n)!;
const access = (n: string) => new Access(user(n));
const group = (n: string): number => db.value("SELECT id FROM groups WHERE name = ?", n);
const setGroup = (n: string, g: number) => db.run("UPDATE users SET group_id = ? WHERE id = ?", g, uid(n));
const topic = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!;
let open = 0, team = 0, looks = 0, people = 0;

before(async () => {
  await listen(server);
  const first = await boss.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  assert.equal(first.location, "/admin/start");
  for (const [n, b] of [["Anna", anna], ["Ben", ben], ["Lim", lim], ["Second", new Browser()]] as const) { await b.post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  await boss.post("/admin/forums/new", { type: "forum", title: "Open", voting: "on", ...Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply", "3-view", "3-topic", "3-reply", "3-moderate"].map((x) => [`r-${x}`, "on"])) });
  await boss.post("/admin/forums/new", { type: "forum", title: "Team room", ...Object.fromEntries(["3-view", "3-topic", "3-reply"].map((x) => [`r-${x}`, "on"])) });
  [open, team] = db.all("SELECT id FROM nodes ORDER BY id").map((n) => n.id);
  await boss.post("/admin/groups", { name: "Designers" }); looks = group("Designers");
  await boss.post("/admin/groups", { name: "Hosts" }); people = group("Hosts");
  assert.equal((await boss.post(`/admin/groups/${looks}/rights`, { areas: "1", area: "looks" })).status, 303);
  assert.equal((await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "members" })).status, 303);
});
after(() => { server.close(); server.closeAllConnections(); });

/* ---------- Asking for the password ---------- */

test("The administration asks for the password, and what was sent isn't lost", async () => {
  const b = new Browser(); b.confirms = false;
  await b.post("/login", { name: "Boss", password: PW });
  const r = await b.get("/admin/groups?x=1");
  assert.deepEqual([r.status, r.location], [303, `/admin/confirm?next=${encodeURIComponent("/admin/groups?x=1")}`]);
  assert.match((await b.get(r.location)).text, /data-keycard="shield"[\s\S]*name="current"/);
  const card = await b.post("/admin/confirm", { next: "/admin/groups", current: "wrong password" }, { "x-card": "1" });
  assert.equal(card.status, 422); assert.match(card.text, /class="key-note"><p class="note bad" role="alert">The current password is wrong/);
  assert.equal((await b.post("/admin/confirm", { next: "/admin/groups", current: "wrong password" })).status, 422);
  assert.equal((await b.get("/admin")).status, 303, "still closed");
  // A form that came too late
  const late = await b.post("/admin/labels", { name: "Späte <b>Idee</b>", color: "2" });
  assert.equal(late.status, 403);
  assert.equal(db.get("SELECT 1 FROM labels WHERE name LIKE 'Sp%'"), undefined);
  const body = /name="body" value="([^"]*)"/.exec(late.text)![1].replaceAll("&amp;", "&"), to = /name="to" value="([^"]*)"/.exec(late.text)![1];
  const again = await b.post("/admin/confirm", { next: "/admin", to, body, current: PW });
  assert.match(again.text, /action="\/admin\/labels"/); assert.match(again.text, /value="Späte &lt;b&gt;Idee&lt;\/b&gt;"/);
  assert.equal((await b.post("/admin/labels", { name: "Späte Idee", color: "2" })).status, 303);
  assert.equal((await b.get("/admin/confirm?next=//evil.example")).location, "/admin");
  assert.equal((await b.send("POST", "/admin/confirm", { current: PW }, { origin: "https://evil.example" })).status, 403);
});
test("It stays open with activity and closes without", async () => {
  const b = new Browser(); b.confirms = false;
  await b.post("/login", { name: "Boss", password: PW }); await b.post("/admin/confirm", { current: PW });
  const row: number = db.value("SELECT MAX(id) FROM sessions"), at = (min: number) => db.run("UPDATE sessions SET admin_at = ? WHERE id = ?", Date.now() - min * 60_000, row);
  at(50); assert.equal((await b.get("/admin")).status, 200);
  assert.ok(db.value("SELECT admin_at FROM sessions WHERE id = ?", row) > Date.now() - 60_000, "renewed");
  at(61); assert.equal((await b.get("/admin")).status, 303);
  assert.equal((await b.send("POST", "/admin/style/logo", Buffer.from("x"), { accept: "application/json" })).status, 403);
  assert.equal((await b.get("/")).status, 200, "the forum itself doesn't ask");
});
test("Who has no password logs in again, and members don't even see the question", async () => {
  const b = new Browser(); b.confirms = false;
  await b.post("/login", { name: "Boss", password: PW });
  db.run("UPDATE users SET no_password = 1 WHERE id = 1");
  assert.equal((await b.get("/admin")).status, 200, "a fresh login is enough");
  const row: number = db.value("SELECT MAX(id) FROM sessions");
  db.run("UPDATE sessions SET admin_at = NULL, created_at = ? WHERE id = ?", Date.now() - 3600_000, row);
  assert.match((await b.get((await b.get("/admin/groups")).location)).text, /action="\/admin\/confirm\/again"/);
  assert.equal((await b.post("/admin/confirm", {})).status, 422);
  assert.match((await b.post("/admin/labels", { name: "Lost" })).text, /wasn't saved/);
  const out = await b.post("/admin/confirm/again", { next: "/admin/groups" });
  assert.equal(out.location, `/login?next=${encodeURIComponent("/admin/groups")}`);
  assert.equal(db.get("SELECT 1 FROM sessions WHERE id = ?", row), undefined);
  db.run("UPDATE users SET no_password = 0 WHERE id = 1");
  assert.equal((await anna.get("/admin/confirm")).status, 403);
  assert.equal((await anna.get("/admin")).status, 403);
  assert.match((await guest.get("/admin")).location, /^\/login/);
});

test("With two-factor login, the password alone doesn't open it", async () => {
  const { base32, codeAt, stepAt } = await import("../src/totp.ts"), key = base32(Buffer.from("a secret of twenty b")), b = new Browser(); b.confirms = false;
  await b.post("/login", { name: "Boss", password: PW });
  db.run("UPDATE users SET totp_at = 1, totp_step = 0, totp_secret = ? WHERE id = 1", key);
  assert.equal((await b.post("/admin/confirm", { current: PW })).status, 422);
  assert.equal((await b.post("/admin/confirm", { current: PW, code: "000000" })).status, 422);
  assert.equal((await b.get("/admin")).status, 303);
  assert.equal((await b.post("/admin/confirm", { current: PW, code: codeAt(key, stepAt(Date.now())) })).status, 303);
  assert.equal((await b.get("/admin")).status, 200);
  db.run("UPDATE users SET totp_at = NULL, totp_secret = NULL WHERE id = 1");
});

/* ---------- Menu and search ---------- */

test("Every page of the administration has its place in the menu", async () => {
  const page = await boss.get("/admin/themes"), permissions = await boss.get("/admin/permissions");
  const parts: Record<string, typeof page> = { "/admin/permissions": permissions, "/admin/home": await boss.get("/admin/home") };
  for (const g of menu()) for (const p of g.pages) { assert.ok((p.under ? parts[p.under] : page).text.includes(`href="${p.href}`), p.href); assert.equal((await boss.get(p.href)).status, 200, p.href); }
  assert.equal(pageAt("/admin/forums/7/fields")!.page.href, "/admin/forums");
  assert.equal(pageAt("/admin/permissions/copy")!.page.href, "/admin/permissions/copy"); assert.equal(entryAt("/admin/permissions/copy")!.href, "/admin/permissions");
  assert.equal(pageAt("/admin/formsomething"), undefined);
  assert.deepEqual(areasAt("/admin/unknown"), ["full"]);
  const undo = addAdminPage("/admin/shop", "My shop");
  assert.match((await boss.get("/admin")).text, /href="\/admin\/shop">My shop/); undo();
  assert.doesNotMatch((await boss.get("/admin")).text, /My shop/);
});
test("The search finds fields by label, hint and answer, and leads to them", async () => {
  const find = async (q: string, b = boss) => [...(await b.get(`/admin/search?q=${encodeURIComponent(q)}`)).text.matchAll(/<h2 class="h3"><a href="([^"]+)">([^<]*)/g)].map((m) => [m[1], m[2]]);
  assert.ok((await find("links in the footer")).some(([h]) => h === "/admin/home/footer#f-footerLinks"));
  assert.ok((await find("own css")).some(([h]) => h.startsWith("/admin/style/css")));
  assert.ok((await find("stopforumspam")).some(([h]) => h === "/admin/settings/guard#f-spamDb"));
  assert.ok((await find("User-Agent")).some(([h]) => h === "/admin/settings/robots#f-blockedAgents"), "in the hint");
  assert.ok((await find("pin topics")).some(([h]) => h === "/admin/permissions#p-pin"));
  assert.ok((await find("two-factor")).some(([h]) => h === "/admin/members"), "a column of a table");
  assert.ok((await find("two hours nonsense")).length === 0);
  assert.ok((await find("MB per file")).some(([h]) => h.startsWith("/admin/groups/2/limits#")));
  for (const q of ["vote for topics", "MB per file", "upload", "permission"]) for (const [href] of await find(q)) {
    const [path, id] = href.replaceAll("&amp;", "&").split("#");
    if (id) assert.ok((await boss.get(path)).text.includes(` id="${id}"`), `${href} exists`);
  }
  await boss.post("/account/language", { language: "de" });
  db.run("UPDATE users SET language = 'de' WHERE id = 1");
  assert.ok((await find("registrierung")).some(([h]) => h === "/admin/settings/join#f-registration"), "in the language of the reader");
  db.run("UPDATE users SET language = '' WHERE id = 1");
  assert.match((await boss.get("/admin/search?q=%3Cscript%3Ealert(1)")).text, /&lt;script&gt;alert/);
  assert.equal((await anna.get("/admin/search?q=menu")).status, 403);
});

test("Each part of the settings has its own page and is saved by itself", async () => {
  const { settings } = await import("../src/settings.ts"), before = { ...settings() };
  for (const part of ["join", "names", "guard", "posts", "data", "robots", "mail"]) { const r = await boss.get(`/admin/settings/${part}`); assert.equal(r.status, 200, part); assert.match(r.text, new RegExp(`href="/admin/settings/${part}" aria-current="page"`)); }
  for (const part of ["forum", "nothing", "constructor"]) assert.equal((await boss.get(`/admin/settings/${part}`)).status, 404, part);
  assert.equal((await anna.get("/admin/settings/guard")).status, 403);
  assert.equal((await boss.post("/admin", { part: "names", nameChange: "1", nameWait: "30", nameShow: "90" })).location, "/admin/settings/names");
  assert.deepEqual({ ...settings(), nameChange: "", nameWait: "", nameShow: "" }, { ...before, nameChange: "", nameWait: "", nameShow: "" }, "nothing else changes");
  assert.equal(settings().nameWait, "30"); assert.equal((await boss.post("/admin", { part: "//evil.example" })).location, "/admin/settings");
  assert.match((await boss.get("/admin/forums/new?type=forum")).text, /<details class="folds">[\s\S]*name="private"[\s\S]*<\/details>/);
});

/* ---------- First steps ---------- */

test("The guide after the setup", async () => {
  assert.equal(settings().guide, "open");
  assert.match((await boss.get("/admin")).text, /Continue with the first steps/);
  assert.equal((await boss.post("/admin/start/name", { name: "", tagline: "x" })).status, 422);
  assert.equal((await boss.post("/admin/start/name", { name: "Holz", tagline: "All about wood" })).location, "/admin/start?step=mail");
  assert.deepEqual([settings().name, settings().tagline], ["Holz", "All about wood"]);
  assert.equal((await boss.get("/admin/start?step=mail")).status, 200);
  assert.equal((await boss.post("/admin/start/forums", { set: "help" })).status, 422);
  const before: number = db.value("SELECT COUNT(*) FROM nodes");
  const r = await boss.post("/admin/start/forums", { set: "help", on: "0-0", "title-0-0": "What's new <b>" });
  assert.equal(r.location, "/admin/start?step=people");
  assert.equal(db.value("SELECT COUNT(*) FROM nodes"), before + 2);
  const n = db.get("SELECT * FROM nodes ORDER BY id DESC LIMIT 1")!;
  assert.equal(n.title, "What's new <b>");
  assert.deepEqual([access("Anna").can("topic", n.id), access("Anna").can("reply", n.id), new Access(null).can("view", n.id), new Access(null).can("reply", n.id)], [false, true, true, false]);
  await boss.post("/admin/start/people", { registration: "1", invites: "staff", approval: "0" });
  assert.equal(settings().guide, "done");
  assert.doesNotMatch((await boss.get("/admin")).text, /Continue with the first steps/);
  assert.equal((await boss.get("/admin/start")).status, 200, "still there");
  for (const n of db.all("SELECT id FROM nodes WHERE id > ? ORDER BY id DESC", team)) db.run("DELETE FROM nodes WHERE id = ?", n.id);
});

/* ---------- Limited administrators ---------- */

test("Limited administrators only get into their areas", async () => {
  setGroup("Lim", looks);
  assert.equal((await lim.get("/admin")).location, "/admin/home");
  const page = (await lim.get("/admin/home")).text;
  assert.match(page, /href="\/admin\/style"/); assert.doesNotMatch(page, /href="\/admin\/(members|system|forums)"/);
  for (const p of ["/admin/members", "/admin/groups", "/admin/system", "/admin/extensions", "/admin/webhooks", "/admin/logins", "/admin/forums", "/admin/rules", "/admin/stats", "/admin/labels", "/admin/start", "/admin/permissions", `/admin/groups/${looks}/rights`]) assert.equal((await lim.get(p)).status, 403, p);
  for (const p of ["/admin", "/admin/test-mail", "/admin/start/forums", "/admin/members/2/group", "/admin/members/1/link", "/admin/system/backup", "/admin/system/maintenance", "/admin/extensions/x", "/admin/groups", `/admin/groups/${looks}/rights`, "/admin/permissions/copy", "/admin/ranks", "/admin/logins/services", "/admin/webhooks", "/admin/forums/new", "/admin/warnings/type"]) assert.equal((await lim.post(p, { group: "4", area: "members", areas: "1" })).status, 403, p);
  assert.equal((await lim.post("/admin/home", { tagline: "By Lim" })).status, 303);
  assert.doesNotMatch((await lim.get("/admin/search?q=registration")).text, /f-registration/);
  const key = createKey(uid("Lim"), "x", Object.keys(SCOPES), 30);
  assert.equal(new Access(user("Lim"), new Set(Object.keys(SCOPES))).areas.size, 0); assert.ok(key);
  // Protected like the team, although not part of it
  setGroup("Ben", 3);
  assert.equal((await ben.post(`/member/${uid("Lim")}/ban`, { reason: "x" })).status, 403);
  setGroup("Ben", 2);
});
test("Every route of the administration refuses members and other areas", async () => {
  setGroup("Lim", looks);
  const { readFileSync, readdirSync } = await import("node:fs");
  let n = 0;
  for (const f of readdirSync("src/routes")) for (const m of readFileSync(`src/routes/${f}`, "utf8").matchAll(/\b(get|post)\("(\/admin[^"]*)"/g)) {
    const path = m[2].replace(":id", "1").replace(/:\w+/g, "x"), who = areasAt(path);
    n++;
    assert.equal((await anna.send(m[1].toUpperCase(), path, m[1] === "post" ? {} : undefined)).status, 403, `${m[1]} ${path} for members`);
    assert.ok([303, 401].includes((await guest.send(m[1].toUpperCase(), path, m[1] === "post" ? {} : undefined)).status), `${path} for guests`);
    if (!who.includes("looks")) assert.equal((await lim.send(m[1].toUpperCase(), path, m[1] === "post" ? {} : undefined)).status, path === "/admin" && m[1] === "get" ? 303 : 403, `${m[1]} ${path} for other areas`);
  }
  assert.ok(n > 80, String(n));
});
test("Nobody raises rights beyond their own, and full administrators are out of reach", async () => {
  setGroup("Lim", people); setGroup("Second", 4);
  const b = uid("Ben"), refused = async (path: string, body: Record<string, string>, what: string) => assert.equal((await lim.post(path, body)).status, 403, what);
  await refused(`/admin/members/${b}/group`, { group: "4" }, "make an administrator");
  await refused(`/admin/members/${b}/group`, { group: "3" }, "make a moderator");
  await refused(`/admin/members/${b}/group`, { group: String(looks) }, "give another area");
  await refused(`/admin/members/${uid("Lim")}/group`, { group: "2" }, "own group");
  for (const n of ["Boss", "Second"]) { await refused(`/admin/members/${uid(n)}/group`, { group: "2" }, n); await refused(`/admin/members/${uid(n)}/link`, {}, n); await refused(`/admin/members/${uid(n)}/2fa`, {}, n); }
  for (const n of ["Boss", "Second"]) await refused(`/admin/members/${uid(n)}/name`, { username: "Taken-over" }, n);
  assert.equal((await lim.get(`/admin/members/${uid("Boss")}/name`)).status, 403);
  await refused("/admin/groups", { name: "Sneaky", staff: "on" }, "a team group");
  await refused(`/admin/groups/${people}/rights`, { areas: "1", area: "forums" }, "more areas for the own group");
  await refused(`/admin/groups/${people}/limits`, { file: "400", quota: "900000" }, "more space");
  await refused("/admin/groups/3/limits", { file: "1", quota: "1" }, "moderators");
  // A group that sees more than Lim does
  await boss.post("/admin/groups", { name: "Insiders" }); const inside = group("Insiders");
  db.run("UPDATE permissions SET view = 1 WHERE group_id = ? AND node_id = ?", inside, team);
  await refused(`/admin/groups/${inside}/members`, { name: "Lim", action: "add" }, "a hidden forum");
  await refused(`/admin/groups/${inside}`, { name: "Insiders", joining: "open" }, "opening it for everyone");
  await refused(`/admin/members/${b}/group`, { group: String(inside) }, "as a main group");
  await boss.post(`/admin/groups/${inside}/members`, { name: "Ben", action: "add" });
  await refused(`/admin/members/${b}/link`, {}, "taking over an account that sees more");
  await boss.post(`/admin/groups/${inside}/members`, { name: "Ben", action: "remove" });
  // Finer rights
  db.run("INSERT INTO fine_rights (group_id, name, value) VALUES (?, 'poll', 0)", people);
  await refused("/admin/groups/2/rights", { poll: "1" }, "polls for members");
  assert.equal((await lim.post("/admin/groups/2/rights", { poll: "0" })).status, 303, "less is fine");
  assert.equal((await boss.post("/admin/groups/2/rights", { poll: "" })).status, 303);
  db.run("DELETE FROM fine_rights");
  // What they are there for
  assert.equal((await lim.post(`/admin/members/${b}/link`)).status, 200);
  assert.equal((await lim.post(`/admin/members/${b}/group`, { group: String(people) })).status, 303, "the same rights");
  assert.equal((await boss.post(`/admin/members/${b}/group`, { group: "2" })).status, 303);
  const list = (await lim.get("/admin/members")).text;
  assert.doesNotMatch(list, new RegExp(`action="/admin/members/${uid("Second")}/`));
  assert.doesNotMatch((await lim.get(`/admin/members/${uid("Second")}`)).text, new RegExp(`action="/admin/members/${uid("Second")}/`), "to look at, not to change");
  assert.doesNotMatch((await lim.get(`/admin/members/${b}`)).text, /<option value="4"/); assert.match((await lim.get(`/admin/members/${b}`)).text, new RegExp(`action="/admin/members/${b}/group"`));
  setGroup("Second", 2);
});
test("Administrators of forums can't open what they can't see", async () => {
  await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "forums" });
  db.run("UPDATE permissions SET view = 0 WHERE group_id = ? AND node_id = ?", people, team);
  setGroup("Lim", people);
  assert.doesNotMatch((await lim.get("/admin/forums")).text, /Team room/);
  assert.doesNotMatch((await lim.get("/admin/permissions/copy")).text, /Team room/);
  for (const p of ["", "/rights", "/fields", "/delete"]) assert.equal((await lim.send(p === "/delete" ? "POST" : "GET", `/admin/forums/${team}${p}`, p === "/delete" ? {} : undefined)).status, 404, p);
  assert.equal((await lim.post(`/admin/forums/${team}`, { title: "Mine", [`r-${people}-view`]: "on" })).status, 404);
  const keep = Object.fromEntries(["1-view", "2-view", "2-topic", "2-reply", "3-view", "3-topic", "3-reply", "3-moderate"].map((x) => [`r-${x}`, "on"]));
  await lim.post(`/admin/forums/${open}`, { title: "Open", voting: "on", ...keep, [`r-${people}-view`]: "on", [`r-${people}-reply`]: "on", [`r-${people}-topic`]: "on", [`r-${people}-moderate`]: "on", "r-2-moderate": "on" });
  const mod = (g: number) => db.value("SELECT moderate FROM permissions WHERE node_id = ? AND group_id = ?", open, g);
  assert.deepEqual([mod(people), mod(2), mod(3)], [0, 0, 1], "can't be switched on, but what was there stays");
  assert.equal((await lim.post("/admin/permissions/copy", { from: String(open), to: String(team) })).status, 422);
  assert.match((await lim.get(`/admin/permissions/check?name=Ben&forum=${team}&right=view`)).text, /Choose a forum/);
  await lim.post("/admin/forums/new", { type: "forum", title: "By Lim", "r-2-view": "on", "r-2-moderate": "on" });
  const n = db.get("SELECT * FROM nodes WHERE title = 'By Lim'")!;
  assert.deepEqual(Object.values(db.get("SELECT view, moderate FROM permissions WHERE node_id = ? AND group_id = 2", n.id)!), [1, 0]);
  db.run("DELETE FROM nodes WHERE id = ?", n.id);
  await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "members" });
});
test("Limited administrators don't learn the names of hidden forums anywhere else", async () => {
  await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "forums" });
  db.run("UPDATE permissions SET view = 0 WHERE group_id = ? AND node_id = ?", people, team); setGroup("Lim", people);
  const questions = `/admin/forums/${team}/questions`, before = db.value("SELECT questions FROM nodes WHERE id = ?", team);
  assert.equal((await boss.get(questions)).status, 200);
  assert.deepEqual([(await lim.get(questions)).status, (await lim.post(questions, { text: "Mine", type: "text" })).status, (await lim.post(`${questions}/1/delete`, { was: "x" })).status], [404, 404, 404]);
  assert.equal(db.value("SELECT questions FROM nodes WHERE id = ?", team), before);
  assert.equal((await lim.get(`/admin/forums/${open}/questions`)).status, 200);

  const hidden = F.createTopic(team, uid("Boss"), "Secret plans", "x"); F.logAction(uid("Boss"), "Topic locked", "Secret plans", `/topic/${hidden}`, team);
  assert.match((await boss.get("/admin")).text, /Secret plans/); assert.match((await boss.get("/admin/stats")).text, /Team room/);
  await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "general" });
  const first = await lim.get("/admin"); assert.equal(first.status, 200); assert.doesNotMatch(first.text, /Secret plans|Latest actions/);
  const choices = async (path: string, name: string) => {
    const mine = await lim.get(path), full = (await boss.get(path)).text;
    assert.equal(mine.status, 200, path); assert.doesNotMatch(mine.text, /Team room/, path); assert.match(full, /Team room/, path);
    if (name) assert.match(mine.text, new RegExp(`name="${name}"[^]*?<option value="${open}"`), path);
  };
  await choices("/admin/stats", ""); await choices("/admin/settings/join", "introForum");
  // What somebody else has chosen isn't lost when they save the page
  const old = settings().introForum; saveSettings({ introForum: String(team) });
  const page = (await lim.get("/admin/settings/join")).text; assert.match(page, new RegExp(`<option value="${team}" selected>A forum that you can(&#39;|')t see<`)); assert.doesNotMatch(page, /Team room/);
  assert.doesNotMatch((await boss.get("/admin/settings/join")).text, /A forum that you can/); saveSettings({ introForum: old });
  await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "looks" });
  await choices("/admin/home", "newsForum"); await choices("/admin/widgets/new?type=latest", "s-forum");
  const blocks = { title: "Page", "b0-type": "topics", do: "add-0", add: "text" };
  const mine = (await lim.post("/admin/pages/own/new", blocks)).text, full = (await boss.post("/admin/pages/own/new", blocks)).text;
  assert.match(mine, /name="b0-forum"/); assert.doesNotMatch(mine, /Team room/); assert.match(full, /Team room/);
  F.setTopicDeleted(topic(hidden), true, uid("Boss")); await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "members" });
});
test("One full administrator always remains", async () => {
  assert.equal(isLastAdmin(user("Boss")), true);
  setGroup("Second", 4);
  assert.equal(isLastAdmin(user("Boss")), false);
  db.run("UPDATE users SET banned_at = 1 WHERE username = 'Second'");
  assert.equal(isLastAdmin(user("Boss")), true, "a banned one can't help");
  db.run("UPDATE users SET banned_at = NULL WHERE username = 'Second'"); setGroup("Second", looks);
  assert.equal(isLastAdmin(user("Boss")), true, "limited ones don't count");
  assert.equal((await boss.post("/admin/members/1/group", { group: "2" })).status, 403);
  assert.equal((await boss.post("/admin/groups/4/rights", { areas: "1" })).status, 404);
  setGroup("Second", 2);
  await boss.post("/admin/groups", { name: "Club" });
  db.run("UPDATE groups SET joining = 'open' WHERE name = 'Club'");
  assert.equal((await boss.post(`/admin/groups/${group("Club")}/rights`, { areas: "1", area: "members" })).status, 422, "nobody becomes an administrator by joining");
  db.run("UPDATE groups SET areas = 'members' WHERE name = 'Club'");
  assert.equal((await anna.post(`/groups/${group("Club")}/join`)).status, 404);
  db.run("INSERT INTO user_groups VALUES (?, ?, 0, 1)", uid("Anna"), group("Club"));
  assert.equal(access("Anna").areas.size, 0, "not even if it says so in the database");
  await boss.post(`/admin/groups/${group("Club")}/delete`);
});
test("Two-factor login counts for limited administrators, too", async () => {
  setGroup("Lim", looks); saveSettings({ staff2fa: "1" });
  assert.equal((await lim.get("/admin/home")).location, "/account/security");
  saveSettings({ staff2fa: "0" });
  assert.equal((await lim.get("/admin/home")).status, 200);
  setGroup("Lim", 2);
});

/* ---------- Finer rights ---------- */

const only = (rights: Record<string, number>, node: number | null = null, g = 2) => { db.run("DELETE FROM fine_rights"); for (const [k, v] of Object.entries(rights)) db.run("INSERT INTO fine_rights (group_id, node_id, name, value) VALUES (?, ?, ?, ?)", g, node, k, v); };
test("Finer rights hold in the pages, the API and wherever else something is written", async () => {
  const t = F.createTopic(open, uid("Ben"), "Shelves", "How do you build them?", { poll: { question: "Which?", options: ["Oak", "Pine"], multi: false, days: 0 } }), first = topic(t).first_post_id;
  const mine = F.createReply(topic(t), uid("Anna"), "Mine", false), option = String(db.value("SELECT MIN(id) FROM poll_options WHERE topic_id = ?", t));
  const token = createKey(uid("Anna"), "Test", Object.keys(SCOPES), 30), json = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const call = (method: string, path: string, body: object = {}) => guest.send(method, `/api/v1${path}`, Buffer.from(JSON.stringify(body)), json);
  const up = (name: string) => anna.send("POST", `/files?name=${name}`, Buffer.from("a,b"), { accept: "application/json", "content-type": "application/octet-stream" });
  const file = JSON.parse((await up("list.csv")).text).markdown as string;
  only({ edit: 0, delete: 0, attach: 0, poll: 0, vote: 0, react: 0, message: 0 });
  assert.equal((await anna.get(`/post/${mine}/edit`)).status, 403);
  assert.equal((await anna.post(`/post/${mine}/edit`, { body: "New" })).status, 403);
  assert.equal((await call("PATCH", `/posts/${mine}`, { text: "New" })).status, 403);
  assert.equal((await anna.post(`/post/${mine}/delete`)).status, 403);
  assert.equal((await call("DELETE", `/posts/${mine}`)).status, 403);
  assert.equal((await up("b.csv")).status, 422);
  assert.equal((await anna.post(`/topic/${t}/reply`, { body: `Look ${file}` })).status, 422);
  assert.equal((await call("POST", `/topics/${t}/posts`, { text: `Look ${file}` })).status, 422);
  assert.equal((await call("POST", "/topics", { forum: open, title: "With a file", text: `Look ${file}` })).status, 422);
  assert.equal((await anna.post("/new-topic", { forum: String(open), title: "With a poll", body: "Hello there", question: "Yes?", options: "a\nb" })).status, 422);
  assert.equal((await anna.post(`/topic/${t}/vote`, { option })).status, 403);
  assert.equal((await anna.post(`/topic/${t}/support`, { on: "1" })).status, 403);
  assert.equal((await anna.post(`/post/${first}/react`, { type: "thanks" })).status, 403);
  assert.equal((await call("PUT", `/posts/${first}/reaction`, { type: "thanks" })).status, 403);
  assert.equal((await anna.get("/messages/new")).status, 403);
  assert.equal((await anna.post("/messages/new", { to: "Ben", title: "Hello", body: "Hi Ben" })).status, 403);
  const page = (await anna.get(`/topic/${t}`)).text;
  assert.doesNotMatch(page, new RegExp(`/post/${mine}/(edit|delete)"|/topic/${t}/(vote|support)"|/post/${first}/react"|data-upload`));
  assert.doesNotMatch((await anna.get(`/new-topic?forum=${open}`)).text, /Add a poll/);
  assert.doesNotMatch((await anna.get(`/member/${uid("Ben")}`)).text, /messages\/new/);
  // Answering and the rest still work
  const chat = F.startConversation(uid("Ben"), [uid("Anna")], "Hello", "Hi Anna");
  assert.equal((await anna.post(`/messages/${chat}`, { body: "Hi Ben" })).status, 303);
  assert.equal((await anna.post(`/messages/${chat}`, { body: file })).status, 422);
  assert.equal((await anna.post(`/topic/${t}/reply`, { body: "Without a file" })).status, 303);
  // A reaction from before can be taken back, but not changed
  F.react(db.get("SELECT * FROM posts WHERE id = ?", first)!, uid("Anna"), "thanks");
  assert.equal((await anna.post(`/post/${first}/react`, { type: "helpful" })).status, 403);
  assert.equal((await anna.post(`/post/${first}/react`, { type: "thanks" })).status, 303);
  assert.equal(db.value("SELECT COUNT(*) FROM reactions WHERE user_id = ?", uid("Anna")), 0);
  // Without any setting it is as it always was
  only({});
  assert.equal((await anna.post(`/topic/${t}/vote`, { option })).status, 303);
  assert.equal((await call("PUT", `/posts/${first}/reaction`, { type: "thanks" })).status, 200);
  assert.equal((await call("PATCH", `/posts/${mine}`, { text: `Now with ${file}` })).status, 200);
  only({ attach: 0 });
  assert.equal((await call("PATCH", `/posts/${mine}`, { text: `Still with ${file}` })).status, 200, "a file that is there already stays");
  only({ edit: 1, delete: 0 });
  assert.equal((await call("DELETE", `/posts/${mine}`)).status, 403);
  only({});
});
test("A forum, further groups and the time for changes", async () => {
  const t = topic(F.createTopic(open, uid("Ben"), "Second one", "Something")), p = F.createReply(t, uid("Anna"), "Mine", false), edit = async () => (await anna.get(`/post/${p}/edit`)).status;
  only({ react: 0 }, open);
  assert.deepEqual([access("Anna").fine("react", open), access("Anna").fine("react", team), access("Anna").fine("react")], [false, true, true]);
  // Further groups only add what they say
  await boss.post("/admin/groups", { name: "Friends" }); const g = group("Friends"); db.run("DELETE FROM fine_rights WHERE group_id = ?", g);
  db.run("INSERT INTO user_groups VALUES (?, ?, 0, 1)", uid("Anna"), g);
  assert.equal(access("Anna").fine("react", open), false, "nothing set in the further group");
  db.run("INSERT INTO fine_rights (group_id, node_id, name, value) VALUES (?, NULL, 'react', 1)", g);
  assert.equal(access("Anna").fine("react", open), true);
  only({ minutes: 60 });
  db.run("UPDATE posts SET created_at = ? WHERE id = ?", Date.now() - 30 * 60_000, p); assert.equal(await edit(), 200);
  db.run("UPDATE posts SET created_at = ? WHERE id = ?", Date.now() - 90 * 60_000, p); assert.equal(await edit(), 403);
  db.run("INSERT INTO fine_rights (group_id, node_id, name, value) VALUES (?, ?, 'minutes', 0)", 2, open); assert.equal(await edit(), 200, "always in this forum");
  only({}); saveSettings({ editMinutes: "15" }); assert.equal(await edit(), 403, "the setting for everybody");
  db.run("INSERT INTO fine_rights (group_id, node_id, name, value) VALUES (?, NULL, 'minutes', 0)", g); assert.equal(await edit(), 200, "the best of all groups");
  saveSettings({ editMinutes: "0" }); only({});
  await boss.post(`/admin/groups/${g}/members`, { name: "Anna", action: "remove" });
});
test("Scheduled topics follow the rights at the time they appear", () => {
  only({}); setGroup("Ben", 3);
  schedule(uid("Ben"), open, "Later", "Text", { labelIds: [], poll: { question: "Q", options: ["a", "b"], multi: false, days: 0 } }, 1);
  only({ poll: 0 }, null, 3);
  assert.equal(publish(db.get("SELECT * FROM scheduled WHERE title = 'Later'")!), 0);
  assert.match(db.value("SELECT error FROM scheduled WHERE title = 'Later'"), /no longer allowed/);
  only({}); assert.ok(publish(db.get("SELECT * FROM scheduled WHERE title = 'Later'")!)); setGroup("Ben", 2);
});
test("Finer rights are set on the pages", async () => {
  await boss.post("/admin/groups/2/rights", { react: "0", minutes: "15" });
  await boss.post(`/admin/forums/${open}/rights`, { "2-react": "1", "3-poll": "0" });
  assert.deepEqual(db.all("SELECT group_id, node_id, name, value FROM fine_rights ORDER BY name, COALESCE(node_id, 0)").map((r) => Object.values(r).join()), ["2,,minutes,15", `3,${open},poll,0`, "2,,react,0", `2,${open},react,1`]);
  assert.equal((await boss.get(`/admin/forums/${open}/rights`)).location, `/admin/permissions?place=${open}&who=2`);
  assert.match((await boss.get(`/admin/permissions?place=${open}&who=2`)).text, /name="2-react" value="1" checked/);
  await boss.post("/admin/groups/2/rights", { react: "", minutes: "" }); await boss.post(`/admin/forums/${open}/rights`, { "2-react": "", "3-poll": "" });
  assert.equal(db.value("SELECT COUNT(*) FROM fine_rights"), 0);
  assert.equal((await boss.post("/admin/groups/1/rights", { react: "1" })).status, 404);
  assert.ok(db.value("SELECT COUNT(*) FROM mod_log WHERE action LIKE 'Permissions%'") >= 4);
  // New groups start like the one they are made from
  only({ poll: 0 }); await boss.post("/admin/groups", { name: "Fresh" });
  assert.equal(db.value("SELECT value FROM fine_rights WHERE group_id = ? AND name = 'poll'", group("Fresh")), 0); only({});
});

/* ---------- Copying and explaining ---------- */

test("Copying permissions shows first what changes", async () => {
  only({ poll: 0 }, open);
  const see = await boss.get(`/admin/permissions/copy?from=${open}&to=${team}`), rights = () => JSON.stringify([db.all("SELECT * FROM permissions WHERE node_id = ? ORDER BY group_id", team).map((r) => ({ ...r, node_id: 0 })), db.all("SELECT * FROM fine_rights WHERE node_id = ?", team).map((r) => r.name)]);
  const before = rights();
  assert.match(see.text, /What will change/); assert.match(see.text, /<td[^>]*>Guests<\/td><td[^>]*>Read<\/td><td[^>]*>No<\/td><td[^>]*><b>Yes/); assert.match(see.text, /<td[^>]*>Create polls<\/td>/);
  assert.equal(rights(), before, "nothing happened yet");
  assert.equal((await boss.post("/admin/permissions/copy", { from: String(open), to: String(open) })).status, 422);
  assert.equal((await boss.post("/admin/permissions/copy", { from: String(open), to: String(team) })).status, 303);
  assert.deepEqual(db.all("SELECT group_id, view, topic, reply, moderate FROM permissions WHERE node_id = ? ORDER BY group_id", team), db.all("SELECT group_id, view, topic, reply, moderate FROM permissions WHERE node_id = ? ORDER BY group_id", open));
  assert.match((await boss.get(`/admin/permissions/copy?from=${open}&to=${team}`)).text, /the same already/);
  only({}); db.run("UPDATE permissions SET view = 0, topic = 0, reply = 0 WHERE node_id = ? AND group_id <> 3", team);
});
test("The explanation always agrees with what really happens", async () => {
  const text = (n: string | null, node: number, r: any) => { const e = inLanguage("en", () => explain(n ? user(n) : null, node, r)); return { yes: e.yes, why: e.why.map((w) => w.text.s.replace(/<[^>]+>/g, "")).join(" ") }; };
  for (const setup of [() => only({}), () => only({ edit: 0, react: 0, vote: 0 }), () => { only({ poll: 0 }, open); saveSettings({ rulesSince: String(Date.now()) }); }, () => { saveSettings({ rulesSince: "0" }); setGroup("Ben", 3); }]) {
    setup();
    for (const n of ["Boss", "Anna", "Ben"]) for (const node of [open, team]) for (const r of ["view", "topic", "reply", "moderate"] as const) assert.equal(text(n, node, r).yes, access(n).can(r, node), `${n} ${node} ${r}`);
  }
  setGroup("Ben", 2); only({ react: 0 }, open);
  assert.match(text("Anna", open, "react").why, /Main group “Members”: not allowed in this forum/);
  assert.match(text("Anna", team, "view").why, /not allowed/);
  assert.match(text(null, open, "reply").why, /only read/);
  db.run("UPDATE users SET banned_at = 1 WHERE username = 'Ben'");
  assert.deepEqual([text("Ben", open, "reply").yes, text("Ben", open, "view").yes, text("Ben", team, "view").yes], [false, true, false]);
  assert.match(text("Ben", open, "reply").why, /banned/); db.run("UPDATE users SET banned_at = NULL WHERE username = 'Ben'");
  saveSettings({ approval: "10" }); assert.match(text("Anna", open, "reply").why, /wait for a moderator/); saveSettings({ approval: "0" });
  only({ minutes: 60 }); assert.match(text("Anna", open, "edit").why, /Only for 1 hour/); only({});
  const page = await boss.get(`/admin/permissions/check?name=anna&forum=${open}&right=topic`);
  assert.match(page.text, /<h2[^>]*>Yes<\/h2>/); assert.match((await boss.get(`/admin/permissions/check?name=Nobody&forum=${open}&right=topic`)).text, /No member named Nobody/);
});

test("Without the right to start messages, neither profile nor card offers it", async () => {
  const offers = async (path: string) => /\/messages\/new\?to=/.test((await ben.get(path)).text), at = uid("Boss"), g = user("Ben").group_id;
  assert.deepEqual([await offers(`/member/${at}`), await offers(`/member/${at}/card`)], [true, true]);
  db.run("INSERT INTO fine_rights (group_id, node_id, name, value) VALUES (?, NULL, 'message', 0)", g);
  assert.deepEqual([await offers(`/member/${at}`), await offers(`/member/${at}/card`)], [false, false]);
  db.run("DELETE FROM fine_rights WHERE group_id = ? AND name = 'message' AND node_id IS NULL", g);
});

test("Managing: the list of members filters, a member has a page, forums move in their rows", async () => {
  const list = async (query: string) => [...(await boss.get(`/admin/members?${query}`)).text.matchAll(/href="\/admin\/members\/\d+"><b>([^<]+)</g)].map((m) => m[1]);
  assert.ok((await list("")).includes("Anna")); assert.deepEqual(await list("name=ann"), ["Anna"]);
  assert.ok((await list("state=team")).includes("Boss")); assert.ok(!(await list("state=team")).includes("Anna")); assert.deepEqual(await list("state=banned"), []);
  assert.ok((await list("sort=name&state=nonsense&group=x")).length > 1, "unknown choices are ignored");
  assert.equal((await anna.get(`/admin/members/${uid("Anna")}`)).status, 403); assert.equal((await anna.post("/admin/members/new", { username: "Sneak", email: "sneak@mail.example", password: PW })).status, 403);
  assert.equal((await boss.post("/admin/members/new", { username: "x", email: "new@mail.example", password: PW })).status, 422);
  const made = await boss.post("/admin/members/new", { username: "Newcomer", email: "new@mail.example", password: PW });
  assert.equal(made.location, `/admin/members/${uid("Newcomer")}`); assert.equal(user("Newcomer").group_id, 2);
  const sheet = (await boss.get(made.location)).text;
  assert.match(sheet, /new@mail\.example/); assert.match(sheet, new RegExp(`action="/admin/members/${uid("Newcomer")}/group"`)); assert.match(sheet, new RegExp(`action="/member/${uid("Newcomer")}/ban"`));
  assert.doesNotMatch((await boss.get(`/admin/members/${uid("Boss")}`)).text, /\/group"|\/ban"/, "not for oneself");
  assert.equal((await boss.post(`/admin/members/${uid("Newcomer")}/group`, { group: "2", back: "1" })).location, `/admin/members/${uid("Newcomer")}`);
  assert.equal((await boss.get("/admin/members/99999")).status, 404);
  const a: number = db.run("INSERT INTO nodes (type, title, position) VALUES ('category', 'Move A', 900)").id, b: number = db.run("INSERT INTO nodes (type, title, position) VALUES ('category', 'Move B', 900)").id;
  const order = () => db.all("SELECT id FROM nodes WHERE parent_id IS NULL ORDER BY position, id").map((n) => n.id as number).filter((id) => id === a || id === b);
  assert.deepEqual(order(), [a, b]); assert.equal((await anna.post(`/admin/forums/${b}/move`, { to: "up" })).status, 403);
  await boss.post(`/admin/forums/${b}/move`, { to: "up" }); assert.deepEqual(order(), [b, a]);
  await boss.post(`/admin/forums/${b}/move`, { to: "up" }); await boss.post(`/admin/forums/${b}/move`, { to: "down" }); await boss.post(`/admin/forums/${a}/move`, { to: "down" }); assert.deepEqual(order(), [b, a], "the end stays the end");
  db.run("DELETE FROM nodes WHERE id IN (?, ?)", a, b);
});

test("Managing: several members at once, address and deleting, groups, logs, a place for a forum", async () => {
  for (const n of ["Bulk1", "Bulk2"]) await new Browser().post("/register", { username: n, email: `${n}@mail.example`, password: PW });
  const one = uid("Bulk1"), two = uid("Bulk2"), bulk = (who: InstanceType<typeof Browser>, what: string, members: number[], reason = "") => who.post("/admin/members/bulk", Buffer.from(`do=${what}&reason=${encodeURIComponent(reason)}${members.map((m) => `&member=${m}`).join("")}`) as any, { "content-type": "application/x-www-form-urlencoded" });
  assert.equal((await bulk(anna, "ban", [one], "Spam")).status, 403);
  assert.equal((await bulk(boss, "ban", [one, two])).status, 422, "a ban needs a reason"); assert.equal(user("Bulk1").banned_at, null);
  assert.equal((await bulk(boss, "ban", [one, two, uid("Boss"), 99999], "Spam")).status, 303); assert.ok(user("Bulk1").banned_at && user("Bulk2").banned_at); assert.equal(user("Boss").banned_at, null, "never oneself");
  await bulk(boss, "unban", [one, two]); assert.equal(user("Bulk1").banned_at, null);
  await bulk(boss, "group-3", [one, two]); assert.deepEqual([user("Bulk1").group_id, user("Bulk2").group_id], [3, 3]);
  assert.equal((await bulk(boss, "ban", [one], "No")).status, 303); assert.equal(user("Bulk1").banned_at, null, "the team isn't banned in passing");
  await bulk(boss, "group-2", [one, two]); assert.equal((await bulk(boss, "group-1", [one])).status, 404, "nobody becomes a guest"); assert.equal((await bulk(boss, "nonsense", [one])).status, 404);
  assert.equal((await boss.post(`/admin/members/${one}/email`, { email: "Bulk2@mail.example" })).status, 422, "taken");
  assert.equal((await anna.post(`/admin/members/${one}/email`, { email: "mine@mail.example" })).status, 403);
  assert.equal((await boss.post(`/admin/members/${one}/email`, { email: "Moved@mail.example", sure: "on" })).status, 303); assert.equal(user("Bulk1").email, "moved@mail.example");
  assert.equal((await anna.post(`/admin/members/${two}/delete`)).status, 403); assert.equal((await boss.post(`/admin/members/${uid("Boss")}/delete`)).status, 403, "not oneself");
  assert.equal((await boss.post(`/admin/members/${two}/delete`)).status, 303); assert.ok(db.get("SELECT deleted_at FROM users WHERE id = ?", two)!.deleted_at); assert.equal((await boss.get(`/admin/members/${two}`)).status, 404);
  assert.match((await boss.get("/admin/groups")).text, /href="\/admin\/groups\/2\/limits"/); assert.equal((await boss.get("/admin/groups/2/limits")).status, 200); assert.equal((await boss.get("/admin/groups/1/limits")).status, 404); assert.equal((await anna.get("/admin/groups/2/limits")).status, 403);
  assert.match((await boss.get("/admin/log")).text, /Account deleted/); assert.doesNotMatch((await boss.get("/admin/log?q=nothing-like-this")).text, /Account deleted/);
  for (const part of ["mail", "errors"]) assert.equal((await boss.get(`/admin/log?part=${part}`)).status, 200); assert.equal((await anna.get("/admin/log")).status, 403);
  const ids = ["A", "B", "C"].map((t) => db.run("INSERT INTO nodes (type, title, position) VALUES ('category', ?, 950)", `Place ${t}`).id), order = () => db.all("SELECT id FROM nodes WHERE parent_id IS NULL ORDER BY position, id").map((n) => n.id as number).filter((id) => ids.includes(id));
  const first = db.all("SELECT id FROM nodes WHERE parent_id IS NULL ORDER BY position, id").findIndex((n) => n.id === ids[0]);
  await boss.post(`/admin/forums/${ids[2]}/move`, { place: String(first) }); assert.deepEqual(order(), [ids[2], ids[0], ids[1]]);
  await boss.post(`/admin/forums/${ids[2]}/move`, { place: "9999" }); assert.deepEqual(order(), [ids[0], ids[1], ids[2]], "past the end is the end");
  db.run(`DELETE FROM nodes WHERE id IN (${ids.join(",")})`);
});

test("Every group of the menu has a symbol that exists", async () => {
  for (const path of ["/admin", "/admin/settings"]) assert.doesNotMatch((await boss.get(path)).text, /undefined/);
});

test("Forums: five levels at most, large numbers, long hints, and sorting without the hidden ones", async () => {
  const node = (id: number) => db.get("SELECT * FROM nodes WHERE id = ?", id)!, make = (title: string, parent: number | null = null, position = 900) => db.run("INSERT INTO nodes (type, title, parent_id, position) VALUES ('forum', ?, ?, ?)", title, parent, position).id;
  const a = make("Level A"), below = make("Level B", a), c = make("Level C"), save = (id: number, x: Record<string, string>) => boss.post(`/admin/forums/${id}`, { title: node(id).title, keep: "1", parent: String(node(id).parent_id ?? ""), position: "900", ...x });
  // Three more above it, then two levels don't fit any more
  const upper = make("Level D"), middle = make("Level E", upper), lower = make("Level F", middle); db.run("UPDATE nodes SET parent_id = ? WHERE id = ?", lower, c);
  const r = await save(a, { parent: String(c) }); assert.equal(r.status, 422); assert.match(r.text, /5 levels deep at most/); assert.equal(node(a).parent_id, null);
  assert.equal((await save(a, { parent: String(lower) })).status, 303, "five fit"); assert.equal((await save(lower, { parent: String(below) })).status, 422, "not inside itself");
  db.run("UPDATE nodes SET parent_id = NULL WHERE id = ?", a);
  assert.doesNotMatch((await boss.get(`/admin/forums/${a}`)).text, /Subforum of Level C/); assert.match((await boss.get(`/admin/forums/${c}`)).text, /Subforum of Level A/); assert.match((await boss.get(`/forum/${c}`)).text, /Level D[^]*Level E[^]*Level F/);
  // Where it happened before, saving moves nothing
  db.run("UPDATE nodes SET parent_id = ? WHERE id = ?", c, a);
  assert.match((await boss.get(`/admin/forums/${below}`)).text, new RegExp(`<option value="${a}" selected>`));
  assert.equal((await save(below, { description: "New words" })).status, 303); assert.equal(node(below).parent_id, a);

  assert.equal((await save(c, { position: "99999999999999999999", hint: "h".repeat(1400) })).status, 303); assert.equal(node(c).hint.length, 1400);
  assert.equal((await boss.post("/admin/fields", { title: "Far away", kind: "text", audience: "all", position: "99999999999999999999" })).status, 303);
  assert.equal((await boss.post("/admin/pages/own/new", { title: "Far away", position: "-99999999999999999999" })).status, 303);

  const list = ["H1", "H2", "AA", "BB", "CC"].map((t, i) => make(t, c, i)), order = () => db.all("SELECT title FROM nodes WHERE parent_id = ? AND id <> ? ORDER BY position, id", c, a).map((n) => n.title).join(" ");
  db.run("UPDATE nodes SET parent_id = NULL WHERE id = ?", a);
  await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "forums" }); setGroup("Lim", people);
  for (const id of list.slice(0, 2)) db.run("INSERT INTO member_rights (user_id, node_id, name, value) VALUES (?, ?, 'view', -1)", uid("Lim"), id);
  const move = (i: number, x: Record<string, string>) => lim.post(`/admin/forums/${list[i]}/move`, x);
  await move(2, { place: "2" }); assert.equal(order(), "H1 H2 BB CC AA");
  await move(2, { place: "1" }); assert.equal(order(), "H1 H2 BB AA CC");
  await move(4, { place: "0" }); assert.equal(order(), "H1 H2 CC BB AA");
  await move(2, { to: "up" }); assert.equal(order(), "H1 H2 CC AA BB"); await move(4, { to: "up" }); assert.equal(order(), "H1 H2 CC AA BB", "already the first one they see");
  for (const id of [...list, below, a, c]) db.run("DELETE FROM nodes WHERE id = ?", id); await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "members" });
});

test("The list of groups counts everybody once", async () => {
  const id = db.run("INSERT INTO groups (name) VALUES ('Counted')").id, n = async () => new RegExp(`members\\?group=${id}">(\\d+)<`).exec((await boss.get("/admin/groups")).text)![1];
  for (const who of ["Anna", "Ben"]) db.run("INSERT INTO user_groups VALUES (?, ?, 0, 1)", uid(who), id);
  assert.equal(await n(), "2"); const was = user("Anna").group_id; setGroup("Anna", id); assert.equal(await n(), "2");
  setGroup("Anna", was); db.run("DELETE FROM user_groups WHERE group_id = ?", id); db.run("DELETE FROM groups WHERE id = ?", id);
});

test("Limited administrators can't open private topics that they may not read", async () => {
  await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "forums" }); setGroup("Lim", people);
  const id = db.run("INSERT INTO nodes (type, title, private_topics) VALUES ('forum', 'Applications', 1)").id, left = () => db.value("SELECT private_topics FROM nodes WHERE id = ?", id);
  db.put("permissions", ["node_id", "group_id"], { node_id: id, group_id: people, view: 1, topic: 1, reply: 1, moderate: 0 });
  assert.equal((await lim.post(`/admin/forums/${id}`, { title: "Applications", keep: "1", private: "on" })).status, 303, "everything else can be changed");
  assert.equal((await lim.post(`/admin/forums/${id}`, { title: "Applications", keep: "1" })).status, 403); assert.equal(left(), 1);
  assert.equal((await boss.post(`/admin/forums/${id}`, { title: "Applications", keep: "1" })).status, 303); assert.equal(left(), 0);
  db.run("DELETE FROM nodes WHERE id = ?", id); await boss.post(`/admin/groups/${people}/rights`, { areas: "1", area: "members" });
});

/* ---------- What the log says about settings ---------- */

const logSince = (id: number) => db.all("SELECT action, target FROM mod_log WHERE id > ? ORDER BY id", id).map((l) => `${l.action} | ${l.target}`), lastLog = (): number => db.value("SELECT COALESCE(MAX(id), 0) FROM mod_log");

test("Every changed setting is in the log, with the old and the new value", async () => {
  saveSettings({ approval: "1", binDays: "0", hideReports: "3", spamDb: "0", registration: "1", welcomeText: "Hi", invites: "staff", introForum: "0", tagline: "Old", bannerText: "", newsForum: "0" });
  let from = lastLog();
  assert.equal((await anna.post("/admin", { part: "guard", approval: "0" })).status, 403); assert.deepEqual(logSince(from), []);
  await boss.post("/admin", { part: "guard", approval: "0", hideReports: "3", spamDb: "0" });
  assert.deepEqual(logSince(from), ["Settings changed | Approve new members' posts: 1 → 0"], "only what changed");
  from = lastLog(); await boss.post("/admin", { part: "guard", approval: "0" }); assert.deepEqual(logSince(from), []);
  await boss.post("/admin", { part: "data", binDays: "30" }); assert.deepEqual(logSince(from), ["Settings changed | Delete removed topics and posts for good: 0 → 30"]);
  from = lastLog(); await boss.post("/admin", { part: "join", registration: "0", invites: "staff", introForum: "0", welcomeText: "Two\nlines" });
  assert.deepEqual(logSince(from).sort(), ["Settings changed | Greeting for new members", "Settings changed | Registration: 1 → 0"], "long texts only by name");
  from = lastLog(); await boss.post("/admin", { part: "guard", signupCheck: "", signupQuestion: "Which wood?", signupAnswer: "oak-answer", recaptchaKey: "public-key", recaptchaSecret: "very-secret" });
  const secret = logSince(from).join("\n"); assert.match(secret, /Question at sign-up: – → Which wood\?/); assert.match(secret, /\| Accepted answers$/m); assert.match(secret, /\| reCAPTCHA: secret key$/m); assert.doesNotMatch(secret, /oak-answer|public-key|very-secret/);
  from = lastLog(); await boss.post("/admin/home", { tagline: "New", bannerText: "", newsForum: "0" }); await boss.post("/admin/home/footer", { footerText: "Since 1999", footerLinks: "", socialLinks: "" }); await boss.post("/admin/themes", { choice: "on" });
  assert.deepEqual(logSince(from), ["Settings changed | Heading: Old → New", "Settings changed | A few words about the forum: – → Since 1999", "Settings changed | Choice for members: 0 → 1"]);
  saveSettings({ registration: "1", signupQuestion: "", signupAnswer: "", recaptchaKey: "", recaptchaSecret: "", tagline: "", footerText: "", themeChoice: "0", binDays: "0" });
});

test("Labels, warnings, announcements, badges, fields, texts and notes leave an entry, too", async () => {
  const from = lastLog(), last = (table: string) => db.value(`SELECT MAX(id) FROM ${table}`) as number;
  await boss.post("/admin/labels", { name: "Oak", color: "1" }); await boss.post(`/admin/labels/${last("labels")}/delete`);
  await boss.post("/admin/warnings/type", { title: "Noise", points: "2", days: "1" }); await boss.post(`/admin/warnings/type/${last("warning_types")}/delete`);
  await boss.post("/admin/warnings/rule", { points: "77", days: "0" }); await boss.post("/admin/warnings/rule/77/delete");
  await boss.post("/admin/announcements", { text: "We move", days: "1" }); await boss.post(`/admin/announcements/${last("announcements")}/delete`);
  await boss.post("/admin/badges", { title: "Carver", icon: "d-star" }); await boss.post(`/admin/badges/${last("badges")}/delete`); await boss.post("/admin/ranks", { ranks: "5 Guest" });
  await boss.post("/admin/fields", { title: "Workshop", kind: "text", audience: "all" }); await boss.post(`/admin/fields/${last("profile_fields")}/delete`);
  assert.equal((await boss.post("/admin/texts", { language: "en", key: "Save", text: "Keep" })).status, 303); await boss.post("/admin/texts", { language: "en", key: "Save", text: "" });
  await boss.post(`/member/${uid("Ben")}/note`, { text: "Private words" }); await boss.post(`/member/${uid("Ben")}/note/${last("member_notes")}/delete`);
  assert.deepEqual(logSince(from), ["Label created | Oak", "Label deleted | Oak", "Template for warnings saved | Noise: 2 points", "Template for warnings deleted | Noise", "Automatic ban saved | 77 points: Permanent", "Automatic ban deleted | 77 points: Permanent",
    "Announcement published | We move", "Announcement deleted | We move", "Badge saved | Carver", "Badge deleted | Carver", "Ranks changed | Guest", "Profile field saved | Workshop", "Profile field deleted | Workshop",
    "Text of the interface changed | English: Save", "Text of the interface changed | English: Save", "Note for the team saved | Ben", "Note for the team deleted | Ben"]);
  const now = lastLog(); for (const p of ["labels", "warnings/type", "announcements", "badges", "fields"]) assert.equal((await boss.post(`/admin/${p}/99999/delete`)).status, 404); assert.equal(lastLog(), now);
  db.run("DELETE FROM ranks");
});

test("A refused setting shows the form again with what was typed", async () => {
  const r = await boss.post("/admin", { part: "guard", approval: "10", signupCheck: "recaptcha", signupQuestion: "Which <wood>?", signupAnswer: "", recaptchaKey: "my-key", recaptchaSecret: "typed-secret" });
  assert.equal(r.status, 422); assert.match(r.text, /role="alert">The question at sign-up needs an accepted answer/); assert.match(r.text, /action="\/admin"[\s\S]*name="part" value="guard"/);
  assert.match(r.text, /value="Which &lt;wood&gt;\?"/); assert.match(r.text, /value="my-key"/); assert.match(r.text, /value="10" selected/); assert.match(r.text, /<details class="folds" open>/);
  assert.doesNotMatch(r.text, /typed-secret|Leave empty to keep the saved one/); assert.notEqual(settings().approval, "10"); assert.equal(settings().signupQuestion, "");
});

test("Nobody shuts out their own browser", async () => {
  const agent = { "user-agent": "Mozilla/5.0 (Macintosh) Firefox/140.0" };
  for (const line of ["Mozilla", "firefox/1"]) {
    const r = await boss.post("/admin", { part: "robots", indexing: "1", blockAi: "1", blockedAgents: `NastyBot\n${line}\nabc` }, agent);
    assert.equal(r.status, 422); assert.match(r.text, new RegExp(`“${line}” is part of the name that your own browser sends`)); assert.match(r.text, new RegExp(`NastyBot\n${line}\nabc</textarea>`)); assert.equal(settings().blockedAgents, "");
  }
  assert.equal((await boss.post("/admin", { part: "robots", indexing: "1", blockAi: "1", blockedAgents: "NastyBot" }, agent)).status, 303); assert.equal(settings().blockedAgents, "NastyBot");
  saveSettings({ blockedAgents: "" });
});

test("A forum whose topics were merged into others can be deleted", async () => {
  const id = db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Left over')").id, gone = () => !db.get("SELECT 1 FROM nodes WHERE id = ?", id);
  const from = F.createTopic(id, uid("Anna"), "Went away", "Text"), to = F.createTopic(open, uid("Anna"), "Stays", "Text"), other = F.createTopic(id, uid("Anna"), "Still here", "Text"); F.mergeTopics(topic(from), topic(to));
  assert.equal((await anna.post(`/admin/forums/${id}/delete`)).status, 403);
  assert.equal((await boss.post(`/admin/forums/${id}/delete`)).status, 422); assert.ok(!gone(), "a real topic is left"); assert.equal(topic(from).forum_id, id);
  F.mergeTopics(topic(other), topic(to));
  assert.equal((await boss.post(`/admin/forums/${id}/delete`)).status, 303); assert.ok(gone());
  assert.equal(topic(from).forum_id, open); assert.equal((await anna.get(`/topic/${from}`)).location, `/topic/${to}`);
});
