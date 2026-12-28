/** OpenID Connect in both directions: logging in here with other accounts, and elsewhere with an account of this forum. */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, timingSafeEqual, verify } from "node:crypto";
import { config } from "./config.ts";
import { db, type Row } from "./db.ts";
import { isBanned } from "./auth.ts";
import { alert, joinGroup } from "./community.ts";
import { tr } from "./i18n.ts";
import { send } from "./fetch.ts";
import { API_RESOURCE, APP_SCOPES, MCP_RESOURCE, SCOPES as KEY_SCOPES } from "./keys.ts";
import { goodRedirect, idFor, isAddress, mayConnect, programsOn } from "./programs.ts";
import { absolute } from "./seo.ts";
import { saveSettings, settings } from "./settings.ts";
import { DAY, HOUR, MIN, newToken, sha256, url } from "./util.ts";

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");
const s256 = (s: string) => createHash("sha256").update(s).digest("base64url");

/* ---------- Tokens (JWT) ---------- */

const ALGORITHMS: Record<string, [kty: string, hash: string | null, options: object]> = { RS256: ["RSA", "sha256", {}], ES256: ["EC", "sha256", { dsaEncoding: "ieee-p1363" }], EdDSA: ["OKP", null, {}] };
/** Checks the signature with the keys of the issuer. The kind of signature must fit the kind of key. */
export function readToken(token: string, keys: Row[]): Row {
  const [head, body, signature, more] = token.split(".");
  if (!signature || more !== undefined) throw new Error("Broken token");
  const h = JSON.parse(Buffer.from(head, "base64url").toString()), a = Object.hasOwn(ALGORITHMS, h.alg) ? ALGORITHMS[h.alg] : undefined;
  if (!a) throw new Error(`Signatures of type ${h.alg} aren't supported`);
  const fitting = keys.filter((k) => k.kty === a[0] && (!h.kid || !k.kid || k.kid === h.kid) && k.use !== "enc");
  if (!fitting.some((k) => verify(a[1], Buffer.from(`${head}.${body}`), { key: createPublicKey({ key: k as any, format: "jwk" }), ...a[2] }, Buffer.from(signature, "base64url")))) throw new Error("The signature is wrong");
  return JSON.parse(Buffer.from(body, "base64url").toString());
}

/* ---------- Logging in here with another account ---------- */

export const services = () => db.all("SELECT * FROM login_services WHERE active = 1 ORDER BY name");
export const service = (id: number) => db.get("SELECT * FROM login_services WHERE id = ? AND active = 1", id);
export const callback = (id: number) => absolute(`/login/with/${id}/done`);
export const identitiesOf = (userId: number) => db.all("SELECT s.id, s.name, s.active, i.created_at FROM identities i JOIN login_services s ON s.id = i.service_id WHERE i.user_id = ? ORDER BY s.name", userId);

