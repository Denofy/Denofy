import { another } from "./database.ts";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrations } from "../src/import/old-migrations.ts";
import { migrations as steps } from "../src/migrations.ts";

const { connect } = await import("../src/db-driver.ts"), { hashPassword } = await import("../src/util.ts"), { columnsOf, damage, namesUpTo, q, references, runScript, stepOf, VERSION_TABLE } = await import("../src/tables.ts"), { translate } = await import("../src/dialect.ts"), { wordColumns, wordValues } = await import("../src/words.ts");

/** Versions of Denofy and the step of the database they came with. Everything since 0.3 can be updated directly. */
const RELEASES: [version: string, step: number][] = [["0.3", 5], ["0.4", 6], ["0.5", 7], ["0.6", 8], ["0.7", 9], ["0.8, first languages", 10], ["0.8", 11], ["0.9, new design", 12], ["0.9", 13], ["1.1", 14], ["1.2, first part", 15], ["1.2, second part", 16], ["1.2", 17], ["1.3", 18], ["1.4", 22], ["1.1, permissions", 23]];

const dir = mkdtempSync(join(tmpdir(), "denofy-update-")), hash = await hashPassword("a-long-test-password"), now = Date.now() - 86_400_000;
after(() => rmSync(dir, { recursive: true, force: true }));

/** All tables with their columns. */
const shape = async (url: string) => { const d = await connect(url); try { return [...await columnsOf(d)]; } finally { await d.close(); } };

function old(step: number, file: string) {
  const d = new DatabaseSync(file), run = (sql: string, ...p: any[]) => d.prepare(sql).run(...p);
  d.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON");
  for (const sql of migrations.slice(0, step)) d.exec(sql);
  d.exec(`PRAGMA user_version = ${step}`);
  write(run, (d.prepare("SELECT COUNT(*) n FROM pragma_table_info('topics') WHERE name = 'label_id'").get() as any).n);
  TEXT.forEach(([body], i) => run("INSERT INTO posts_fts (rowid, title, body) VALUES (?, ?, ?)", i + 1, i ? "" : "Which hammer?", body));
  d.close();
}
const TEXT = [["Which hammer do I need?", 2], ["The small one", 1]] as const;
/** A small forum, only with what every version since 0.3 has. */
function write(run: (sql: string, ...p: any[]) => unknown, oneLabel = false) {
  [["Boss", 4], ["Anna", 2], ["Ben", 3]].forEach(([n, g]) => run("INSERT INTO users (username, username_key, email, pass_hash, group_id, created_at, last_seen_at, email_verified_at, post_count) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)", n, String(n).toLowerCase(), `${n}@mail.example`.toLowerCase(), hash, g, now, now));
  run("INSERT INTO nodes (parent_id, type, title) VALUES (NULL, 'category', 'Workshop')");
  for (const title of ["Tools", "Team only"]) run("INSERT INTO nodes (parent_id, type, title, topic_count, post_count, last_topic_id) VALUES (1, 'forum', ?, 1, 2, 1)", title);
  for (const [node, group, view, write, mod] of [[2, 1, 1, 0, 0], [2, 2, 1, 1, 0], [2, 3, 1, 1, 1], [3, 1, 0, 0, 0], [3, 2, 0, 0, 0], [3, 3, 1, 1, 1]]) run("INSERT INTO permissions VALUES (?, ?, ?, ?, ?, ?)", node, group, view, write, write, mod);
  run("INSERT INTO labels (name, color) VALUES ('Guide', 2)");
  run("INSERT INTO topics (forum_id, user_id, title, created_at, last_post_at, last_user_id, reply_count) VALUES (2, 2, 'Which hammer?', ?, ?, 1, 1)", now, now);
  if (oneLabel) run("UPDATE topics SET label_id = 1");
  else run("INSERT INTO topic_labels (topic_id, label_id) VALUES (1, 1)");
  TEXT.forEach(([body, user], i) => {
    run("INSERT INTO posts (topic_id, user_id, body, html, created_at) VALUES (1, ?, ?, ?, ?)", user, body, `<p>${body}</p>`, now + i);
  });
  run("UPDATE topics SET first_post_id = 1, last_post_id = 2, solution_id = 2");
  run("INSERT INTO polls (topic_id, question) VALUES (1, 'Which one?')");
  for (const t of ["Big", "Small"]) run("INSERT INTO poll_options (topic_id, text) VALUES (1, ?)", t);
  run("INSERT INTO poll_votes VALUES (2, 2)");
  run("INSERT INTO reactions VALUES (2, 2, 'like', ?)", now);
  run("INSERT INTO notifications (user_id, actor_id, type, post_id, created_at) VALUES (2, 1, 'reply', 2, ?)", now);
  run("INSERT INTO conversations (title, last_message_id) VALUES ('Hello', 1)");
  for (const u of [1, 2]) run("INSERT INTO conversation_members (conversation_id, user_id) VALUES (1, ?)", u);
  run("INSERT INTO messages (conversation_id, user_id, html, created_at) VALUES (1, 1, '<p>Hi Anna</p>', ?)", now);
  run("INSERT INTO reports (post_id, user_id, reason, created_at) VALUES (2, 2, 'Rude', ?)", now);
  run("INSERT INTO decisions (token, user_id, by_id, kind, reason, points, created_at) VALUES ('t', 2, 1, 'warning', 'Too loud', 1, ?)", now);
  run("INSERT INTO mod_log (user_id, forum_id, action, target, created_at) VALUES (1, 2, 'locked', 'Which hammer?', ?)", now);
  run("INSERT INTO errors VALUES ('h', 'Old error', 'x', 'x', 1, ?, ?)", now, now);
  run("INSERT INTO settings VALUES ('name', 'Old forum')");
}
const visit = (url: string, folder: string, script = "update-visit.ts") => new Promise<any>((ok, fail) => execFile(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, script)],
  { env: { ...process.env, DATABASE_URL: url, DATA_DIR: folder, GUEST_LIMIT: "0" }, encoding: "utf8", timeout: 60_000 }, (e, out, err) => e ? fail(new Error(`${e.message}\n${out}\n${err}`)) : ok(JSON.parse(out.trim().split("\n").at(-1)!))));

