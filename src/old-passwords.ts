/**
 * Checks passwords that other forum software has stored, so that members can go on using theirs after a move.
 * After the first login they are replaced by our own, stronger form. Nothing here ever creates a new password.
 */
import * as crypto from "node:crypto";
import { createHash, pbkdf2, timingSafeEqual } from "node:crypto";

const md5 = (s: string | Buffer) => createHash("md5").update(s).digest();
const same = (a: Buffer, b: Buffer) => a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
const ITOA = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = "./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** `kind` says how to check, `parts` are the stored values. */
export const wrapOld = (kind: string, ...parts: string[]) => `old$${kind}$${parts.map((p) => Buffer.from(p).toString("base64url")).join("$")}`;
export const isOld = (stored: string) => stored.startsWith("old$");
/** Since Node 24.7, but not in every build of it: some only find out when they are asked. */
type Argon2 = (kind: string, o: { message: Buffer; nonce: Buffer; parallelism: number; tagLength: number; memory: number; passes: number }, done: (e: Error | null, key: Buffer) => void) => void;
const argon2 = (crypto as unknown as { argon2?: Argon2 }).argon2;
export const hasArgon2 = !!argon2 && await new Promise<boolean>((ok) => { try { argon2("argon2id", { message: Buffer.alloc(1), nonce: Buffer.alloc(8), parallelism: 1, tagLength: 4, memory: 8, passes: 1 }, (e) => ok(!e)); } catch { ok(false); } });
/** $argon2id$v=19$m=65536,t=4,p=2$salt$hash. More than 256 MB or 16 rounds would be a burden for the forum. */
function argonParts(hash: string) {
  const m = /^\$(argon2id?)\$v=19\$m=(\d{1,6}),t=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]{11,86})\$([A-Za-z0-9+/]{22,86})$/.exec(hash), [memory, passes, parallelism] = (m?.slice(2, 5) ?? []).map(Number);
  return m && memory <= 262_144 && passes > 0 && passes <= 16 && parallelism > 0 && memory >= 8 * parallelism ? { kind: m[1], memory, passes, parallelism, nonce: Buffer.from(m[5], "base64"), key: Buffer.from(m[6], "base64") } : undefined;
}
/** phpBB hashes old hashes once more, whether or not somebody logs in: $H\2y$, the settings of both (9abcdefgh and 10\salt), and the hash. */
const COMBINED = /^\$H\\(2[ay])\$([5-9A-I][./0-9A-Za-z]{8})\$(\d\d)\\([./0-9A-Za-z]{22})\$([./0-9A-Za-z]{31})$/;
const outer = (hash: string) => hash.replace(COMBINED, "$$$1$$$3$$$4$5");
/** Whether we can check this at all. If not, members choose a new password by email. */
export const readable = (hash: string): boolean => (hasArgon2 && !!argonParts(hash)) || (COMBINED.test(hash) && readable(outer(hash))) || /^\$[PH]\$[./0-9A-Za-z]{31}$/.test(hash) || /^\$2[abxy]\$(0[4-9]|1[0-4])\$[./0-9A-Za-z]{53}$/.test(hash);

export async function verifyOld(password: string, stored: string): Promise<boolean> {
  const [, kind, ...rest] = stored.split("$"), p = rest.map((x) => Buffer.from(x, "base64url").toString());
  // phpBB turned special characters into HTML before it made the hash.
  // Passwords from phpBB 2 were MD5 before. phpBB only tries that for combined ones.
  if (kind === "phpbb") return await check(password, p[0]) || (COMBINED.test(p[0]) && await check(md5(password).toString("hex"), p[0])) || (/[&<>"]/.test(password) && check(password.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"), p[0]));
  if (kind === "hash") return check(password, p[0]);
  if (kind === "mybb") return same(md5(md5(p[1]).toString("hex") + md5(password).toString("hex")), Buffer.from(p[0], "hex"));
  if (kind === "vb") return same(md5(md5(password).toString("hex") + p[1]), Buffer.from(p[0], "hex"));
  // SMF puts the name in front, in small letters.
  if (kind === "smf") return readable(p[0]) ? check(p[1] + password, p[0]) : same(createHash("sha1").update(p[1] + password).digest(), Buffer.from(p[0], "hex"));
  // Older versions of WoltLab made the hash of the hash.
  if (kind === "twice") return readable(p[0]) && bcrypt(await crypt(password, p[0]), p[0]);
  if (kind === "pbkdf2") return new Promise((ok, fail) => pbkdf2(password, p[1], Number(p[2]), 32, "sha256", (e, k) => (e ? fail(e) : ok(same(k, Buffer.from(p[0], "hex"))))));
  return false;
}
async function check(password: string, hash: string): Promise<boolean> {
  if (!readable(hash)) return false;
  const c = COMBINED.exec(hash), a = argonParts(hash);
  // The second hash is made of the first one without its settings
  if (c) return bcrypt((await rounds(password, `$H$${c[2]}`)).slice(12), outer(hash));
  if (a) return new Promise((ok, fail) => argon2!(a.kind, { message: Buffer.from(password), nonce: a.nonce, parallelism: a.parallelism, tagLength: a.key.length, memory: a.memory, passes: a.passes }, (e, k) => (e ? fail(e) : ok(same(k, a.key)))));
  return hash.startsWith("$2") ? bcrypt(password, hash) : phpass(password, hash);
}