const known = new Map<string, { at: number; info: Row }>();
export async function discover(issuer: string): Promise<Row> {
  const old = known.get(issuer);
  if (old && old.at > Date.now() - HOUR) return old.info;
  const r = await send(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`);
  if (r.status !== 200) throw new Error(`No OpenID Connect service found there (${r.status})`);
  const info = JSON.parse(r.body);
  if (info.issuer !== issuer) throw new Error(`The service calls itself ${String(info.issuer).slice(0, 200)}. Enter exactly this address`);
  if (![info.authorization_endpoint, info.token_endpoint, info.jwks_uri].every((x) => typeof x === "string" && /^https?:\/\//.test(x))) throw new Error("The service doesn't describe itself completely");
  known.set(issuer, { at: Date.now(), info });
  return info;
}

interface Trip { service: number; nonce: string; verifier: string; next: string; userId: number; until: number }
const trips = new Map<string, Trip>();
/** Where to send the browser. `userId` connects the other account to a member who is logged in. */
export async function begin(s: Row, next: string, userId = 0): Promise<{ to: string; state: string }> {
  const info = await discover(s.issuer), state = newToken(), t: Trip = { service: s.id, nonce: newToken(), verifier: newToken(), next, userId, until: Date.now() + 15 * MIN };
  for (const [k, v] of trips) if (v.until < Date.now() || trips.size > 5000) trips.delete(k);
  trips.set(state, t);
  const to = new URL(info.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: "code", client_id: s.client_id, redirect_uri: callback(s.id), scope: `openid profile email${mapped(s.id).length && info.scopes_supported?.includes?.("groups") ? " groups" : ""}`, state, nonce: t.nonce, code_challenge: s256(t.verifier), code_challenge_method: "S256" })) to.searchParams.set(k, v);
  return { to: to.href, state };
}
export const abandon = (state: string) => trips.delete(state);
export interface Visitor { service: number; subject: string; email: string; verified: boolean; name: string; next: string; userId: number;
  /** What the service calls the groups of this person. Not there if nobody wants to know, or it couldn't be asked. */
  groups?: string[] }
export async function finish(s: Row, state: string, code: string, now = Date.now()): Promise<Visitor> {
  const t = trips.get(state);
  trips.delete(state);
  if (!t || t.until < now || t.service !== s.id) throw new Error("The login took too long");
  const info = await discover(s.issuer), form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: callback(s.id), code_verifier: t.verifier });
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" }, ways: string[] = info.token_endpoint_auth_methods_supported ?? ["client_secret_basic"];
  const enc = (v: string) => new URLSearchParams({ v }).toString().slice(2);
  if (ways.includes("client_secret_basic")) headers.Authorization = `Basic ${Buffer.from(`${enc(s.client_id)}:${enc(s.client_secret)}`).toString("base64")}`;
  else { form.set("client_id", s.client_id); form.set("client_secret", s.client_secret); }
  const r = await send(info.token_endpoint, { method: "POST", headers, body: form.toString() });
  if (r.status !== 200) throw new Error(`The service refused the login (${r.status}): ${r.body.slice(0, 200)}`);
  const claims = readToken(JSON.parse(r.body).id_token ?? "", JSON.parse((await send(info.jwks_uri)).body).keys ?? []);
  const audience = [claims.aud].flat();
  if (claims.iss !== info.issuer || !audience.includes(s.client_id) || (audience.length > 1 && claims.azp !== s.client_id)) throw new Error("The token is meant for somebody else");
  if (!(claims.exp * 1000 > now - MIN) || claims.nonce !== t.nonce) throw new Error("The token has expired or belongs to another login");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) throw new Error("The service doesn't say who this is");
  let groups: string[] | undefined;
  if (mapped(s.id).length) {
    groups = groupsIn(claims, s.groups_claim);
    // Some only say it when asked for more about the person
    if (!groups && typeof info.userinfo_endpoint === "string") try {
      const more = await send(info.userinfo_endpoint, { headers: { Authorization: `Bearer ${JSON.parse(r.body).access_token}` } }), x = more.status === 200 ? JSON.parse(more.body) : undefined;
      if (x?.sub === claims.sub) groups = groupsIn(x, s.groups_claim) ?? [];
    } catch { /* then everything stays as it is */ } else groups ??= [];
  }
  return { ...(groups ? { groups } : {}), service: s.id, subject: claims.sub, email: typeof claims.email === "string" ? claims.email.slice(0, 200) : "", verified: claims.email_verified === true || claims.email_verified === "true",
    name: String(claims.preferred_username ?? claims.name ?? claims.nickname ?? "").split("@")[0].replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^[_-]+/, "").slice(0, 24), next: t.next, userId: t.userId };
}
/** `path` is a name, or several with dots between them, such as realm_access.roles. Nothing if it isn't there. */
export function groupsIn(claims: Row, path: string): string[] | undefined {
  const name = path || "groups";
  const x = Object.hasOwn(claims, name) ? claims[name] : name.split(".").reduce((at: any, k) => typeof at === "object" && at !== null && Object.hasOwn(at, k) ? at[k] : undefined, claims);
  return x === undefined || x === null ? undefined : [x].flat().filter((g) => typeof g === "string").slice(0, 1000);
}
/** Which of their groups lead to which of ours. Never to one of the team: whoever runs the service would otherwise decide who runs the forum. */
export const mapped = (serviceId: number) => db.all("SELECT m.theirs, m.group_id, g.name FROM service_groups m JOIN groups g ON g.id = m.group_id WHERE m.service_id = ? AND g.is_staff = 0 AND g.areas = '' AND g.builtin = 0 ORDER BY g.name, m.theirs", serviceId);
/** After every login: into the groups the service names, and out of those it doesn't name any more. Who was put in by hand stays. */
export function followGroups(userId: number, v: Visitor) {
  if (!v.groups) return;
  const all = mapped(v.service), mine = new Set(v.groups), should = new Set(all.filter((m) => mine.has(m.theirs)).map((m) => m.group_id));
  for (const id of new Set(all.map((m) => m.group_id as number))) {
    const old = db.get("SELECT auto FROM user_groups WHERE user_id = ? AND group_id = ?", userId, id);
    if (should.has(id) && !old) { joinGroup(userId, id, 2); const name = all.find((m) => m.group_id === id)!.name; alert(userId, () => tr`You are now in the group “${name}”`, "/groups"); }
    if (!should.has(id) && old?.auto === 2) db.run("DELETE FROM user_groups WHERE user_id = ? AND group_id = ?", userId, id);
  }
}
/** When a service doesn't count any more, for one member or for all: what came from it goes. */
export function forgetGroups(serviceId: number, userId?: number) {
  const ids = [...new Set(mapped(serviceId).map((m) => m.group_id as number))], who = userId === undefined ? db.all("SELECT user_id FROM identities WHERE service_id = ?", serviceId).map((i) => i.user_id as number) : [userId];
  for (const g of ids) for (const u of who) db.run("DELETE FROM user_groups WHERE user_id = ? AND group_id = ? AND auto = 2", u, g);
}
export const memberOf = (v: Visitor) => db.get("SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.service_id = ? AND i.subject = ?", v.service, v.subject);
/** Returns an error message or an empty string. */
export function connect(userId: number, v: Visitor): string {
  const other = memberOf(v);
  if (other) return other.id === userId ? "" : "This account is already connected with another member.";
  if (db.get("SELECT 1 FROM identities WHERE user_id = ? AND service_id = ?", userId, v.service)) return "You're already connected with another account there. Disconnect it first.";
  db.run("INSERT INTO identities VALUES (?, ?, ?, ?)", v.service, v.subject, userId, Date.now());
  return "";
}

/* ---------- Logging in elsewhere with an account of this forum ---------- */

export const SCOPES: Record<string, string> = { openid: "Know that it's you", profile: "See your name and picture", email: "See your email address", groups: "See which groups you belong to" };
/** What programs can ask for beyond that. "offline_access" is the usual name for staying connected, which every program with access to the API does. */
export const APP: Record<string, string> = Object.fromEntries(APP_SCOPES.map((s) => [s, KEY_SCOPES[s]]));
export const OFFLINE = "offline_access";
export const RESOURCES = [API_RESOURCE, MCP_RESOURCE];
/** Assistants can connect as soon as the administration lets any program act for members. */
export const mcpOn = () => programsOn() || !!db.get("SELECT 1 FROM clients WHERE api = 1 AND url = ''");
/** A connection ends after this many days without use. */
export const UNUSED_DAYS = 60;
function key() {
  if (!settings().oidcKey) saveSettings({ oidcKey: JSON.stringify(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" })) });
  const jwk = JSON.parse(settings().oidcKey);
  return { jwk, kid: s256(jwk.n).slice(0, 16) };
}
export const publicKeys = () => { const { jwk, kid } = key(); return { keys: [{ kty: "RSA", n: jwk.n, e: jwk.e, kid, use: "sig", alg: "RS256" }] }; };
export function signToken(claims: Row): string {
  const { jwk, kid } = key(), text = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT", kid }))}.${b64(JSON.stringify(claims))}`;
  return `${text}.${sign("sha256", Buffer.from(text), createPrivateKey({ key: jwk, format: "jwk" })).toString("base64url")}`;
}
export const description = () => ({
  issuer: config.siteUrl, authorization_endpoint: absolute("/oauth/authorize"), token_endpoint: absolute("/oauth/token"), userinfo_endpoint: absolute("/oauth/userinfo"), jwks_uri: absolute("/oauth/keys"),
  scopes_supported: [...Object.keys(SCOPES), ...APP_SCOPES, OFFLINE], response_types_supported: ["code"], response_modes_supported: ["query"], grant_types_supported: ["authorization_code", "refresh_token"], authorization_response_iss_parameter_supported: true, subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
  token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"], code_challenge_methods_supported: ["S256"],
  claims_supported: ["sub", "name", "preferred_username", "picture", "profile", "email", "email_verified", "groups"],
  ...(programsOn() ? { client_id_metadata_document_supported: true } : {}),
});
/** The same for programs that only want to use the API. What is about knowing people stays out, or some ask for it. */
export function serverDescription() {
  const { userinfo_endpoint, jwks_uri, subject_types_supported, id_token_signing_alg_values_supported, claims_supported, ...rest } = description();
  return { ...rest, scopes_supported: [...APP_SCOPES, OFFLINE] };
}

export const clients = () => db.all("SELECT * FROM clients WHERE url = '' ORDER BY name");
/** By the name it uses for itself, which is an address for those nobody has added. */
export const client = (id: string) => db.get("SELECT * FROM clients WHERE id = ? AND url = ?", isAddress(id) ? idFor(id) : id, isAddress(id) ? id : "");
export const clientByKey = (id: string) => db.get("SELECT * FROM clients WHERE id = ?", id);
export const cleanRedirects = (s: string) => [...new Set(s.split("\n").map((l) => l.trim()).filter(Boolean))].slice(0, 10);
export { goodRedirect };
export function addClient(name: string, redirects: string[], secret: boolean, api = false): { id: string; secret: string } {
  const id = newToken().slice(0, 20), s = secret ? newToken() : "";
  db.run("INSERT INTO clients (id, name, secret_hash, redirects, created_at, api) VALUES (?, ?, ?, ?, ?, ?)", id, name, s ? sha256(s) : null, redirects.join("\n"), Date.now(), api ? 1 : 0);
  return { id, secret: s };
}
/** Whether it may ask members to use the API in their name. Turning that off ends all connections. */
export function setApi(id: string, on: boolean) {
  db.run("UPDATE clients SET api = ? WHERE id = ?", on ? 1 : 0, id);
  if (!on) { db.run("DELETE FROM client_refresh WHERE client_id = ?", id); db.run("DELETE FROM client_tokens WHERE client_id = ? AND resource <> ''", id); }
}
export const claimsOf = (u: Row, scope: string[]): Row => ({
  sub: String(u.id),
  ...(scope.includes("profile") ? { name: u.username, preferred_username: u.username, profile: absolute(url("member", u.id, u.username)), ...(u.avatar_at ? { picture: absolute(`/avatar/${u.id}?v=${u.avatar_at}`) } : {}) } : {}),
  ...(scope.includes("email") ? { email: u.email, email_verified: !!u.email_verified_at } : {}),
  ...(scope.includes("groups") ? { groups: db.all("SELECT g.name FROM groups g WHERE g.id = ?1 OR g.id IN (SELECT group_id FROM user_groups WHERE user_id = ?2) ORDER BY g.name", u.group_id, u.id).map((g) => g.name) } : {}),
});
export const grantOf = (userId: number, clientId: string): string[] => (db.value("SELECT scope FROM client_grants WHERE user_id = ? AND client_id = ?", userId, clientId) ?? "").split(" ").filter(Boolean);
export const grantsOf = (userId: number) => db.all("SELECT c.id, c.name, c.url, g.scope, g.created_at, g.used_at FROM client_grants g JOIN clients c ON c.id = g.client_id WHERE g.user_id = ? ORDER BY c.name", userId);
export function grant(userId: number, clientId: string, scope: string[]) {
  db.run("INSERT INTO client_grants (user_id, client_id, scope, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, client_id) DO UPDATE SET scope = excluded.scope, created_at = excluded.created_at", userId, clientId, scope.join(" "), Date.now());
}
export function revoke(userId: number, clientId: string) {
  for (const t of ["client_grants", "client_codes", "client_tokens", "client_refresh"]) db.run(`DELETE FROM ${t} WHERE user_id = ? AND client_id = ?`, userId, clientId);
}
export function createCode(u: Row, r: { client: string; redirect: string; scope: string[]; nonce: string; challenge: string; resource: string }): string {
  const code = newToken();
  db.run("DELETE FROM client_codes WHERE expires_at < ?", Date.now());
  db.run("INSERT INTO client_codes (code_hash, client_id, user_id, redirect, scope, nonce, challenge, auth_at, expires_at, resource) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", sha256(code), r.client, u.id, r.redirect, r.scope.join(" "), r.nonce, r.challenge, u.session_at ?? Date.now(), Date.now() + 2 * MIN, r.resource);
  return code;
}
/** The program behind a request for tokens, if its secret is right. */
function proven(clientId: string, secret: string): Row | undefined {
  const c = client(clientId);
  return c && (!c.secret_hash || timingSafeEqual(Buffer.from(sha256(secret)), Buffer.from(c.secret_hash))) ? c : undefined;
}
const active = (userId: number) => { const u = db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", userId); return u && !isBanned(u) ? u : undefined; };
/** Tokens that only say who somebody is have no resource and can't be renewed. The others belong to a connection, the family. */
function issue(c: Row, u: Row, scope: string, resource: string, family: string, now: number, renewable = scope): Row {
  const token = (resource ? "dna_" : "") + newToken(), next = resource ? `dnr_${newToken()}` : "";
  db.run("DELETE FROM client_tokens WHERE expires_at < ?", now);
  db.run("INSERT INTO client_tokens (token_hash, client_id, user_id, scope, expires_at, resource, family) VALUES (?, ?, ?, ?, ?, ?, ?)", sha256(token), c.id, u.id, scope, now + HOUR, resource, family);
  if (next) {
    db.run("DELETE FROM client_refresh WHERE expires_at < ?", now);
    db.run("INSERT INTO client_refresh (token_hash, client_id, user_id, scope, resource, family, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)", sha256(next), c.id, u.id, renewable, resource, family, now + UNUSED_DAYS * DAY);
  }
  return { access_token: token, token_type: "Bearer", expires_in: HOUR / 1000, scope, ...(next ? { refresh_token: next } : {}) };
}
/** Exchanges the code for tokens. Every code works once, whether or not the rest is right. */
export function redeem(clientId: string, secret: string, form: { code: string; redirect: string; verifier: string; resource?: string }, now = Date.now()): Row {
  const c = proven(clientId, secret);
  if (!c) return { error: "invalid_client" };
  const found = db.get("SELECT * FROM client_codes WHERE code_hash = ? AND client_id = ?", sha256(form.code), c.id), k = found && db.run("DELETE FROM client_codes WHERE code_hash = ?", found.code_hash).changes ? found : undefined;
  const u = k && active(k.user_id);
  if (!k || !u || k.expires_at < now || k.redirect !== form.redirect || (k.challenge ? s256(form.verifier) !== k.challenge : !c.secret_hash) || (k.resource && !c.api) || (c.url && !mayConnect(u))) return { error: "invalid_grant" };
  if (k.resource && form.resource && form.resource !== k.resource) return { error: "invalid_target" };
  const scope = k.scope.split(" "), seconds = Math.floor(now / 1000);
  return { ...issue(c, u, k.scope, k.resource, k.resource ? newToken() : "", now), ...(scope.includes("openid") ? {
    id_token: signToken({ iss: config.siteUrl, aud: clientId, iat: seconds, exp: seconds + HOUR / 1000, auth_time: Math.floor(k.auth_at / 1000), ...(k.nonce ? { nonce: k.nonce } : {}), ...claimsOf(u, scope) }) } : {}) };
}
/** Exchanges the token for renewing. Each works once: a second use means that somebody has a copy, and nobody knows who is the right one. */
export function renew(clientId: string, secret: string, form: { token: string; scope?: string; resource?: string }, now = Date.now()): Row {
  const c = proven(clientId, secret);
  if (!c) return { error: "invalid_client" };
  const t = db.get("SELECT * FROM client_refresh WHERE token_hash = ? AND client_id = ? AND expires_at > ?", sha256(form.token), c.id, now), u = t && active(t.user_id);
  const copied = () => { for (const table of ["client_refresh", "client_tokens"]) db.run(`DELETE FROM ${table} WHERE family = ? AND client_id = ?`, t!.family, c.id); return { error: "invalid_grant" }; };
  if (t?.used_at) return copied();
  if (!t || !u || !c.api || (c.url && !mayConnect(u))) return { error: "invalid_grant" };
  if (form.resource && form.resource !== t.resource) return { error: "invalid_target" };
  // Less than before is possible, more needs the member again
  const had: string[] = t.scope.split(" "), wanted = (form.scope ?? "").split(/\s+/).filter(Boolean);
  if (wanted.some((s) => !had.includes(s))) return { error: "invalid_scope" };
  if (!db.run("UPDATE client_refresh SET used_at = ? WHERE token_hash = ? AND used_at IS NULL", now, t.token_hash).changes) return copied();
  return issue(c, u, wanted.length ? had.filter((s) => wanted.includes(s)).join(" ") : t.scope, t.resource, t.family, now, t.scope);
}
export function userinfo(token: string): Row | undefined {
  const t = db.get("SELECT * FROM client_tokens WHERE token_hash = ? AND expires_at > ?", sha256(token), Date.now()), u = t && active(t.user_id), scope = t?.scope.split(" ") ?? [];
  return u && scope.includes("openid") ? claimsOf(u, scope) : undefined;
}
