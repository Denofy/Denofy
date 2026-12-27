/** Asks a Minecraft server (Java Edition) how it is, the way the game does it for its list of servers. */
import { resolveSrv } from "node:dns/promises";
import { connect, isIP } from "node:net";
import { config } from "../../src/config.ts";
import { guarded, publicAddress } from "../../src/fetch.ts";

export interface Status { players: number; max: number; version: string; text: string; names: string[] }

const MAX = 1_000_000, PORT = 25565;

/** "play.example.org", "play.example.org:25566" or "[2001:db8::1]:25566". Port 0 = none was given. */
export function parseAddress(s: string): { host: string; port: number } | undefined {
  const m = /^(?:\[([\da-f:.]+)\]|([a-z\d](?:[a-z\d._-]*[a-z\d])?))(?::(\d{1,5}))?$/i.exec(s.trim()), port = Number(m?.[3] ?? 0);
  return m && port <= 65535 && (!m[1] || isIP(m[1]) === 6) ? { host: (m[1] ?? m[2]).toLowerCase(), port } : undefined;
}

/* ---------- Packets ---------- */

/** Numbers of the game: seven bits in every byte, the eighth says that more follow. */
function varint(n: number): Buffer {
  const out: number[] = [];
  do { const rest = n >>> 7; out.push((n & 127) | (rest ? 128 : 0)); n = rest; } while (n);
  return Buffer.from(out);
}
/** Undefined = the rest hasn't arrived yet. */
function readVarint(b: Buffer, at: number): [value: number, next: number] | undefined {
  for (let value = 0, i = 0; i < 5; i++) {
    if (at + i >= b.length) return;
    value |= (b[at + i] & 127) << (7 * i);
    if (b[at + i] < 128) return [value >>> 0, at + i + 1];
  }
  throw new Error("This is not a Minecraft server");
}
const packet = (...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([varint(body.length), body]); };

function question(host: string, port: number): Buffer {
  const name = Buffer.from(host), at = Buffer.alloc(2);
  at.writeUInt16BE(port);
  // Version -1: only asking, not joining. The last 1 stands for the status
  return Buffer.concat([packet(varint(0), varint(-1), varint(name.length), name, at, varint(1)), packet(varint(0))]);
}
/** The text in the answer, or undefined while parts of it are missing. */
function answer(b: Buffer): string | undefined {
  const size = readVarint(b, 0);
  if (!size) return;
  if (size[0] > MAX) throw new Error("The answer is too large");
  if (b.length < size[1] + size[0]) return;
  const id = readVarint(b, size[1]), length = id && readVarint(b, id[1]);
  if (!length || id[0] !== 0 || length[1] + length[0] > size[1] + size[0]) throw new Error("This is not a Minecraft server");
  return b.toString("utf8", length[1], length[1] + length[0]);
}

/* ---------- What the server says ---------- */

/** Texts of the game are strings, lists, or objects with more of them inside. Colours are left out. */
const flat = (x: any, depth = 0): string => depth > 8 ? "" : typeof x === "string" ? x : Array.isArray(x) ? x.map((y) => flat(y, depth + 1)).join("") : x && typeof x === "object" ? flat(x.text ?? "", depth + 1) + flat(x.extra ?? [], depth + 1) : "";
const clean = (x: unknown, max: number) => flat(x).slice(0, 2000).replace(/§./gu, "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, max);
const count = (x: unknown) => Number.isFinite(x) ? Math.min(10_000_000, Math.max(0, Math.trunc(x as number))) : 0;

/** Nothing in it can be trusted: the server may belong to somebody else. */
export function read(json: string): Status {
  const x = JSON.parse(json);
  if (!x || typeof x !== "object") throw new Error("This is not a Minecraft server");
  const names: unknown[] = Array.isArray(x.players?.sample) ? x.players.sample.map((p: any) => p?.name) : [];
  // Some servers use this list for advertising, so only what can be the name of a player
  return { players: count(x.players?.online), max: count(x.players?.max), version: clean(x.version?.name, 40), text: clean(x.description, 120), names: names.filter((n): n is string => typeof n === "string" && /^\w{2,16}$/.test(n)).slice(0, 12) };
}

export async function ping(address: string, time = 5000): Promise<Status> {
  const to = parseAddress(address);
  if (!to) throw new Error("This is not an address");
  let { host, port } = to;
  if (!port && !isIP(host)) {
    // Like the game: the name can say that the server is at another address
    const late = new Promise<never>((_, no) => setTimeout(no, time).unref());
    const [srv] = await Promise.race([resolveSrv(`_minecraft._tcp.${host}`), late]).catch(() => []);
    if (srv) ({ name: host, port } = srv);
  }
  port ||= PORT;
  const allowed = config.privateNetwork ? () => true : publicAddress;
  if (isIP(host) && !allowed(host)) throw new Error("Address not allowed");
  return new Promise((ok, fail) => {
    let got = Buffer.alloc(0);
    const socket = connect({ host, port, lookup: guarded(allowed) }, () => socket.write(question(host, port)));
    const timer = setTimeout(() => socket.destroy(new Error("No answer")), time);
    socket.on("data", (d) => {
      got = Buffer.concat([got, d]);
      try { const text = answer(got); if (text !== undefined) { ok(read(text)); socket.destroy(); } } catch (e) { socket.destroy(e as Error); }
    });
    socket.on("error", fail).on("close", () => { clearTimeout(timer); fail(new Error("No answer")); });
  });
}
