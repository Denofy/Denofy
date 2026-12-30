import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { another } from "./database.ts";
import { Browser, listen } from "./browser.ts";

const dir = process.env.DATA_DIR!, backups = join(dir, "backups");
Object.assign(process.env, { TRUST_PROXY: "1", GUEST_LIMIT: "10" });
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const { get } = await import("../src/http.ts");
const { emit, on } = await import("../src/hooks.ts");
const { backup, dailyBackup } = await import("../src/backup.ts");
const files = await import("../src/backup-files.ts");
const { migrations } = await import("../src/migrations.ts");
const { connect } = await import("../src/db-driver.ts");
const { ASIDE, columnsOf, stepOf, runScript, VERSION_TABLE } = await import("../src/tables.ts");
const { load } = await import("../src/load.ts");
const { errors, expireErrors } = await import("../src/errors.ts");
const { network, state } = await import("../src/guard.ts");
const { isCloudflare } = await import("../src/util.ts");

const PW = "a-long-test-password", DAY = 86400_000;
const guest = new Browser(), admin = new Browser(), anna = new Browser();
let ip = 1;
const from = (n: number | string = ip++, more = {}) => ({ "x-forwarded-for": typeof n === "string" ? n : `198.51.100.${n}`, ...more });
const visit = (path: string, headers = from()) => guest.send("GET", path, undefined, headers);
/** The database without the forum around it. */
const look = async (sql: string, url = process.env.DATABASE_URL!) => { const d = await connect(url); try { return (await d.query(sql)).rows; } finally { await d.close(); } };
const unpacked = (path: string) => gunzipSync(readFileSync(path)).toString().trimEnd().split("\n");
const run = (script: string, args: string[] = [], env = {}) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", `src/${script}`, ...args], { encoding: "utf8", env: { ...process.env, ...env } });

get("/broken/:token", () => { throw new Error("Boom 42"); });

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW }, from());
  await anna.post("/register", { username: "Anna", email: "anna@mail.example", password: PW }, from());
});
after(() => { server.close(); server.closeAllConnections(); db.close(); });

test("Health check works without an account and says nothing more", async () => {
  assert.equal((await visit("/health")).text, '{"ok":true}');
});

test("Errors are logged once, without secrets, for administrators only", async () => {
  const log = console.error; console.error = () => {};
  for (const token of ["secret-1", "secret-2"]) {
    const r = await visit(`/broken/${token}`);
    assert.equal(r.status, 500);
    assert.doesNotMatch(r.text, /Boom/);
  }
  on("user.registered", () => { throw new Error("Extension fails"); });
  emit("user.registered", { userId: 1 });
  await new Promise((ok) => setTimeout(ok, 10));
  console.error = log;
  const list = errors();
  assert.equal(list.length, 2);
  const e = list.find((x) => x.place === "GET /broken/:token")!;
  assert.equal(e.count, 2);
  assert.doesNotMatch(JSON.stringify(list), /secret-/);
  assert.equal((await anna.get("/admin/system")).status, 403);
  assert.match((await admin.get("/admin/system")).text, /Boom 42/);
  assert.equal(expireErrors(Date.now() + 31 * DAY).changes, 2);
});

test("Maintenance: administrators work on, everybody else waits", async () => {
  assert.equal((await anna.post("/admin/system/maintenance", { on: "1" })).status, 403);
  await admin.post("/admin/system/maintenance", { on: "1", text: "Moving <house>" });
  for (const r of [await visit("/"), await anna.get("/"), await anna.post("/new/read")]) {
    assert.equal(r.status, 503);
    assert.equal(r.headers["retry-after"], "600");
    assert.match(r.text, /Moving &lt;house&gt;/);
  }
  for (const path of ["/health", "/robots.txt", "/login", "/contact", "/report", "/static/style.css"]) assert.equal((await visit(path)).status, 200, path);
  for (const path of ["/forgot", "/reset/made-up"]) assert.equal((await visit(path)).status, 404, `${path} is answered by the forum`); // without email and with a wrong link
  assert.match((await admin.get("/")).text, /Maintenance mode is on/);
  const again = new Browser();
  assert.equal((await again.post("/login", { name: "Boss", password: PW }, from())).status, 303);
  assert.equal((await again.get("/")).status, 200);
  db.run("INSERT INTO settings VALUES ('staff2fa', '1')"); // rights on hold, but not locked out
  assert.equal((await again.get("/account/security")).status, 200);
  db.run("DELETE FROM settings WHERE key = 'staff2fa'");
  await admin.post("/admin/system/maintenance", { on: "0" });
  assert.equal((await anna.get("/")).status, 200);
});

