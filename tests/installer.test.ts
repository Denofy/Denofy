import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../src/db-driver.ts";
import { Browser, newDatabase, usePort } from "../src/testing.ts";

const PW = "correct horse battery", root = mkdtempSync(join(tmpdir(), "denofy-installer-")), running: ChildProcess[] = [];
after(() => { for (const p of running) p.kill("SIGKILL"); rmSync(root, { recursive: true, force: true }); });
const free = async () => { const s = createServer(); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); const { port } = s.address() as AddressInfo; await new Promise((ok) => s.close(ok)); return port; };
let number = 0;
interface Started { port: number; dir: string; process: ChildProcess; said: () => string; ended: Promise<number | null> }
/** The real program in a process of its own, without a database in its settings. */
async function start(more: Record<string, string> = {}, dir = join(root, `data-${++number}`)): Promise<Started> {
  const port = await free(), env: Record<string, string | undefined> = { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dir, CATALOGUE_URL: "off", ...more };
  for (const k of ["DATABASE_URL", "BASE_URL", "TRUST_PROXY", "FORUM_DB", "BACKUP_DIR", "FILES_DIR", "NODE_TEST_CONTEXT"]) if (!(k in more)) delete env[k];
  const p = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/main.ts"], { env });
  running.push(p);
  let out = "";
  p.stdout.on("data", (d) => out += d); p.stderr.on("data", (d) => out += d);
  const ended = new Promise<number | null>((ok) => p.once("exit", ok));
  let over = false; void ended.then(() => { over = true; });
  for (let i = 0; i < 600 && !over && !/Open it in the browser|is running at/.test(out); i++) await new Promise((ok) => setTimeout(ok, 50));
  usePort(port);
  return { port, dir, process: p, said: () => out, ended };
}
const stop = async (s: Started) => { s.process.kill("SIGTERM"); await s.ended; };
/** The fields somebody would fill in for a database address. */
const fields = (url: string, port: number, more: Record<string, string> = {}) => { const u = new URL(url); return { kind: u.protocol.startsWith("postgres") ? "postgres" : "mysql", host: u.hostname, port: u.port, name: u.pathname.slice(1), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), crypt: "", url: "", site: `http://localhost:${port}`, ...more }; };
const tables = async (url: string) => { const d = await connect(url); try { return Number((await d.query(`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ${d.dialect.kind === "postgres" ? "current_schema()" : "DATABASE()"}`)).rows[0].n); } finally { await d.close(); } };

let done: Started, url: string;
before(async () => { url = await newDatabase(); });

test("A new forum is set up in the browser, from the check to the first account", async () => {
  done = await start();
  const b = new Browser(), port = done.port;
  assert.match(done.said(), /isn't set up yet/);
  const first = await b.get("/");
  assert.equal(first.status, 200); assert.match(first.text, /Welcome to Denofy/); assert.ok(first.text.includes(done.dir)); assert.match(first.text, /href="\/database\?lang=en"/);
  assert.equal((await b.get("/health")).status, 200);
  assert.match((await b.get("/static/style.css")).text, /install-checks/);
  assert.equal((await b.get("/static/..%2f..%2fpackage.json")).status, 303); assert.equal((await b.get("/admin")).location, "/");
  assert.match(first.headers["content-security-policy"], /default-src 'none'/); assert.equal(first.headers["cache-control"], "no-store");
  assert.match((await b.get("/database")).text, /Where is the database\?/);
  const r = await b.post("/database?lang=en", fields(url, port));
  assert.equal(r.status, 200, r.text); assert.match(r.text, /The database is ready/); assert.ok(r.text.includes(`url=http://localhost:${port}/setup`));
  // The forum has taken over the port
  const setup = await b.get("/setup");
  assert.equal(setup.status, 200); assert.match(setup.text, /Create the first account/); assert.match(setup.text, /steps install/);
  assert.equal((await b.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW })).location, "/admin/start");
  assert.equal((await b.get("/admin/start")).status, 200);
  assert.equal((await new Browser().get("/setup")).status, 404);
  assert.doesNotMatch((await new Browser().get("/database")).text, /Where is the database/);
});

test("The settings stay, only for the user of the forum, and environment variables come first", async () => {
  const file = join(done.dir, "server.json"), saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(new URL(saved.databaseUrl).pathname, new URL(url).pathname); assert.equal(saved.trustProxy, false);
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  await stop(done);
  const again = await start({}, done.dir);
  assert.match(again.said(), /is running at/); assert.equal((await new Browser().get("/setup")).status, 404);
  await stop(again);
  const other = await start({ DATABASE_URL: await newDatabase() }, done.dir);
  assert.equal((await new Browser().get("/setup")).status, 200, "another database, without an account");
  await stop(other);
});

