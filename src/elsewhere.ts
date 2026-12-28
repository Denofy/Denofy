/**
 * Copies of the backups in another place: another disk, a WebDAV server, or storage that speaks S3. Database and uploaded files,
 * encrypted before they leave this machine. Must not import db.ts, so that a new machine can fetch them without a forum.
 *
 * What lies there: "denofy-state" says which sets there are, every set is a backup of the database with a list of the files that
 * belong to it, and every file lies there once, however many sets need it. All names are flat and say nothing about the content.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scryptSync } from "node:crypto";
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request as plain, type IncomingMessage } from "node:http";
import { request as secure } from "node:https";
import { isAbsolute, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { list, outdated, type BackupFile } from "./backup-files.ts";
import { config } from "./config.ts";

/* ---------- Places ---------- */

/** `get` returns false if there is nothing with this name. */
export interface Place { shown: string; put(name: string, path: string): Promise<void>; get(name: string, path: string): Promise<boolean>; remove(name: string): Promise<void> }
const PATIENCE = 60_000;

function call(url: URL, method: string, headers: Record<string, string>, path = ""): Promise<IncomingMessage> {
  return new Promise((ok, fail) => {
    const r = (url.protocol === "http:" ? plain : secure)(url, { method, headers, timeout: PATIENCE }, ok);
    r.on("timeout", () => r.destroy(new Error("The other place doesn't answer.")));
    r.on("error", fail);
    if (!path) return void r.end();
    const file = createReadStream(path);
    file.on("error", (e) => r.destroy(e)); file.pipe(r);
  });
}
async function done(r: IncomingMessage, fine: number[]) {
  let said = "";
  for await (const part of r) if (said.length < 300) said += part;
  if (!fine.includes(r.statusCode!)) throw new Error(`The other place answered with ${r.statusCode}. ${/<(?:Message|s:message)>([^<]{1,200})/.exec(said)?.[1] ?? ""}`.trim());
}
/** `headers` signs or proves a request. */
function web(shown: string, at: (name: string) => URL, headers: (method: string, url: URL, body: string) => Record<string, string>): Place {
  const NOTHING = createHash("sha256").digest("hex");
  return {
    shown,
    async put(name, path) {
      const url = at(name), hash = createHash("sha256");
      for await (const part of createReadStream(path)) hash.update(part);
      await done(await call(url, "PUT", { ...headers("PUT", url, hash.digest("hex")), "Content-Length": String(statSync(path).size), "Content-Type": "application/octet-stream" }, path), [200, 201, 204]);
    },
    async get(name, path) {
      const url = at(name), r = await call(url, "GET", headers("GET", url, NOTHING));
      if (r.statusCode === 404) { r.resume(); return false; }
      if (r.statusCode !== 200) await done(r, []);
      await pipeline(r, createWriteStream(path, { mode: 0o600 }));
      return true;
    },
    async remove(name) { const url = at(name); await done(await call(url, "DELETE", headers("DELETE", url, NOTHING)), [200, 202, 204, 404]); },
  };
}
const HERE = /^(localhost|127\.0\.0\.1|\[::1\])$/;
/** Signs a request for S3 (AWS Signature Version 4). Only the headers that matter are part of it. */
export function sign(method: string, url: URL, body: string, k: { id: string; secret: string; region: string }, more: Record<string, string> = {}, now = new Date()): Record<string, string> {
  const at = now.toISOString().replace(/[-:]|\.\d{3}/g, ""), day = at.slice(0, 8), scope = `${day}/${k.region}/s3/aws4_request`, mac = (key: string | Buffer, text: string) => createHmac("sha256", key).update(text).digest();
  const headers: Record<string, string> = { host: url.host, ...more, "x-amz-content-sha256": body, "x-amz-date": at }, names = Object.keys(headers).sort();
  const asked = [method, url.pathname, "", ...names.map((n) => `${n}:${headers[n]}`), "", names.join(";"), body].join("\n");
  const key = mac(mac(mac(mac(`AWS4${k.secret}`, day), k.region), "s3"), "aws4_request");
  const signature = mac(key, [`AWS4-HMAC-SHA256`, at, scope, createHash("sha256").update(asked).digest("hex")].join("\n")).toString("hex");
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${k.id}/${scope},SignedHeaders=${names.join(";")},Signature=${signature}` };
}
/** Understands a folder, https://user:password@host/folder/ and s3://key:secret@host/bucket/folder?region=… Throws if it is something else. */
export function placeOf(address: string): Place {
  if (isAbsolute(address)) return {
    shown: address,
    async put(name, path) { mkdirSync(address, { recursive: true, mode: 0o700 }); const to = join(address, name); await pipeline(createReadStream(path), createWriteStream(`${to}.part`, { mode: 0o600 })); renameSync(`${to}.part`, to); },
    async get(name, path) { if (!existsSync(join(address, name))) return false; await pipeline(createReadStream(join(address, name)), createWriteStream(path, { mode: 0o600 })); return true; },
    async remove(name) { rmSync(join(address, name), { force: true }); },
  };
  const s3 = address.startsWith("s3://"), wrong = new Error("BACKUP_COPY has to be a folder, or an address that starts with https:// or s3://.");
  if (!URL.canParse(address)) throw wrong;
  const u = new URL(address), local = HERE.test(u.hostname), id = decodeURIComponent(u.username), secret = decodeURIComponent(u.password);
  if (!s3 && u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw wrong;
  const folder = u.pathname.replace(/\/*$/, "/"), at = (name: string) => new URL(`${s3 ? local ? "http:" : "https:" : u.protocol}//${u.host}${folder}${name}`), shown = `${u.host}${folder}`;
  if (!s3) return web(shown, at, (): Record<string, string> => id ? { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` } : {});
  if (!id || !secret || folder === "/") throw new Error("An address with s3:// needs key, secret and bucket: s3://key:secret@host/bucket.");
  return web(shown, at, (method, url, body) => sign(method, url, body, { id, secret, region: u.searchParams.get("region") ?? "us-east-1" }));
}

/* ---------- Encryption ---------- */

const MAGIC = Buffer.from("denofy1\n"), SALT = 16, NONCE = 16, TAG = 16, HEAD = MAGIC.length + SALT + NONCE;
const keys = new Map<string, Buffer>();
const master = (words: string, salt: Buffer): Buffer => { const k = `${salt.toString("hex")}${createHash("sha256").update(words).digest("hex")}`; if (!keys.has(k)) keys.set(k, scryptSync(words, salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 })); return keys.get(k)!; };
/** The name is part of the key, so nobody can put one file in the place of another. */
const parts = (words: string, salt: Buffer, nonce: Buffer, name: string) => { const b = Buffer.from(hkdfSync("sha256", master(words, salt), nonce, `denofy copy ${name}`, 44)); return { key: b.subarray(0, 32), iv: b.subarray(32) }; };
/** Several sources one after the other, each a file or a piece of text. */
async function lock(from: (string | Buffer)[], to: string, name: string, words: string, salt: Buffer) {
  const nonce = randomBytes(NONCE), { key, iv } = parts(words, salt, nonce, name), c = createCipheriv("aes-256-gcm", key, iv);
  await pipeline(async function* () {
    yield Buffer.concat([MAGIC, salt, nonce]);
    for (const x of from) if (typeof x === "string") for await (const p of createReadStream(x)) yield c.update(p as Buffer); else yield c.update(x);
    yield c.final(); yield c.getAuthTag();
  }, createWriteStream(to, { mode: 0o600 }));
}
const DIFFERENT = "The copies there were made with another password, or they are damaged.";
function saltOf(path: string): Buffer {
  const size = statSync(path).size, b = Buffer.alloc(HEAD), f = openSync(path, "r");
  try { readSync(f, b, 0, HEAD, 0); } finally { closeSync(f); }
  if (size < HEAD + TAG || !b.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error(DIFFERENT);
  return b.subarray(MAGIC.length, MAGIC.length + SALT);
}
/** What was decrypted counts only once the whole file was checked, so `to` appears at the end. */
async function unlock(from: string, to: string, name: string, words: string) {
  const salt = saltOf(from), size = statSync(from).size, nonce = Buffer.alloc(NONCE), tag = Buffer.alloc(TAG), f = openSync(from, "r");
  try { readSync(f, nonce, 0, NONCE, MAGIC.length + SALT); readSync(f, tag, 0, TAG, size - TAG); } finally { closeSync(f); }
  const { key, iv } = parts(words, salt, nonce, name), d = createDecipheriv("aes-256-gcm", key, iv), temp = `${to}.part`;
  d.setAuthTag(tag);
  try {
    // An empty range has no end before its start
    if (size - TAG > HEAD) await pipeline(createReadStream(from, { start: HEAD, end: size - TAG - 1 }), d, createWriteStream(temp, { mode: 0o600 }));
    else { d.final(); writeFileSync(temp, "", { mode: 0o600 }); }
  } catch (e) { rmSync(temp, { force: true }); throw (e as NodeJS.ErrnoException).code?.startsWith("E") && (e as NodeJS.ErrnoException).syscall ? e : new Error(DIFFERENT); }
  renameSync(temp, to);
}

/* ---------- Copying ---------- */

const STATE = "denofy-state";
interface Kept { name: string; backup: string; at: number; files: number }
/** `files`: when a file was last part of a set. */
interface State { sets: Kept[]; files: Record<string, number> }
interface SetHead { backup: string; size: number; files: [path: string, name: string][]; deleted: string }

const isOn = () => !!config.backupCopy;
export function wrongSetup(): string {
  if (!isOn()) return "";
  try { placeOf(config.backupCopy); } catch (e) { return (e as Error).message; }
  return config.backupCopyKey.length < 16 ? "BACKUP_COPY also needs BACKUP_COPY_KEY, a password with at least 16 characters. Keep it somewhere else, too: nobody can read the copies without it." : !config.backupDir ? "BACKUP_COPY needs the daily backups, but they are turned off (BACKUP_DIR=off)." : "";
}
const setUp = () => { const wrong = !isOn() ? "BACKUP_COPY is not set." : wrongSetup(); if (wrong) throw new Error(wrong); return { place: placeOf(config.backupCopy), words: config.backupCopyKey }; };

function* uploaded(folder = ""): Generator<string> {
  const at = join(config.filesDir, folder);
  if (!existsSync(at)) return;
  for (const f of readdirSync(at, { withFileTypes: true })) if (f.isDirectory()) yield* uploaded(join(folder, f.name)); else if (f.isFile() && !f.name.endsWith(".part")) yield join(folder, f.name).replaceAll("\\", "/");
}
const deletedList = () => join(config.backupDir || config.dataDir, "deleted-accounts.jsonl");
async function inTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  mkdirSync(config.dataDir, { recursive: true });
  const dir = mkdtempSync(join(config.dataDir, "copying-"));
  try { return await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
async function stateAt(place: Place, words: string, dir: string): Promise<{ state: State; salt: Buffer } | undefined> {
  const locked = join(dir, "state.locked"), open = join(dir, "state");
  if (!await place.get(STATE, locked)) return undefined;
  await unlock(locked, open, STATE, words);
  return { state: JSON.parse(readFileSync(open, "utf8")), salt: Buffer.from(saltOf(locked)) };
}
/** Takes the newest backup of the database there, and every uploaded file that isn't there yet. Returns what was copied. */
export function copy(b: BackupFile | undefined = list().find((f) => !f.note.startsWith("before-restore"))): Promise<{ backup: string; at: number; files: number }> {
  return inTemp(async (dir) => {
    const { place, words } = setUp();
    if (!b) throw new Error("There is no backup yet that could be copied.");
    const there = await stateAt(place, words, dir), salt = there?.salt ?? randomBytes(SALT), state: State = there?.state ?? { sets: [], files: {} };
    const locked = join(dir, "locked"), nameKey = Buffer.from(hkdfSync("sha256", master(words, salt), "", "denofy names", 32)), now = Date.now(), files: SetHead["files"] = [];
    const save = async () => { const open = Buffer.from(JSON.stringify(state)); await lock([open], locked, STATE, words, salt); await place.put(STATE, locked); };
    let fresh = 0;
    for (const path of uploaded()) {
      const name = `file-${createHmac("sha256", nameKey).update(path.split("/").at(-1)!).digest("hex").slice(0, 40)}`;
      if (!state.files[name]) {
        // Somebody may delete it right now
        try { await lock([join(config.filesDir, path)], locked, name, words, salt); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") continue; throw e; }
        await place.put(name, locked);
        // Whoever stops in between doesn't have to begin again
        if (++fresh % 200 === 0) { state.files[name] = now; await save(); }
      }
      state.files[name] = now; files.push([path, name]);
    }
    const name = `set-${b.name.replace(/\.(jsonl\.gz|db)$/, "")}`, head: SetHead = { backup: b.name, size: b.size, files, deleted: existsSync(deletedList()) ? readFileSync(deletedList(), "utf8") : "" };
    await lock([Buffer.from(JSON.stringify(head) + "\n"), b.path], locked, name, words, salt);
    await place.put(name, locked);
    state.sets = [{ name, backup: b.name, at: b.at, files: files.length }, ...state.sets.filter((s) => s.name !== name)].sort((x, y) => y.at - x.at);
    // First it is written down what stays, then the rest goes
    const old = new Set(outdated(state.sets.map((s) => ({ name: s.name, path: "", at: s.at, size: 0, note: "" })), now).map((s) => s.name));
    state.sets = state.sets.filter((s) => !old.has(s.name));
    const since = Math.min(...state.sets.map((s) => s.at)), needed = new Set(files.map((f) => f[1])), gone = Object.keys(state.files).filter((f) => state.files[f] < since && !needed.has(f));
    for (const f of gone) delete state.files[f];
    await save();
    for (const f of [...old, ...gone]) await place.remove(f);
    return { backup: b.name, at: b.at, files: fresh };
  });
}

/* ---------- Fetching ---------- */

export const sets = (): Promise<Kept[]> => inTemp(async (dir) => { const { place, words } = setUp(); return (await stateAt(place, words, dir))?.state.sets ?? []; });
/** Puts a backup into the folder of the backups and every file it needs where it belongs. Files that are already here stay. */
export function fetchSet(which = ""): Promise<{ backup: string; files: number; missing: string[] }> {
  return inTemp(async (dir) => {
    const { place, words } = setUp(), all = (await stateAt(place, words, dir))?.state.sets ?? [], s = which ? all.find((x) => x.backup === which || x.name === which) : all[0];
    if (!s) throw new Error(which ? `There is no copy of ${which}.` : "There are no copies.");
    const locked = join(dir, "locked"), open = join(dir, "open"), missing: string[] = [];
    if (!await place.get(s.name, locked)) throw new Error(`${s.name} is missing there.`);
    await unlock(locked, open, s.name, words);
    let line = Buffer.alloc(0), end = -1;
    for await (const p of createReadStream(open)) { line = Buffer.concat([line, p as Buffer]); if ((end = line.indexOf(10)) >= 0) break; }
    const head = JSON.parse(line.subarray(0, end).toString("utf8")) as SetHead;
    if (!/^forum-[\w-]+\.(jsonl\.gz|db)$/.test(head.backup)) throw new Error(DIFFERENT);
    mkdirSync(config.backupDir, { recursive: true, mode: 0o700 });
    const to = join(config.backupDir, head.backup);
    await pipeline(createReadStream(open, { start: end + 1 }), createWriteStream(`${to}.part`, { mode: 0o600 }));
    if (statSync(`${to}.part`).size !== head.size) throw new Error(DIFFERENT);
    renameSync(`${to}.part`, to);
    let files = 0;
    for (const [path, name] of head.files) {
      const at = join(config.filesDir, path);
      if (!/^(?:[\w-]+\/)*[\w-]+\.\w+$/.test(path) || existsSync(at)) continue;
      if (!await place.get(name, locked)) { missing.push(path); continue; }
      mkdirSync(join(at, ".."), { recursive: true, mode: 0o700 });
      await unlock(locked, at, name, words); files++;
    }
    // Accounts deleted on either machine stay deleted, see deletions.ts
    const here = existsSync(deletedList()) ? readFileSync(deletedList(), "utf8") : "", lines = [...new Set(`${here}\n${head.deleted}`.split("\n").filter(Boolean))];
    if (lines.length) writeFileSync(deletedList(), lines.map((l) => l + "\n").join(""), { mode: 0o600 });
    return { backup: head.backup, files, missing };
  });
}