test("Crawlers: names, speed and overload", async () => {
  const bot = "Mozilla/5.0 (compatible; GPTBot/1.2)";
  assert.equal((await visit("/", from(ip++, { "user-agent": bot }))).status, 403);
  assert.equal((await visit("/robots.txt", from(ip++, { "user-agent": bot }))).status, 200);
  assert.equal((await visit("/", from(ip++, { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" }))).status, 200);
  await admin.post("/admin", { name: "F", blockAi: "0", indexing: "1", blockedAgents: "NastyBot\nab" });
  assert.equal((await visit("/", from(ip++, { "user-agent": bot }))).status, 200);
  assert.equal((await visit("/", from(ip++, { "user-agent": "nastybot 3" }))).status, 403);
  assert.equal((await visit("/", from(ip++, { "user-agent": "absolutely normal" }))).status, 200); // too short to be meant

  // A word that fits every browser: people still find the way in and to the team, known programs don't
  db.run("UPDATE settings SET value = 'Mozilla' WHERE key = 'blockedAgents'"); db.run("UPDATE settings SET value = '1' WHERE key = 'blockAi'");
  const person = () => from(ip++, { "user-agent": "Mozilla/5.0 Firefox/140.0" });
  assert.equal((await visit("/", person())).status, 403); assert.equal((await visit("/members", person())).status, 403);
  for (const path of ["/login", "/contact", "/report"]) { assert.equal((await visit(path, person())).status, 200, path); assert.equal((await visit(path, from(ip++, { "user-agent": bot }))).status, 403, path); }
  for (const path of ["/forgot", "/reset/made-up", "/imprint", "/privacy", "/terms"]) assert.notEqual((await visit(path, person())).status, 403, path);
  assert.equal((await new Browser().post("/login", { name: "Boss", password: PW }, person())).status, 303);
  db.run("UPDATE settings SET value = '' WHERE key = 'blockedAgents'");

  for (let i = 0; i < 10; i++) assert.equal((await visit("/login", from("203.0.113.9"))).status, 200);
  const r = await visit("/login", from("203.0.113.9"));
  assert.equal(r.status, 429);
  assert.equal(r.headers["retry-after"], "60");
  assert.equal((await visit("/login", from("203.0.113.10"))).status, 200);
  for (let i = 0; i < 12; i++) assert.equal((await anna.send("GET", "/", undefined, from("203.0.113.9"))).status, 200); // members have no limit
  assert.equal((await guest.send("GET", "/", undefined, { ...from("203.0.113.9"), cookie: "sid=made-up" })).status, 429);

  assert.equal(network("2001:db8:0:1::5"), network("2001:DB8:0000:0001:ffff:1:2:3"));
  assert.notEqual(network("2001:db8:0:1::5"), network("2001:db8:0:2::5"));
  assert.equal(network("::ffff:192.0.2.1"), "192.0.2.1");

  state.overloaded = true;
  assert.equal((await visit("/")).status, 503);
  assert.equal((await visit("/login")).status, 200);
  assert.equal((await anna.get("/")).status, 200);
  state.overloaded = false;
});

test("Behind Cloudflare, the visitor counts and nobody can pretend to be another one", async () => {
  const load = async (edge: string, visitor: (i: number) => string) => {
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await visit("/", from(edge, { "cf-connecting-ip": visitor(i) }))).status;
    return last;
  };
  assert.equal(await load("172.70.1.2", (i) => `203.0.113.${100 + i}`), 200); // twelve visitors through one address of Cloudflare
  assert.equal(await load("172.70.1.3", () => "203.0.113.120"), 429); // one visitor
  assert.equal(await load("2a06:98c0::1", () => "2001:db8:7::1"), 429);
  assert.equal(await load("198.51.100.250", (i) => `203.0.113.${130 + i}`), 429); // not Cloudflare: the header is made up
  assert.equal(await load("172.70.1.4", () => "nonsense"), 429);
  for (const ip of ["104.16.0.0", "104.27.255.255", "::ffff:162.158.3.4", "2606:4700::1"]) assert.equal(isCloudflare(ip), true, ip);
  for (const ip of ["104.28.0.1", "185.234.72.76", "10.0.0.1", "2001:db8::1", "?", ""]) assert.equal(isCloudflare(ip), false, ip);
});

test("Backups: made while running, complete, private, and only once a day", async () => {
  assert.equal(await dailyBackup(), true);
  assert.equal(await dailyBackup(), false);
  const [f] = files.list();
  assert.equal(statSync(f.path).mode & 0o777, 0o600);
  const lines = unpacked(f.path).map((l) => JSON.parse(l)), from = lines.findIndex((l) => l.table === "users");
  assert.equal(lines[0].schema, migrations.length); assert.equal(lines.slice(from + 1).findIndex((l) => !Array.isArray(l)), 2, "two members");
  assert.equal((await admin.post("/admin/system/backup")).status, 303);
  assert.equal((await anna.post("/admin/system/backup")).status, 403);
  assert.equal(readdirSync(backups).filter((n) => !/^forum-[\w-]+\.jsonl\.gz$/.test(n)).length, 0);
  const [stuck, fresh] = ["forum-2026-01-01-000000.jsonl.gz.part", "forum-2026-01-02-000000.jsonl.gz.part"].map((n) => join(backups, n));
  for (const f of [stuck, fresh]) writeFileSync(f, "half");
  utimesSync(stuck, 1, 1);
  assert.equal(await dailyBackup(Date.now() + 25 * 3600_000), true);
  assert.ok(!existsSync(stuck), "left over from a server that stopped"); assert.ok(existsSync(fresh), "could still be written");
  rmSync(fresh);
});

test("Old backups: a week in full, then one per week, never the last one", () => {
  const start = Date.UTC(2026, 0, 1);
  let kept: any[] = [];
  for (let d = 0; d < 120; d++) {
    const at = start + d * DAY;
    kept.push({ name: String(d), path: "", at, size: 0, note: "" });
    const old = new Set(files.outdated(kept, at));
    kept = kept.filter((f) => !old.has(f));
  }
  const ages = kept.map((f) => (start + 119 * DAY - f.at) / DAY);
  assert.deepEqual(ages.filter((a) => a <= 7).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.ok(ages.filter((a) => a > 7).length >= 4 && ages.every((a) => a <= 35), String(ages));
  assert.equal(files.outdated([kept[0]], start + 999 * DAY).length, 0);
});

test("Restoring: refuses while running, brings everything back, logs everyone out", async () => {
  db.run("INSERT INTO mailings (by_id, way, kind, title, body, state, created_at) VALUES (1, 'message', 'news', 'Half sent', 'x', 'sending', 1)");
  const steps = ["CREATE TABLE garden (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE)", "CREATE INDEX garden_user ON garden(user_id)"]; // written for SQLite
  for (const code of steps) { db.exec(code); db.run("INSERT INTO extension_steps (extension, code) VALUES ('garden', ?)", code); }
  db.run("INSERT INTO garden (name, user_id) VALUES ('Tomato', 2)"); db.exec("CREATE TABLE somebody_else (x INTEGER)");
  const picture = Buffer.from([0, 255, 39, 92, 10]); db.run("INSERT INTO covers VALUES (2, 'image/png', ?)", picture);
  const saved = await backup();
  await anna.post("/account", { title: "Changed afterwards" });
  db.hold();
  const busy = run("restore.ts", [saved]);
  assert.equal(busy.status, 1);
  assert.match(busy.stderr, /still running/);
  assert.equal(db.value("SELECT title FROM users WHERE username = 'Anna'"), "Changed afterwards");
  db.close();

  const lines = unpacked(saved), write = (name: string, list: string[]) => { const p = join(dir, name); writeFileSync(p, gzipSync(list.join("\n") + "\n")); return p; };
  const junk = join(dir, "junk"); writeFileSync(junk, "not a backup at all, just some text that is long enough");
  const cut = join(dir, "cut"); writeFileSync(cut, readFileSync(saved).subarray(0, -200));
  for (const [path, says] of [[junk, /not a backup/], [cut, /damaged/], [write("less", lines.filter((_, i) => i !== lines.findIndex((l) => l.startsWith("[")))), /damaged/], [write("end", lines.slice(0, -1)), /damaged/],
    [write("newer", [lines[0].replace(/"schema":\d+/, '"schema":999'), ...lines.slice(1)]), /newer version/],
    // Only seen while it goes into the tables: then everything has to be as before
    [write("wrong", lines.map((l) => l.replace('"username_key"', '"nobody_knows"'))), /no column called nobody_knows/]] as const) {
    const r = run("restore.ts", [path]); assert.equal(r.status, 1, path); assert.match(r.stderr, says); assert.match(r.stderr, /nothing was changed/);
    assert.equal((await look("SELECT title FROM users WHERE username = 'Anna'"))[0].title, "Changed afterwards");
  }

  const r = run("restore.ts", [saved.split("/").at(-1)!]); // the name is enough
  assert.equal(r.status, 0, r.stderr);
  assert.equal((await look("SELECT title FROM users WHERE username = 'Anna'"))[0].title, "");
  assert.equal((await look("SELECT COUNT(*) AS n FROM sessions"))[0].n, 0);
  assert.equal((await look("SELECT state FROM mailings"))[0].state, "stopped", "an old list of recipients must not start again by itself");
  assert.deepEqual((await look("SELECT id, name, user_id FROM garden")).map((x) => ({ ...x })), [{ id: 1, name: "Tomato", user_id: 2 }]);
  assert.deepEqual((await look("SELECT data FROM covers"))[0].data, picture);
  await look("INSERT INTO garden (name, user_id) VALUES ('Bean', 2)"); assert.equal((await look("SELECT MAX(id) AS n FROM garden"))[0].n, 2, "the numbers go on");
  await assert.rejects(look("INSERT INTO garden (name, user_id) VALUES ('Weed', 99)"), "what points to nothing is refused again");
  await look("SELECT x FROM somebody_else"); // not ours, so it is still there
  const before = files.list().find((f) => f.note === "before-restore")!;
  assert.ok(unpacked(before.path).some((l) => l.includes("Changed afterwards")));

  // Into another, empty database, which may be of another kind
  const other = await another();
  assert.equal(run("restore.ts", [saved], { DATABASE_URL: other }).status, 0);
  assert.equal((await look("SELECT COUNT(*) AS n FROM users", other))[0].n, 2);
  const taken = await another(); await look("CREATE TABLE users (x INT)", taken);
  assert.match(run("restore.ts", [saved], { DATABASE_URL: taken }).stderr, /belongs to something else/);

  // A broken database is exactly when a backup is needed
  await look("DROP TABLE member_rights");
  await look("UPDATE extension_steps SET code = 'x'"); await look("ALTER TABLE extension_steps RENAME COLUMN code TO broken");
  const broken = run("restore.ts", [saved]); assert.equal(broken.status, 1); assert.match(broken.stderr, /--without-copy/);
  assert.equal(run("restore.ts", [saved, "--without-copy"]).status, 0);
  assert.equal(run("make-backup.ts").status, 0);
});

test("Restoring stops halfway: the old forum is still there", async (t) => {
  const url = process.env.DATABASE_URL!, d = await connect(url), my = d.dialect.kind === "mysql", saved = files.list().find((f) => !f.note)!.path, { open } = await import("../src/backup-files.ts"), { head, parts } = await open(saved);
  t.after(() => d.close());
  await d.query("UPDATE users SET title = 'Still me' WHERE username = 'Anna'");
  let n = 0;
  await assert.rejects(load({ head, async *parts() { for await (const p of parts()) { if (++n > 5) throw new Error("No space left"); yield p; } } }, { keep: false }), /No space left/);
  assert.equal((await d.query("SELECT title FROM users WHERE username = 'Anna'")).rows[0].title, "Still me");
  if (my) {
    // Somebody pulls the plug: the old tables wait under other names
    const all = [...(await columnsOf(d)).keys()].filter((t) => t !== "somebody_else");
    await d.query(`RENAME TABLE ${all.map((t) => `"${t}" TO "${ASIDE}${t}"`).join(", ")}`); await runScript(d, "CREATE TABLE groups (id ID); CREATE TABLE topics (id ID)");
    assert.match(run("make-backup.ts").stderr, /was interrupted/);
    const junk = run("restore.ts", [saved]); assert.equal(junk.status, 0, junk.stderr);
    assert.ok(unpacked(files.list().find((f) => f.note === "before-restore")!.path).some((l) => l.includes("Still me")), "what was there is in the copy");
    assert.equal([...(await columnsOf(d)).keys()].filter((t) => t.startsWith(ASIDE)).length, 0);
  }
});

test("Updates: a copy is made first, and newer databases are refused", async () => {
  const url = await another(), d = await connect(url), kind = d.dialect.kind;
  await runScript(d, `${VERSION_TABLE}; INSERT INTO schema_version (version) VALUES (1)`);
  await runScript(d, stepOf(0, kind)); await runScript(d, "INSERT INTO settings VALUES ('name', 'Old forum')");
  const r = run("make-backup.ts", [], { DATABASE_URL: url });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /copy of the old one/);
  const copy = files.list().find((f) => f.note === "before-update-1")!; assert.equal(JSON.parse(unpacked(copy.path)[0]).schema, 1);
  assert.equal((await d.query("SELECT version FROM schema_version")).rows[0].version, migrations.length);
  assert.equal((await d.query(`SELECT value FROM settings WHERE ${kind === "mysql" ? '"key"' : "key"} = 'name'`)).rows[0].value, "Old forum");
  // An old backup becomes a new forum
  assert.equal(run("restore.ts", [copy.path], { DATABASE_URL: url }).status, 0);
  assert.equal((await d.query("SELECT version FROM schema_version")).rows[0].version, migrations.length);
  // A newer version made a table and then gave up
  await runScript(d, "CREATE TABLE from_the_future (id INTEGER); INSERT INTO from_the_future VALUES (7)");
  await d.query("UPDATE schema_version SET version = 999, made = made || ' from_the_future'");
  assert.match(run("make-backup.ts", [], { DATABASE_URL: url }).stderr, /newer version/);
  // The old one takes its place back, and keeps a copy of what was there
  const back = run("restore.ts", [copy.path], { DATABASE_URL: url }); assert.equal(back.status, 0, back.stderr);
  assert.equal((await d.query("SELECT version FROM schema_version")).rows[0].version, migrations.length);
  assert.ok(!(await columnsOf(d)).has("from_the_future"));
  const last = files.list().filter((f) => f.note.startsWith("before-restore")).map((f) => unpacked(f.path)).find((l) => JSON.parse(l[0]).schema === 999);
  assert.ok(last?.some((l) => l.includes("from_the_future")));
  await d.close();
});

test("An update that fails: one copy, however often the forum starts, and the message leads back to it", async () => {
  const url = await another(), d = await connect(url), kind = d.dialect.kind, backups = join(dir, "failing"), start = () => run("make-backup.ts", [], { DATABASE_URL: url, BACKUP_DIR: backups });
  await runScript(d, `${VERSION_TABLE}; INSERT INTO schema_version (version) VALUES (1)`); await runScript(d, stepOf(0, kind));
  await runScript(d, "INSERT INTO settings VALUES ('name', 'Old forum'); CREATE TABLE message_reactions (id INTEGER)");
  for (let i = 0; i < 3; i++) {
    const r = start(), [copy, ...more] = files.list(backups); assert.notEqual(r.status, 0); assert.equal(more.length, 0, `start ${i + 1}`); assert.equal(copy.note, "before-update-1");
    assert.match(r.stderr, /Step \d+ of updating the database failed: /); assert.ok(r.stderr.includes(`npm run restore -- ${copy.path}`)); assert.match(r.stderr, kind === "mysql" ? /First restore/ : /Nothing is half done/);
  }
  const [copy] = files.list(backups);
  // Somebody used the forum with the version before: what they wrote needs a copy, too
  await runScript(d, `INSERT INTO users (username, username_key, email, pass_hash, created_at, last_seen_at) VALUES ('Late', 'late', 'late@x.example', 'x', 1, ${Date.now() + 5000})`);
  start(); assert.equal(files.list(backups).length, 2);
  await runScript(d, "DROP TABLE message_reactions");
  const back = run("restore.ts", [copy.path], { DATABASE_URL: url, BACKUP_DIR: backups }); assert.equal(back.status, 0, back.stderr);
  const r = start(); assert.equal(r.status, 0, r.stderr); assert.equal((await d.query("SELECT version FROM schema_version")).rows[0].version, migrations.length);
  assert.equal((await d.query(`SELECT value FROM settings WHERE ${kind === "mysql" ? '"key"' : "key"} = 'name'`)).rows[0].value, "Old forum");
  await d.close();
});
