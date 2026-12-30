import { countView } from "./stats.ts";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { extname } from "node:path";
import { config } from "./config.ts";
import { Raw } from "./html.ts";
import type { Row } from "./db.ts";
import { Access, type Team } from "./access.ts";
import { areasAt } from "./admin-menu.ts";
import { confirmed, sessionUser } from "./auth.ts";
import { appUser, keyUser, MCP_RESOURCE } from "./keys.ts";
import { logError } from "./errors.ts";
import { guard } from "./guard.ts";
import { newPlace } from "./old-links.ts";
import { isCloudflare, network } from "./util.ts";
import { fromBrowser, inLanguage, languages, tr } from "./i18n.ts";
import { imageSources, throughUs } from "./pictures.ts";
import { settings } from "./settings.ts";
import { versionOf } from "./style.ts";
import { errorPage } from "./views/layout.ts";

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
/** Aborts the request and redirects, e.g. to the login page. */
export class Redirect extends Error {
  readonly to: string;
  constructor(to: string) { super("redirect"); this.to = to; }
}
/** The administration asks for the password first. What was sent waits meanwhile, see routes/confirm.ts. */
export class Unconfirmed extends Error {}
const asking: { page?: (c: Ctx) => Promise<Res> } = {};
export const onUnconfirmed = (page: (c: Ctx) => Promise<Res>) => { asking.page = page; };
export const notFound = (what = "This page doesn't exist.") => new HttpError(404, what);
export const forbidden = (why = "You don't have permission to do that.") => new HttpError(403, why);

export interface Res { status: number; headers: Record<string, string>; body: string | Uint8Array;
  /** Keeps the connection open and writes to it later. */
  stream?: (res: ServerResponse) => void }

/** Messages that get a tick: what was asked for has happened. */
const WORKED = /^(Saved|Done|Published|Bookmarked|Marked)\b|\b(saved|published|counted|changed|added)\.$/;
export class Ctx {
  readonly req: IncomingMessage;
  readonly url: URL;
  readonly user: Row | null;
  readonly access: Access;
  params: Record<string, string> = {};
  flash = "";
  /** The message says that something worked. The browser draws a tick beside it. */
  done = false;
  language = "en";
  /** The pattern that matched, e.g. /reset/:token. Safe to log, unlike the address. */
  route = "";
  /** Requests to the API identify themselves with a key and never with cookies, so other sites can't misuse a login. */
  readonly api: boolean;
  /** The place for AI assistants. It identifies them like the API, but with tokens of its own. */
  readonly mcp: boolean;
  readonly badKey: boolean = false;
  /** Only the content of an administration page is wanted, without anything around it: for the search in there. */
  bare = false;
  /** Lets one page load more than others. */
  policy?: (csp: string) => string;
  /** Set by pages whose editor belongs to a forum where this member can't attach files. */
  noFiles = false;
  private outCookies: string[] = [];
  private sent?: Buffer | Error;
  private readonly inCookies: Map<string, string>;

  /** `sent`: what came with it, if that was read already. */
  constructor(req: IncomingMessage, sent?: Buffer | Error) {
    this.req = req; this.sent = sent;
    this.url = new URL(req.url ?? "/", "http://local");
    this.inCookies = new Map((req.headers.cookie ?? "").split(";").map((c) => {
      const i = c.indexOf("=");
      return [c.slice(0, i).trim(), c.slice(i + 1).trim()];
    }));
    this.mcp = this.path === "/mcp";
    this.api = this.mcp || /^\/api\/v1(\/|$)/.test(this.path);
    if (this.api) {
      const given = req.headers.authorization, token = /^Bearer (\S+)$/i.exec(given ?? "")?.[1] ?? "", k = !given ? undefined : this.mcp ? appUser(token, MCP_RESOURCE) : keyUser(token);
      this.badKey = !!given && !k;
      this.user = k?.user ?? null;
      this.access = new Access(this.user, k?.scopes ?? new Set());
      return;
    }
    this.user = sessionUser(this.cookie("sid"));
    const chosen = this.cookie("lang");
    this.language = this.user?.language || (this.user ? "" : languages.has(chosen) ? chosen : fromBrowser(req.headers["accept-language"])) || settings().language;
    this.access = new Access(this.user);
    const flash = this.cookie("flash");
    if (flash) {
      try { const said = decodeURIComponent(flash); this.done = said.startsWith("+"); this.flash = said.slice(Number(this.done)).slice(0, 300); } catch { /* ignore a broken cookie */ }
    }
  }