let wanted: unknown;

test("The last step with SQLite belongs to a version in the list", () => assert.equal(RELEASES.at(-1)![1], migrations.length));

for (const [version, step] of RELEASES) test(`Updating from ${version} keeps everything`, async () => {
  const folder = join(dir, String(step)), file = join(folder, "forum.db"), url = await another(); mkdirSync(folder);
  old(step, file); const bytes = readFileSync(file);
  if (!wanted) { await import("../src/db.ts"); wanted = await shape(process.env.DATABASE_URL!); }
  const r = await visit(url, folder);
  assert.deepEqual(r.logins, [303, 303]);
  assert.deepEqual(Object.entries(r.pages).filter(([, s]) => s !== 200), []);
  assert.deepEqual([r.reply, r.shows, r.found, r.errors], [303, [], true, []]);
  assert.equal(r.hidden, 404, "the forum of the team stays hidden");
  assert.deepEqual(await shape(url), wanted, "the same tables as in a new forum");
  const d = await connect(url), one = async (sql: string) => Object.values((await d.query(sql)).rows[0])[0];
  assert.deepEqual(await damage(d), []);
  assert.equal(await one("SELECT value FROM settings WHERE value = 'Old forum'"), "Old forum");
  assert.deepEqual([await one("SELECT COUNT(*) FROM poll_votes"), await one("SELECT COUNT(*) FROM messages"), await one("SELECT COUNT(*) FROM decisions"), await one("SELECT COUNT(*) FROM reports")], [1, 1, 1, 1]);
  await d.close();
  assert.deepEqual(readFileSync(file), bytes, "the old database stays as it is");
  assert.deepEqual(readdirSync(folder).filter((f) => f.startsWith("moving-")), []);
});

test("What has lost its parent stays behind, and everything below it as well", async () => {
  const folder = join(dir, "lost"), file = join(folder, "forum.db"), url = await another(); mkdirSync(folder);
  old(migrations.length, file);
  const o = new DatabaseSync(file); o.exec("PRAGMA foreign_keys = OFF");
  o.exec("INSERT INTO topics (id, forum_id, user_id, title, created_at, last_post_at, last_user_id) VALUES (50, 999, 2, 'Without a forum', 1, 1, 2)");
  o.exec("INSERT INTO posts (id, topic_id, user_id, body, html, created_at) VALUES (60, 50, 2, 'x', '<p>x</p>', 1), (61, 50, 1, 'y', '<p>y</p>', 1)");
  o.exec("INSERT INTO reactions VALUES (60, 1, 'like', 1)"); o.exec("INSERT INTO posts_fts (rowid, title, body) VALUES (60, 'Without a forum', 'x')"); o.close();
  const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/restore.ts", file], { env: { ...process.env, DATABASE_URL: url, DATA_DIR: folder }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const d = await connect(url), all = async (sql: string) => (await d.query(sql)).rows.map((x) => Number(Object.values(x)[0]));
  assert.deepEqual([await all("SELECT id FROM topics"), await all("SELECT id FROM posts ORDER BY id"), await all("SELECT COUNT(*) FROM reactions"), await all("SELECT post_id FROM post_search ORDER BY post_id")], [[1], [1, 2], [1], [1, 2]]);
  assert.deepEqual(await damage(d), []);
  await d.close();
});