/** These checks take up to seconds. Everybody else gets their turn in between. */
const others = () => new Promise<void>((ok) => setImmediate(ok));

export const phpass = async (password: string, stored: string): Promise<boolean> => same(Buffer.from(await rounds(password, stored)), Buffer.from(stored));
/** Makes the hash of phpass with cost and salt of the stored one. */
async function rounds(password: string, stored: string): Promise<string> {
  const cost = ITOA.indexOf(stored[3]), pw = Buffer.from(password);
  if (cost < 7 || cost > 20) return "";
  let h = md5(Buffer.concat([Buffer.from(stored.slice(4, 12)), pw]));
  for (let i = 2 ** cost; i > 0; i--) { if (i % 4096 === 0) await others(); h = md5(Buffer.concat([h, pw])); }
  let out = "";
  for (let i = 0; i < 16; i += 3) {
    const v = h[i] | (h[i + 1] ?? 0) << 8 | (h[i + 2] ?? 0) << 16;
    for (let k = 0; k < (i === 15 ? 2 : 4); k++) out += ITOA[v >> 6 * k & 63];
  }
  return stored.slice(0, 12) + out;
}

/* ---------- bcrypt ---------- */

let start: Int32Array | undefined;
/** Blowfish starts from the digits of pi. Calculating them (Machin's formula) is shorter than listing 4 kB of numbers. */
function pi(): Int32Array {
  if (start) return start;
  const words = 18 + 1024, one = 1n << BigInt(words * 32 + 64);
  const arctan = (x: bigint) => {
    let term = one / x, sum = term;
    for (let n = 3n, plus = false; term; n += 2n, plus = !plus) { term /= x * x; sum += plus ? term / n : -(term / n); }
    return sum;
  };
  const digits = ((16n * arctan(5n) - 4n * arctan(239n) - 3n * one) >> 64n).toString(16).padStart(words * 8, "0");
  return start = Int32Array.from({ length: words }, (_, i) => parseInt(digits.slice(i * 8, i * 8 + 8), 16) | 0);
}
export const bcrypt = async (password: string, stored: string): Promise<boolean> => same(Buffer.from(await crypt(password, stored)), Buffer.from(stored));
/** Makes the hash with cost and salt of the stored one. */
async function crypt(password: string, stored: string): Promise<string> {
  const cost = Number(stored.slice(4, 6)), salt = Buffer.alloc(16), key = Buffer.concat([Buffer.from(password), Buffer.from([0])]).subarray(0, 72);
  for (let i = 0, bits = 0, n = 0, at = 0; at < 16; i++) { bits = (bits << 6 | BASE.indexOf(stored[7 + i])) & 0xffff; n += 6; if (n >= 8) { n -= 8; salt[at++] = bits >> n & 255; } }
  const t = pi().slice(); // P: 0–17, S: from 18
  let l = 0, r = 0;
  const encrypt = () => {
    for (let i = 0; i < 16; i += 2) {
      l ^= t[i];
      r ^= ((t[18 + (l >>> 24)] + t[274 + (l >>> 16 & 255)] ^ t[530 + (l >>> 8 & 255)]) + t[786 + (l & 255)]) ^ t[i + 1];
      l ^= (t[18 + (r >>> 24)] + t[274 + (r >>> 16 & 255)] ^ t[530 + (r >>> 8 & 255)]) + t[786 + (r & 255)];
    }
    const x = l; l = r ^ t[17]; r = x ^ t[16];
  };
  const cycle = (b: Buffer) => Int32Array.from({ length: 18 }, (_, i) => b[i * 4 % b.length] << 24 | b[(i * 4 + 1) % b.length] << 16 | b[(i * 4 + 2) % b.length] << 8 | b[(i * 4 + 3) % b.length]);
  const keyWords = cycle(key), saltWords = cycle(salt);
  const expand = (k: Int32Array, s?: Int32Array) => {
    for (let i = 0; i < 18; i++) t[i] ^= k[i];
    l = r = 0;
    for (let i = 0; i < t.length; i += 2) {
      if (s) { l ^= s[i & 3]; r ^= s[(i & 3) + 1]; }
      encrypt();
      t[i] = l; t[i + 1] = r;
    }
  };
  expand(keyWords, saltWords);
  for (let i = 2 ** cost; i > 0; i--) { if (i % 64 === 0) await others(); expand(keyWords); expand(saltWords); }
  const out = Buffer.alloc(24), text = Buffer.from("OrpheanBeholderScryDoubt");
  for (let b = 0; b < 24; b += 8) {
    l = text.readInt32BE(b); r = text.readInt32BE(b + 4);
    for (let i = 0; i < 64; i++) encrypt();
    out.writeInt32BE(l, b); out.writeInt32BE(r, b + 4);
  }
  let s = "";
  for (let i = 0, bits = 0, n = 0; i < 23; i++) { bits = (bits << 8 | out[i]) & 0xffff; n += 8; while (n >= 6) { n -= 6; s += BASE[bits >> n & 63]; } if (i === 22) s += BASE[bits << 6 - n & 63]; }
  return stored.slice(0, 29) + s;
}
