/** Personal keys for programs. A key acts as its member, limited to what was ticked when it was made. */
import { config } from "./config.ts";
import { db, type Row } from "./db.ts";
import { isBanned } from "./auth.ts";
import { mayConnect } from "./programs.ts";
import { DAY, MIN, newToken, sha256 } from "./util.ts";

export const SCOPES: Record<string, string> = {
  read: "Read everything you can read, and your notifications",
  write: "Write topics and posts, change your own, react and follow",
  messages: "Read and send private messages",
  moderate: "Moderate where you are a moderator",
};
export const MAX_KEYS = 20;
/** What a member can allow a program that asks on a page of the forum, see oidc.ts. Moderating needs a key of one's own. */
export const APP_SCOPES = ["read", "write", "messages"];
/** What a token for the API is made out to. One that is meant for something else doesn't work there. */
export const API_RESOURCE = `${config.siteUrl}/api/v1`;
/** The same for AI assistants, see routes/mcp.ts. Private messages aren't on offer there: they contain what others wrote in confidence. */
export const MCP_RESOURCE = `${config.siteUrl}/mcp`, MCP_SCOPES = ["read", "write"];

export const keysOf = (userId: number) => db.all("SELECT * FROM api_keys WHERE user_id = ? ORDER BY id DESC", userId);
/** Returns the key. It is only stored as a hash, so this is the one chance to show it. */
export function createKey(userId: number, name: string, scopes: string[], days: number): string {
  const token = `dnf_${newToken()}`, chosen = Object.keys(SCOPES).filter((s) => s === "read" || scopes.includes(s));
  db.run("INSERT INTO api_keys (user_id, name, key_hash, scopes, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)", userId, name, sha256(token), chosen.join(" "), Date.now(), days ? Date.now() + days * DAY : null);
  return token;
}
export function keyUser(token: string): { user: Row; scopes: Set<string> } | undefined {
  if (token.startsWith("dna_")) return appUser(token, API_RESOURCE);
  if (!token.startsWith("dnf_")) return undefined;
  const now = Date.now(), k = db.get("SELECT * FROM api_keys WHERE key_hash = ? AND (expires_at IS NULL OR expires_at > ?)", sha256(token), now);
  const user = k && db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", k.user_id);
  if (!user || isBanned(user)) return undefined;
  if (now - (k.used_at ?? 0) > MIN) db.run("UPDATE api_keys SET used_at = ? WHERE id = ?", now, k.id);
  return { user, scopes: new Set(k.scopes.split(" ")) };
}
/** The member a program acts for, with what the member still allows. Taking something back counts from the next request on. */
export function appUser(token: string, resource: string): { user: Row; scopes: Set<string> } | undefined {
  const now = Date.now(), t = db.get(`SELECT t.user_id, t.client_id, t.scope, g.scope allowed, g.used_at, c.url FROM client_tokens t JOIN clients c ON c.id = t.client_id AND c.api = 1
    JOIN client_grants g ON g.user_id = t.user_id AND g.client_id = t.client_id WHERE t.token_hash = ? AND t.resource = ? AND t.expires_at > ?`, sha256(token), resource, now);
  const user = t && db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", t.user_id);
  if (!user || isBanned(user) || (t.url && !mayConnect(user))) return undefined;
  if (now - (t.used_at ?? 0) > MIN) db.run("UPDATE client_grants SET used_at = ? WHERE user_id = ? AND client_id = ?", now, t.user_id, t.client_id);
  const given = t.scope.split(" "), allowed = t.allowed.split(" ");
  return { user, scopes: new Set(APP_SCOPES.filter((s) => given.includes(s) && allowed.includes(s))) };
}