test("Mistakes are explained, and nothing is saved", async () => {
  const s = await start(), b = new Browser(), empty = await newDatabase(), ok = fields(empty, s.port), send = (more: Record<string, string>, headers = {}) => b.post("/database?lang=en", { ...ok, ...more }, headers);
  const wrong = async (more: Record<string, string>, text: RegExp) => { const r = await send(more); assert.equal(r.status, 422, r.text); assert.match(r.text, text); assert.ok(!r.text.includes("secret-word")); };
  await wrong({ port: String(await free()) }, /No database answers there/);
  await wrong({ host: "nowhere.invalid" }, /no server with this name|didn&#39;t answer|didn't answer/);
  await wrong({ user: "nobody_here", password: "secret-word" }, /refuses this user or password/);
  await wrong({ name: "denofy_not_there" }, /no database with this name/);
  await wrong({ host: "http://localhost" }, /without http/);
  await wrong({ host: "" }, /Enter the server/); await wrong({ user: "" }, /Enter the user/); await wrong({ name: "a/b?c" }, /name of the database/);
  await wrong({ port: "70000" }, /number up to 65535/);
  await wrong({ url: "sqlite://secret-word" }, /has to start with/);
  await wrong({ site: "https://forum.example.org/sub" }, /has to look like/); await wrong({ site: "javascript:alert(1)" }, /has to look like/);
  assert.equal((await send({}, { origin: "https://evil.example" })).status, 403);
  assert.equal((await send({}, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await send({ keep: "made-up" })).status, 409);
  const foreign = await newDatabase(), d = await connect(foreign);
  await d.query("CREATE TABLE users (x INTEGER)"); await d.close();
  await wrong(fields(foreign, s.port), /belongs to something else/);
  assert.equal(await tables(empty), 0); assert.equal(await tables(foreign), 1);
  assert.ok(!existsSync(join(s.dir, "server.json")));
  await stop(s);
});

test("A forum that is already in the database is only used after a question", async () => {
  const s = await start(), b = new Browser();
  const r = await b.post("/database?lang=en", fields(url, s.port, { kind: "postgres", url })); // the complete address counts, not the fields
  assert.match(r.text, /There is a forum already/); assert.ok(!existsSync(join(s.dir, "server.json")));
  const keep = /name="keep" value="(\w+)"/.exec(r.text)![1];
  assert.match((await b.post("/database?lang=en", { keep })).text, /The database is ready/);
  assert.equal((await b.get("/setup")).status, 404, "it has an administrator");
  assert.equal((await b.post("/login", { name: "Boss", password: PW })).status, 303);
  await stop(s);
});

test("Without a database, a data folder that belongs to a forum doesn't open the installer", async () => {
  const dir = join(root, "used"); mkdirSync(join(dir, "files"), { recursive: true }); writeFileSync(join(dir, "files", "x"), "x");
  const s = await start({}, dir);
  assert.equal(await s.ended, 1); assert.match(s.said(), /Set DATABASE_URL again/);
});

test("Language, address and proxy", async () => {
  const s = await start(), b = new Browser(), db = await newDatabase();
  assert.match((await b.send("GET", "/", undefined, { "accept-language": "de" })).text, /Willkommen bei Denofy/);
  assert.match((await b.get("/?lang=fr")).text, /<html lang="fr"/);
  assert.doesNotMatch((await b.get("/database")).text, /name="proxy"/);
  const behind = (await b.send("GET", "/database", undefined, { "x-forwarded-for": "203.0.113.5", "x-forwarded-proto": "https", host: "forum.example.org" })).text;
  assert.match(behind, /name="proxy" checked/); assert.match(behind, /value="https:\/\/forum\.example\.org"/);
  const r = await b.post("/database?lang=de", fields(db, s.port, { proxy: "on", site: "https://forum.example.org/" }));
  assert.match(r.text, /url=https:\/\/forum\.example\.org\/setup/);
  const saved = JSON.parse(readFileSync(join(s.dir, "server.json"), "utf8"));
  assert.equal(saved.baseUrl, "https://forum.example.org"); assert.equal(saved.trustProxy, true);
  const page = await b.get("/setup");
  assert.match(page.text, /<html lang="de"/); assert.match(page.headers["strict-transport-security"] ?? "", /max-age/);
  await stop(s);
});

test("A container without a permanent volume is noticed", async () => {
  const { forgetful } = await import("../src/installer.ts");
  const line = (from: string) => `702 690 254:1 ${from} /data rw,relatime - ext4 /dev/vda1 rw`;
  assert.ok(forgetful(line(`/var/lib/docker/volumes/${"a1".repeat(32)}/_data`), "/data"));
  assert.ok(!forgetful(line("/var/lib/docker/volumes/forum_data/_data"), "/data")); assert.ok(!forgetful(line("/srv/forum"), "/data"));
});
