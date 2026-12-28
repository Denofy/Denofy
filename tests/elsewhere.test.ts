/** Encrypted copies of the backups in another place: a folder, WebDAV and S3, and fetching them on another machine. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { config } = await import("../src/config.ts");
const E = await import("../src/elsewhere.ts");
const { backup, copyDue } = await import("../src/backup.ts");
const { list, verify } = await import("../src/backup-files.ts");

const there = join(config.dataDir, "there"), PW = "a-long-test-password", admin = new Browser(), anna = new Browser();
const put = (path: string, text: string) => { const at = join(config.filesDir, path); mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); };
/** Storage that remembers everything, with the headers it was asked with. */
const kept = new Map<string, Buffer>(), headers: Record<string, unknown>[] = [];
const storage = createServer(async (req, res) => {
  const parts: Buffer[] = []; for await (const x of req) parts.push(x as Buffer);
  headers.push(req.headers);
  if (req.method === "PUT") { kept.set(req.url!, Buffer.concat(parts)); return res.writeHead(201).end(); }
  if (req.method === "DELETE") { kept.delete(req.url!); return res.writeHead(204).end(); }
  const x = kept.get(req.url!); if (x) res.end(x); else res.writeHead(404).end();
});
before(async () => {
  await listen(server); await new Promise<void>((ok) => storage.listen(0, "127.0.0.1", ok));
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  await anna.post("/register", { username: "Anna", email: "anna@x.example", password: PW });
  put("ab/abc-1.png", "picture one"); put("cd/cde_2.pdf", "a document"); put("ab/empty.txt", "");
});
after(() => { server.close(); server.closeAllConnections(); storage.close(); storage.closeAllConnections(); });

test("Nothing happens without an address, and never without a password", async () => {
  assert.equal(await copyDue(), false);
  await assert.rejects(E.copy(), /BACKUP_COPY is not set/);
  config.backupCopy = there; config.backupCopyKey = "short";
  await assert.rejects(E.copy(), /at least 16 characters/);
  assert.match((await admin.get("/admin/system")).text, /at least 16 characters/);
  for (const x of ["ftp://x.example/", "http://x.example/", "folder", "s3://x.example/bucket"]) assert.throws(() => E.placeOf(x), Error, x);
  config.backupCopyKey = "sixteen characters at least";
});

test("Database and files go there once, unreadable, and come back whole", async () => {
  await assert.rejects(E.copy(), /no backup yet/);
  await backup();
  assert.equal(await copyDue(), true); assert.equal(await copyDue(), false, "Already there");
  const all = readdirSync(there), read = all.map((f) => readFileSync(join(there, f)));
  assert.equal(all.filter((f) => f.startsWith("file-")).length, 3);
  assert.ok(all.every((f) => !/abc-1|cde_2|png|pdf/.test(f)), "The names say nothing");
  assert.ok(read.every((x) => !x.includes("picture one") && !x.includes("anna@x.example")));
  assert.equal((await E.copy()).files, 0, "Only what is new");
  assert.match((await admin.get("/admin/system")).text, /The newest one there is from/);

  const name = list()[0].name;
  rmSync(config.filesDir, { recursive: true }); rmSync(config.backupDir, { recursive: true });
  put("cd/cde_2.pdf", "stays as it is");
  assert.deepEqual((await E.sets()).map((s) => s.backup), [name]);
  assert.deepEqual(await E.fetchSet(), { backup: name, files: 2, missing: [] });
  await verify(join(config.backupDir, name));
  assert.deepEqual(["ab/abc-1.png", "cd/cde_2.pdf", "ab/empty.txt"].map((p) => readFileSync(join(config.filesDir, p), "utf8")), ["picture one", "stays as it is", ""]);
  assert.deepEqual(readdirSync(config.dataDir).filter((f) => f.startsWith("copying-")), [], "Nothing is left lying around");
});

test("Another password, damage and exchanged files are noticed", async () => {
  const right = config.backupCopyKey;
  config.backupCopyKey = "another password entirely";
  await assert.rejects(E.sets(), /another password/); await assert.rejects(E.copy(), /another password/);
  config.backupCopyKey = right;
  const [one, two] = readdirSync(there).filter((f) => f.startsWith("file-")), safe = join(config.dataDir, "safe");
  cpSync(there, safe, { recursive: true });
  cpSync(join(there, one), join(there, two)); rmSync(config.filesDir, { recursive: true });
  await assert.rejects(E.fetchSet(), /damaged/);
  rmSync(there, { recursive: true }); cpSync(safe, there, { recursive: true });
  const set = join(there, readdirSync(there).find((f) => f.startsWith("set-"))!), x = readFileSync(set); x[x.length - 40] ^= 1; writeFileSync(set, x);
  await assert.rejects(E.fetchSet(), /damaged/);
  rmSync(there, { recursive: true }); cpSync(safe, there, { recursive: true });
  await E.fetchSet();
});

test("Accounts deleted later stay deleted, and old sets go with the files only they needed", async () => {
  const file = join(config.backupDir, "deleted-accounts.jsonl");
  writeFileSync(file, '{"id":7}\n'); await E.copy(); writeFileSync(file, '{"id":8}\n');
  await E.fetchSet();
  assert.deepEqual(readFileSync(file, "utf8").trim().split("\n").sort(), ['{"id":7}', '{"id":8}']);
  const now = Date.now, before = readdirSync(there);
  rmSync(join(config.filesDir, "cd"), { recursive: true }); put("ef/new.txt", "new");
  try { Date.now = () => now() + 40 * 86400_000; await backup(); await E.copy(); } finally { Date.now = now; }
  const left = readdirSync(there);
  assert.equal(left.filter((f) => f.startsWith("set-")).length, 1); assert.ok(!left.includes(before.find((f) => f.startsWith("set-"))!));
  assert.equal(left.filter((f) => f.startsWith("file-")).length, 3, "One went, one came");
});

test("WebDAV and S3", async () => {
  const port = (storage.address() as AddressInfo).port;
  config.backupCopy = `http://me:p%40ss@127.0.0.1:${port}/dav/forum`;
  const { files } = await E.copy();
  assert.equal(files, 3); assert.ok([...kept.keys()].every((k) => k.startsWith("/dav/forum/")));
  assert.equal(headers[0].authorization, `Basic ${Buffer.from("me:p@ss").toString("base64")}`);
  assert.doesNotMatch(E.placeOf(config.backupCopy).shown, /p%40ss|p@ss/);
  rmSync(config.filesDir, { recursive: true }); assert.equal((await E.fetchSet()).files, 3);
  kept.clear(); headers.length = 0;
  config.backupCopy = `s3://KEY:SECRET@127.0.0.1:${port}/bucket/forum?region=eu-central-1`;
  await E.copy(); assert.equal((await E.sets()).length, 1);
  assert.match(String(headers[0].authorization), /^AWS4-HMAC-SHA256 Credential=KEY\/\d{8}\/eu-central-1\/s3\/aws4_request,/);
  storage.removeAllListeners("request"); storage.on("request", (req, res) => { req.resume(); res.writeHead(403).end("<Error><Message>Access denied</Message></Error>"); });
  await assert.rejects(E.copy(), /403\. Access denied/);
});

test("The signature is the one from Amazon's own example", () => {
  const h = E.sign("GET", new URL("https://examplebucket.s3.amazonaws.com/test.txt"), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    { id: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" }, { range: "bytes=0-9" }, new Date("2013-05-24T00:00:00Z"));
  assert.match(h.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});