/** Starts the forum like npm start, waits until it answers or gives up, and stops it. */
async function run(url: string, folder: string): Promise<{ out: string; code: number | null; topic: string }> {
  const port = await new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)); }); });
  const p = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/main.ts"], { env: { ...process.env, DATABASE_URL: url, DATA_DIR: folder, FORUM_DB: "", PORT: String(port), HOST: "127.0.0.1", BACKUP_DIR: "off" } });
  let out = "", topic = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
  const gone = new Promise<number | null>((ok) => p.on("close", ok));
  while (!out.includes("is running at") && p.exitCode === null) await new Promise((ok) => setTimeout(ok, 20));
  if (p.exitCode === null) { topic = await (await fetch(`http://127.0.0.1:${port}/topic/1`)).text(); p.kill("SIGTERM"); }
  return { out, code: await gone, topic };
}
test("An old forum moves at the first start, and nobody ends up with two of them unnoticed", async () => {
  const folder = join(dir, "moving"), file = join(folder, "forum.db"), url = await another(); mkdirSync(folder);
  old(migrations.length, file);
  const server = (script: string, ...args: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", script, ...args], { env: { ...process.env, DATABASE_URL: url, DATA_DIR: folder }, encoding: "utf8" });
  const early = server("src/cli.ts", "status");
  assert.equal(early.status, 1); assert.match(early.stderr, /forum\.db/, "other commands don't start with an empty forum");
  let r = await run(url, folder);
  assert.equal(r.code, 0, r.out); assert.match(r.out, /Moving the forum/); assert.match(r.topic, /Which hammer\?/);
  r = await run(url, folder);
  assert.equal(r.code, 0, r.out); assert.doesNotMatch(r.out, /Moving/);
  utimesSync(file, 1, 1);
  assert.equal((await run(url, folder)).code, 0, "only the time is different");

  // The updater goes back to the old version: the copy has to go
  assert.match(server("server/forget.ts").stdout, /deleted/);
  r = await run(url, folder);
  assert.match(r.out, /Moving the forum/); assert.match(r.topic, /Which hammer\?/);

  const d = new DatabaseSync(file); d.exec("UPDATE topics SET title = 'Which saw?' WHERE id = 1"); d.close();
  r = await run(url, folder);
  assert.equal(r.code, 1); assert.match(r.out, /there are two forums now/);
  assert.equal(server("server/forget.ts").stdout, "", "never what the old file doesn't have");
  const back = server("src/restore.ts", file);
  assert.equal(back.status, 0, back.stderr); assert.match(back.stdout, /kept as/);
  r = await run(url, folder);
  assert.equal(r.code, 0, r.out); assert.match(r.topic, /Which saw\?/);
});

/* ---------- From one step to the next on the same server ---------- */

/** What a column takes when not just anything will do. # is the number of the row. */
const FITS: Record<string, unknown> = {
  "extension_steps.code": "", "scheduled.extras": "{}", "own_pages.blocks": "[]", "own_pages.groups": "", "announcements.groups": "", "mailings.filter": "{}", "themes.data": '{"denofy":1,"name":"Old theme"}', "cases.kind": "contact",
  "rules.kind": "word", "rules.action": "hold", "profile_fields.kind": "text", "profile_fields.audience": "all", "badges.rule": "", "watches.kind": "forum", "ratings.stars": 5,
  "events.repeats": "", "event_answers.answer": "yes", "failed_logins.step": "code", "webhooks.active": 0, "feeds.active": 0, "login_services.active": 0, "webhooks.url": "https://a.example/#", "webhooks.events": "topic.created", "webhooks.format": "json", "webhooks.reach": "public", "links.url": "https://a.example/#", "versions.link": "https://a.example/#",
  "cases.target": "https://a.example/#", "stats_days.day": "2026-01-0#", "events.starts": "2026-01-0#", "events.ends": "2026-01-0#", "events.repeat_until": "", "events_off.day": "2026-01-0#", "event_answers.day": "2026-01-0#",
  "announcements.tone": "", "announcements.place": "",
};
const fits = (v: unknown, i: number) => typeof v === "string" ? v.replace("#", String(i + 1)) : v;
/** A forum at this step, with something in every table. */
async function filled(url: string, step: number) {
  const d = await connect(url), kind = d.dialect.kind, list: [string, any[]][] = [];
  await runScript(d, VERSION_TABLE);
  for (let i = 0; i < step; i++) await runScript(d, stepOf(i, kind));
  await d.query(`INSERT INTO schema_version (version, made) VALUES (${step}, '${namesUpTo(step, kind)}')`);
  write((sql, ...p) => list.push([sql, p]));
  list.push(["INSERT INTO mod_log (user_id, action, target, created_at) VALUES (1, 'Account deleted', 'Somebody', 1)", []], ["INSERT INTO topics (forum_id, user_id, title, created_at, last_post_at, deleted_at) VALUES (3, 1, 'In the bin', 1, 1, 1)", []]);
  for (const [sql, p] of list) { const t = translate(sql, d.dialect); await d.query(t.sql, t.order ? t.order.map((n) => p[n]) : p); }
  const tables = await columnsOf(d), points = await references(d);
  const insert = (table: string, columns: string[], values: any[]) => d.query(`INSERT INTO ${q(table)} (${columns.map(q).join(", ")}) VALUES (${columns.map((_, n) => kind === "postgres" ? `$${n + 1}` : "?").join(", ")})`, values);
  for (const [i, [body]] of TEXT.entries()) { const title = i ? "" : "Which hammer?"; await insert("post_search", ["post_id", "title", "body", ...wordColumns(kind)], [i + 1, title, body, ...wordValues(kind, title, body)]); }
  for (const table of namesUpTo(step, kind).split(" ")) {
    if ((await d.query(`SELECT COUNT(*) AS n FROM ${q(table)}`)).rows[0].n) continue;
    const columns = tables.get(table)!.filter((c) => !c.counted);
    for (const i of [0, 1]) {
      const row: any[] = [];
      for (const c of columns) {
        const to = points.find((r) => r.table === table && r.column === c.name), there = to && (await d.query(`SELECT ${q(to.target)} AS v FROM ${q(to.parent)} ORDER BY 1`)).rows;
        row.push(there ? there[i % there.length]?.v ?? null : fits(FITS[`${table}.${c.name}`], i) ?? (/char|text/.test(c.type) ? `${i + 1} ${c.name}`.slice(0, c.max) : /bytea|blob/.test(c.type) ? Buffer.from([i, 0, 255]) : i + 1));
      }
      await insert(table, columns.map((c) => c.name), row);
    }
  }
  await d.close();
}
/** Every row of these tables, with these columns. */
async function content(url: string, of?: Map<string, string[]>) {
  const d = await connect(url), all = new Map<string, string[]>(), columns = of ?? new Map([...await columnsOf(d)].filter(([t]) => t !== "schema_version").map(([t, c]) => [t, c.map((x) => x.name)]));
  for (const [t, c] of columns) all.set(t, (await d.query(`SELECT ${c.map(q).join(", ")} FROM ${q(t)}`)).rows.map((r) => JSON.stringify(r)).sort());
  await d.close();
  return { columns, all };
}

test("Updating on the same server keeps every row, and so does the copy made before", async () => {
  // The two published versions, and the newest step with everything before it filled
  for (const [version, step] of [["0.10.0", 5], ["0.10.1", 10], ["the step before", steps.length - 1]] as const) {
    const folder = join(dir, `server-${step}`), url = await another(), other = await another(); mkdirSync(folder);
    const script = (to: string, ...args: string[]) => { const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", ...args], { env: { ...process.env, DATABASE_URL: to, DATA_DIR: folder, BACKUP_DIR: "" }, encoding: "utf8" }); assert.equal(r.status, 0, `${version}: ${r.stderr}`); return r.stdout; };
    await filled(url, step);
    const before = await content(url), rows = Object.fromEntries(before.all);
    assert.deepEqual(Object.keys(rows).filter((t) => !rows[t].length), [], "nothing is empty");
    // Step 6 takes the names of deleted members out of the log
    if (step < 6) rows.mod_log = rows.mod_log.map((r) => r.replace("Somebody", "Deleted member")).sort();
    assert.match(script(url, "src/cli.ts", "status"), /copy of the old one/);
    assert.deepEqual(Object.fromEntries((await content(url, before.columns)).all), rows, version);
    if (!wanted) { await import("../src/db.ts"); wanted = await shape(process.env.DATABASE_URL!); }
    assert.deepEqual(new Map(await shape(url) as any), new Map(wanted as any), `${version}: the same tables as in a new forum`);
    const d = await connect(url); assert.deepEqual(await damage(d), [], version); await d.close();

    const [copy] = readdirSync(join(folder, "backups")).filter((f) => f.includes("before-update"));
    script(other, "src/restore.ts", join(folder, "backups", copy), "--fresh");
    assert.deepEqual(Object.fromEntries((await content(other, before.columns)).all), rows, `${version}: from the copy`);

    const r = await visit(url, folder);
    assert.deepEqual([r.logins, Object.entries(r.pages).filter(([, s]) => s !== 200), r.reply, r.hidden, r.shows, r.found, r.errors], [[303, 303], [], 303, 404, [], true, []], version);
  }
});
