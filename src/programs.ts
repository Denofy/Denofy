/** Programs nobody has added: they introduce themselves with an address where they describe themselves (Client ID Metadata Document). */
import { createHash } from "node:crypto";
import { Access } from "./access.ts";
import { config } from "./config.ts";
import { db, type Row } from "./db.ts";
import { fetchFile } from "./fetch.ts";
import { settings } from "./settings.ts";
import { HOUR, Limiter, MIN } from "./util.ts";

export const programsOn = () => settings().programs === "1";
/** Whether this member may use such programs at all. Checked at every request, not only when connecting. */
export const mayConnect = (u: Row) => programsOn() && new Access(u).fine("connect");
export const isAddress = (clientId: string) => /^https?:\/\//.test(clientId);
/** Addresses can be longer than what fits in the key of the table. */
export const idFor = (address: string) => `url_${createHash("sha256").update(address).digest("base64url")}`;
const LOCAL = ["localhost", "127.0.0.1", "[::1]"];
/** On the computer of the member, where any program can listen. */
export const isLocal = (redirect: string) => { const u = new URL(redirect); return u.protocol === "http:" && LOCAL.includes(u.hostname); };
/** Only encrypted addresses, except on the own computer. */
export const goodRedirect = (s: string) => URL.canParse(s) && s.length <= 1000 && !/[#\n]/.test(s) && (new URL(s).protocol === "https:" || isLocal(s));

/** Has to be written exactly as a browser would, so one program can't have two addresses, or look like another. */
function goodAddress(address: string): boolean {
  if (address.length > 500 || !URL.canParse(address)) return false;
  const u = new URL(address), own = new URL(config.siteUrl);
  // Members can upload files here. None of them may speak in the name of the forum
  return u.href === address && (u.protocol === "https:" || config.privateNetwork) && (!u.port || config.privateNetwork) && !u.username && !u.password && !u.hash && u.pathname !== "/" && u.host !== own.host;
}
export function readDescription(address: string, text: string): { name: string; redirects: string[] } {
  let d: Row;
  try { d = JSON.parse(text); } catch { throw new Error("There is no description at this address"); }
  if (d?.client_id !== address) throw new Error("It names another address as its own");
  const name = typeof d.client_name === "string" ? d.client_name.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 60).trim() : "";
  if (!name) throw new Error("The name is missing");
  const redirects: string[] = Array.isArray(d.redirect_uris) ? d.redirect_uris.filter((x: unknown) => typeof x === "string" && goodRedirect(x)).slice(0, 20) : [];
  if (!redirects.length) throw new Error("There is no address to return to that can be used");
  // Without a secret that both sides know, only this kind works. Some programs offer it as one of several
  const ways = [d.token_endpoint_auth_methods_supported, d.token_endpoint_auth_method].flat().filter((x) => typeof x === "string");
  if (d.client_secret !== undefined || (ways.length && !ways.includes("none"))) throw new Error("It wants to prove itself in a way that isn't supported");
  return { name, redirects };
}

const KEPT = 500, known = new Map<string, { until: number; row: Promise<Row> }>(), asking = new Limiter(20, HOUR);
async function ask(address: string): Promise<Row> {
  const r = await fetchFile(address, { max: 20_000, time: 5000, follow: false, headers: { Accept: "application/json" }, ...(config.privateNetwork ? { allowed: () => true, ports: [new URL(address).port] } : {}) }).catch((e: Error) => {
    throw new Error(/too large/.test(e.message) ? "The description is too large" : /not allowed/.test(e.message) ? "Its address can't be used" : "The other server can't be reached");
  });
  if (r.status !== 200 || !/^application\/([\w.-]+\+)?json\b/i.test(r.type)) throw new Error("There is no description at this address");
  const d = readDescription(address, r.body.toString("utf8"));
  return { id: idFor(address), url: address, name: d.name, redirects: d.redirects.join("\n"), secret_hash: null };
}
/** What the program says about itself, at most an hour old. A mistake is remembered for a minute. */
export async function program(address: string, userId: number): Promise<Row> {
  if (!goodAddress(address)) throw new Error("Its address can't be used");
  let k = known.get(address);
  if (!k || k.until < Date.now()) {
    if (asking.blocked(String(userId))) throw new Error("Too many new programs in a short time");
    asking.hit(String(userId));
    const row = ask(address), entry = k = { until: Date.now() + HOUR, row };
    row.catch(() => { entry.until = Date.now() + MIN; });
    known.delete(address);
    if (known.size >= KEPT) known.delete(known.keys().next().value!);
    known.set(address, entry);
  }
  const row = await k.row;
  return { ...row, api: db.value("SELECT api FROM clients WHERE id = ?", row.id) ?? 1 };
}
/** Stored only once somebody agrees. Those nobody uses any more go, but blocked ones stay blocked. */
export function remember(p: Row) {
  db.run("DELETE FROM clients WHERE url <> '' AND api = 1 AND NOT EXISTS (SELECT 1 FROM client_grants g WHERE g.client_id = clients.id)");
  db.run("INSERT INTO clients (id, name, secret_hash, redirects, created_at, api, url) VALUES (?, ?, NULL, ?, ?, 1, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, redirects = excluded.redirects", p.id, p.name, p.redirects, Date.now(), p.url);
}
/** Whether the program may send members back there. On the own computer the port changes every time, so only the rest has to fit. */
export function leadsBack(c: Row, redirect: string): boolean {
  const list: string[] = c.redirects.split("\n");
  if (list.includes(redirect)) return true;
  if (!c.url || !goodRedirect(redirect) || !isLocal(redirect)) return false;
  const bare = (s: string) => { const u = new URL(s); u.port = ""; return u.href; };
  return list.some((x) => isLocal(x) && bare(x) === bare(redirect));
}
export const programs = () => db.all("SELECT c.*, (SELECT COUNT(*) FROM client_grants g WHERE g.client_id = c.id) n FROM clients c WHERE c.url <> '' ORDER BY c.name, c.url");
/** Turning it off ends all these connections. */
export function endPrograms() {
  for (const t of ["client_refresh", "client_tokens", "client_codes"]) db.run(`DELETE FROM ${t} WHERE client_id IN (SELECT id FROM clients WHERE url <> '')`);
}