  get path() { return this.url.pathname; }
  get id() { return Number(this.params.id); }
  get ip() {
    const fwd = config.trustProxy ? String(this.req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim() : "";
    // Our proxy saw Cloudflare, which names the visitor in a header of its own. From anyone else, that header is worth nothing.
    const visitor = fwd && isCloudflare(fwd) ? String(this.req.headers["cf-connecting-ip"] ?? "").trim() : "";
    if (isIP(visitor)) return visitor;
    return fwd || this.req.socket.remoteAddress || "?";
  }
  q(name: string) { return (this.url.searchParams.get(name) ?? "").trim(); }
  /** A number from the address, such as the id of a topic. 0 if it isn't a whole one that the database can hold. */
  num(name: string) { const n = Number(this.q(name)); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
  get page() { return Math.min(Math.max(1, parseInt(this.q("page")) || 1), 1_000_000); }

  cookie(name: string) { return this.inCookies.get(name) ?? ""; }
  setCookie(name: string, value: string, maxAge: number) {
    const secure = config.baseUrl.startsWith("https:") ? "; Secure" : "";
    this.outCookies.push(`${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
  }
  /** Tells the browser that this text has arrived, so that it can forget its own copy of the draft. See app.js. */
  arrived(key: string) { this.outCookies.push(`sent=${key}; Path=/; SameSite=Lax; Max-Age=60${config.baseUrl.startsWith("https:") ? "; Secure" : ""}`); }
  get cookies() { return this.outCookies; }
  /** The connection for limits: with IPv6, one visitor has far more than one address. */
  get net() { return network(this.ip); }

  /** The signed-in member, or a redirect to the login page. */
  need(): Row {
    if (this.user) return this.user;
    if (this.api) throw new HttpError(401, "This needs an API key.");
    // A form that was sent after the session had ended: back to its page, where the draft waits
    const from = this.req.headers.referer ?? "", back = this.req.method === "GET" ? this.path + this.url.search : ours(this.req, from) ? new URL(from).pathname + new URL(from).search : "/";
    throw new Redirect(`/login?next=${encodeURIComponent(back)}`);
  }
  /** Signed in and, if required, with a confirmed email address. */
  needConfirmed(): Row {
    const u = this.need();
    if (this.access.mustConfirm) throw forbidden("Confirm your email address first. You'll find the link in the email we sent you.");
    if (this.access.mustAgree) { if (this.api) throw forbidden("Our terms, rules or privacy policy have changed. Read them on the forum and agree first."); throw new Redirect("/agree"); }
    return u;
  }
  /** For what the team does with members, see TEAM in access.ts. */
  needTeam(right: Team): Row {
    const u = this.need();
    if (this.access.team(right)) return u;
    throw this.access.paused ? new Redirect("/account/security") : forbidden();
  }
  /** May administer the page at this address, or the given areas, without having been asked for the password. */
  needArea(areas: readonly string[] = areasAt(this.path)): Row {
    const u = this.need();
    if (this.access.paused) throw new Redirect("/account/security");
    if (!this.access.mayAdmin(areas)) throw forbidden(this.access.areas.size ? "You administer other areas of this forum. Ask a full administrator." : undefined);
    return u;
  }
  /**
   * For everything in the administration. The address decides which area it is, see admin-menu.ts.
   * Also asks for the password if that wasn't done lately.
   */
  needAdmin(areas?: readonly string[]): Row {
    const u = this.needArea(areas);
    if (!confirmed(u, this.cookie("sid"))) throw new Unconfirmed();
    return u;
  }

  async raw(limit: number): Promise<Buffer> {
    if (this.sent instanceof Error) throw this.sent;
    const sent = this.sent ?? await bodyOf(this.req, limit);
    return this.sent = sent;
  }
  async form(): Promise<Form> { return new Form((await this.raw(FORM)).toString("utf8")); }

  html(body: Raw, status = 200): Res {
    return { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" }, body: "<!doctype html>" + throughUs(body.s) };
  }
  json(data: unknown, status = 200): Res {
    return { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(data) };
  }
  redirect(to: string, flash = ""): Res {
    if (flash) this.setCookie("flash", encodeURIComponent((WORKED.test(flash) ? "+" : "") + tr(flash)), 60);
    // The cards for logging in (public/password.js) finish their movement first and go there themselves
    if (this.req.headers["x-card"]) return this.json({ to });
    return { status: 303, headers: { Location: to }, body: "" };
  }
}

const FORM = 400_000;
async function bodyOf(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  // What is too large is refused, but the request stays open: see answerEarly()
  for await (const c of req.iterator({ destroyOnReturn: false })) {
    size += c.length;
    if (size > limit) throw new HttpError(413, "That is too large.");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}
/** Forms and calls of the API are read before anything else. On a slow line that takes a while, and the topic could be locked or merged and the member banned meanwhile. Files are larger, their routes ask first. */
async function early(req: IncomingMessage): Promise<Buffer | Error | undefined> {
  const type = String(req.headers["content-type"] ?? ""), path = req.url ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded") && !(type.startsWith("application/json") && /^\/(mcp|api\/v1\/(?!files))/.test(path))) return undefined;
  try { return await bodyOf(req, FORM); } catch (e) { return e as Error; }
}

export const oneLine = (s: string, max = 200) => s.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]+/gu, " ").trim().slice(0, max);
export const lines = (s: string) => s.replace(/\r\n?/g, "\n").trim();

export class Form {
  private readonly data: URLSearchParams;
  constructor(body: string) { this.data = new URLSearchParams(body); }
  /** Single-line, trimmed value without control characters. */
  str(name: string, max = 200) { return oneLine(this.data.get(name) ?? "", max); }
  /** Multi-line text, not truncated, so that overlong input can be reported. */
  text(name: string) { return lines(this.data.get(name) ?? ""); }
  secret(name: string) { return this.data.get(name) ?? ""; }
  /** Never more than the database can hold. */
  int(name: string) { return Math.min(Math.max(-Number.MAX_SAFE_INTEGER, parseInt(this.data.get(name) ?? "") || 0), Number.MAX_SAFE_INTEGER); }
  has(name: string) { return this.data.has(name); }
  all(name: string) { return this.data.getAll(name); }
  ints(name: string) { return this.data.getAll(name).map(Number).filter(Number.isSafeInteger); }
}

/** Only allow targets on this site. */
export function safePath(p: string): string {
  if (!/^\/(?![/\\])/.test(p)) return "/";
  try {
    const u = new URL(p, "http://local");
    // Dots in a path are gone by now, so /.//evil.example has become //evil.example
    return u.host === "local" && !u.pathname.startsWith("//") ? u.pathname + u.search + u.hash : "/";
  } catch { return "/"; }
}

type Handler = (c: Ctx) => Res | Promise<Res>;
interface Route { pattern: string; method: string; re: RegExp; keys: string[]; fn: Handler; crossSite: boolean }
const routes: Route[] = [];
function add(method: string, pattern: string, fn: Handler, crossSite = false): () => void {
  const keys: string[] = [];
  const re = pattern.replace(/:(\w+)/g, (_, k) => {
    keys.push(k);
    return k === "id" ? String.raw`(\d{1,15})(?:-[^/]*)?` : "([^/]+)";
  });
  const route = { pattern, method, re: new RegExp(`^${re}$`), keys, fn, crossSite };
  routes.push(route);
  return () => { const i = routes.indexOf(route); if (i >= 0) routes.splice(i, 1); };
}
export const hasRoute = (method: string, pattern: string) => routes.some((r) => r.method === method && r.pattern === pattern);
export const get = (p: string, fn: Handler) => add("GET", p, fn);
/** `crossSite` skips the CSRF check. Only for actions that prove themselves with a secret token. */
export const post = (p: string, fn: Handler, o: { crossSite?: boolean } = {}) => add("POST", p, fn, o.crossSite);

/** For the API, whose requests carry a key instead of cookies. */
export const api = (method: string, p: string, fn: Handler) => add(method, p, fn, true);

/**
 * CSRF protection: POST requests must come from this site.
 * Browsers set Sec-Fetch-Site and Origin themselves; scripts can't forge them.
 */
function sameOrigin(req: IncomingMessage): boolean {
  const site = req.headers["sec-fetch-site"];
  return site ? site === "same-origin" : isOwn(req);
}
function ours(req: IncomingMessage, address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { origin, host } = new URL(address);
  return (!!config.baseUrl && origin === new URL(config.baseUrl).origin) || host === req.headers.host;
}
/** Whether the origin, which browsers send along, is this forum. */
export function isOwn(req: IncomingMessage): boolean {
  return ours(req, req.headers.origin ?? "");
}

const MIME: Record<string, string> = { ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const STATIC = /^\/static\/([\w-]+\.(?:css|js|svg|png|woff2))$/;

const SECURITY = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https: data: blob:; font-src 'self'; media-src 'self'; manifest-src 'self'; worker-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
};

/** Browsers then never ask without encryption, not even for the first page. Counts for half a year after every visit. */
const HTTPS = config.baseUrl.startsWith("https:");

/** Needs no database, so that a page that says what is wrong still has its style. */
async function asset(req: IncomingMessage): Promise<Res | undefined> {
  const url = URL.parse(req.url ?? "/", "http://local"), file = url && STATIC.exec(url.pathname);
  if (file && (req.method === "GET" || req.method === "HEAD")) {
    try {
      const body = await readFile(config.publicDir + file[1]), v = versionOf(body), type = extname(file[1]), code = type === ".css" || type === ".js";
      // Style and scripts have to fit the page. Without the right version in the address, browsers ask every time whether theirs is still good.
      const keep = !config.production ? "no-cache" : url.searchParams.get("v") === v ? "public, max-age=31536000, immutable" : code ? "no-cache" : "public, max-age=3600";
      const headers = { "Content-Type": MIME[type], "Cache-Control": keep, ETag: `"${v}"` };
      const known = String(req.headers["if-none-match"] ?? "").replaceAll("W/", "").split(/\s*,\s*/);
      return known.includes(headers.ETag) ? { status: 304, headers, body: "" } : { status: 200, headers, body };
    } catch { /* not found, like every other address that doesn't exist */ }
  }
}
async function dispatch(c: Ctx): Promise<Res> {
  const method = c.req.method === "HEAD" ? "GET" : c.req.method;
  if (c.api && !c.mcp && method === "OPTIONS") return { status: 204, headers: { "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400" }, body: "" };
  const stop = guard(c);
  if (stop) return stop;
  if (method !== "GET" && !sameOrigin(c.req) && !routes.some((r) => r.crossSite && r.re.test(c.path))) throw new HttpError(403, "The request didn't come from this site. Reload the page and try again.");
  let pathExists = false;
  for (const r of routes) {
    const m = r.re.exec(c.path);
    if (!m) continue;
    pathExists = true;
    if (r.method !== method) continue;
    c.route = r.pattern;
    c.params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
    return await r.fn(c);
  }
  const moved = !pathExists && method === "GET" && !c.api ? newPlace(c.path, c.url.searchParams) : "";
  if (moved) return { status: 301, headers: { Location: moved, "Cache-Control": "public, max-age=3600" }, body: "" };
  throw pathExists ? new HttpError(405, "This address can't be called that way.") : notFound();
}

/** What a page of this site shows to the same person, without its frame. */
export async function inside(c: Ctx, address: string): Promise<string> {
  const url = new URL(address, "http://local"), own = (value: unknown) => ({ value, writable: true }), r = routes.find((x) => x.method === "GET" && x.re.test(url.pathname));
  if (!r) return "";
  const m = r.re.exec(url.pathname)!, x: Ctx = Object.create(c, { url: own(url), bare: own(true), flash: own(""), done: own(false), route: own(r.pattern), params: own(Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]))) });
  const out = await r.fn(x);
  return out.status === 200 && typeof out.body === "string" ? out.body : "";
}

/** How long the rest of a refused upload may still come in. */
const REST = 30_000;
/** Answers although the other side is still sending, for example a file that is too large.
    Closing the connection right away would cut it off, and the browser would show an error of its own instead of the answer. So the rest is read and thrown away, for a while. */
function answerEarly(req: IncomingMessage, res: ServerResponse, out: Res, headers: Record<string, string | string[]>) {
  const body = req.method === "HEAD" ? "" : out.body ?? "";
  if (out.status !== 204 && out.status !== 304) headers["Content-Length"] = String(Buffer.byteLength(body));
  res.writeHead(out.status, { ...headers, Connection: "close" });
  res.flushHeaders();
  if (body.length) res.write(body);
  const done = () => { clearTimeout(late); res.end(); }, late = setTimeout(done, REST);
  req.once("end", done).once("close", done).on("error", done).resume();
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  let c: Ctx | undefined;
  let out: Res;
  try {
    const still = await asset(req);
    if (still) out = still;
    else {
      const sent = await early(req), now = c = new Ctx(req, sent);
      out = await inLanguage(now.language, () => dispatch(now));
    }
  } catch (e) {
    if (e instanceof Redirect && c) out = c.redirect(e.to);
    else if (e instanceof Unconfirmed && c && asking.page) { const now = c; out = await inLanguage(now.language, () => asking.page!(now)); }
    else {
      const status = e instanceof HttpError ? e.status : 500;
      const text = e instanceof HttpError ? e.message : "Something went wrong. Try again in a moment.", message = c ? inLanguage(c.language, () => tr(text)) : text;
      if (status === 500 && !(e instanceof HttpError)) logError(`${req.method} ${c?.route || "unknown page"}`, e);
      // Without a request object, either the address makes no sense or the database doesn't answer
      if (!c) out = e instanceof TypeError ? { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" }, body: message } : { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Retry-After": "30" }, body: message };
      else if (c.api || req.headers.accept?.includes("application/json")) out = c.json({ error: message }, status);
      else { const now = c; out = inLanguage(now.language, () => c!.html(errorPage(now, status, message), status)); }
    }
  }
  if (c && !c.api && req.method === "GET" && out.status === 200 && !c.path.startsWith("/admin") && String(out.headers["Content-Type"]).startsWith("text/html")) countView(!!c.user, String(req.headers["user-agent"] ?? ""));
  const page = String(out.headers["Content-Type"]).startsWith("text/html") ? { "Content-Security-Policy": (c?.policy ?? String)(SECURITY["Content-Security-Policy"].replace("'self' https: data: blob:", imageSources())) } : {};
  const headers: Record<string, string | string[]> = { ...SECURITY, ...page, ...(HTTPS ? { "Strict-Transport-Security": "max-age=15552000" } : {}), ...out.headers };
  if (c?.api && !c.mcp) headers["Access-Control-Allow-Origin"] = "*";
  if (c?.api && !c.mcp && out.status === 401) headers["WWW-Authenticate"] = "Bearer";
  const cookies = c?.cookies ?? [];
  if (c?.flash && String(out.headers["Content-Type"]).startsWith("text/html")) c.setCookie("flash", "", 0);
  if (cookies.length) headers["Set-Cookie"] = cookies;
  if (!req.complete && !out.stream) return answerEarly(req, res, out, headers);
  res.writeHead(out.status, headers);
  if (out.stream && req.method !== "HEAD") return out.stream(res);
  res.end(req.method === "HEAD" ? undefined : out.body);
}

export const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(e);
    if (res.headersSent) return res.destroy();
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" }).end("Something went wrong. Try again in a moment.");
  });
});
server.requestTimeout = 180_000; // large files over slow connections
