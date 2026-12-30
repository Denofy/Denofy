/**
 * Sets up a new forum in the browser: checks the server, asks for the database, and hands over to the forum, which asks for the first account.
 * Runs instead of the forum as long as nobody has said where the database is. Must not import db.ts before that.
 */
import { randomBytes } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { chosenFile, config, useChosen, type Chosen } from "./config.ts";
import { connect, kindOf } from "./db-driver.ts";
import { html, raw, spoken, type Raw } from "./html.ts";
import { fromBrowser, inLanguage, language, languages, tr } from "./i18n.ts";
import { icon } from "./icons.ts";
import { migrations } from "./migrations.ts";
import { columnsOf } from "./tables.ts";
import { installSteps } from "./views/install-steps.ts";

/* ---------- Checks ---------- */

const filled = (folder: string) => existsSync(folder) && readdirSync(folder).length > 0;
/** A forum was here, and its setting got lost. Then nobody may set up another one in its place. */
export const usedBefore = () => existsSync(config.oldDb) || filled(config.filesDir) || (!!config.backupDir && filled(config.backupDir));

/** Docker gives a folder a volume without a name if nobody chose one. The next container gets another one, and everything is gone. */
export const forgetful = (mounts: string, folder: string) => mounts.split("\n").some((l) => { const [, , , from, to] = l.split(" "); return to === folder && /\/volumes\/[0-9a-f]{64}\/_data$/.test(from); });
const inContainer = () => existsSync("/.dockerenv") || existsSync("/run/.containerenv");

const cantWrite = () => tr`Denofy can't write to ${config.dataDir}. Give the user it runs as the right to do so, then load this page again.`;

interface Check { ok: boolean; /** The forum can't start like this. */ stops?: boolean; text: string }
function checks(): Check[] {
  const list: Check[] = [{ ok: true, text: `Node.js ${process.versions.node}` }];
  const missing = ["pg", "mysql2"].filter((p) => { try { import.meta.resolve(p); return false; } catch { return true; } });
  list.push(missing.length ? { ok: false, stops: true, text: tr`Packages for the databases are missing. Run this in the folder of Denofy, then start it again: ${"npm ci --omit=peer"}` } : { ok: true, text: tr("Packages for the databases") });
  try {
    mkdirSync(config.dataDir, { recursive: true });
    accessSync(config.dataDir, constants.W_OK);
    list.push({ ok: true, text: tr`Files can be stored in ${config.dataDir}` });
    const s = statfsSync(config.dataDir), gb = (s.bavail * s.bsize) / 1e9, free = gb.toLocaleString(language(), { maximumFractionDigits: gb < 10 ? 1 : 0 });
    list.push(gb < 1 ? { ok: false, text: tr`Only ${free} GB are free. Uploads and backups soon need more` } : { ok: true, text: tr`${free} GB are free for uploads and backups` });
    if (existsSync("/proc/self/mountinfo") && forgetful(readFileSync("/proc/self/mountinfo", "utf8"), config.dataDir)) list.push({ ok: false, text: tr`${config.dataDir} is lost with the next update of the container. Give it a permanent volume first` });
  } catch { list.push({ ok: false, stops: true, text: cantWrite() }); }
  return list;
}

/* ---------- Database ---------- */

interface Form { kind: string; host: string; port: string; name: string; user: string; crypt: string; site: string; proxy: boolean }
/** An address from the single fields. Throws a text for whoever fills them in. */
function addressOf(f: Form, password: string): string {
  const pg = f.kind === "postgres", host = f.host.includes(":") && !f.host.startsWith("[") ? `[${f.host}]` : f.host, enc = encodeURIComponent;
  if (!host || !/^[\w.-]+$|^\[[\da-f:.]+\]$/i.test(host)) throw new Error(tr("Enter the server without http:// and without a port, for example localhost."));
  if (f.port && !(/^\d+$/.test(f.port) && Number(f.port) > 0 && Number(f.port) < 65536)) throw new Error(tr("The port is a number up to 65535, or empty."));
  if (!/^[\w.$-]+$/.test(f.name)) throw new Error(tr("Enter the name of the database. Those with special characters only work as a complete address."));
  if (!f.user) throw new Error(tr("Enter the user of the database."));
  const more = f.crypt === "checked" ? (pg ? "?sslmode=verify-full" : "?ssl=1") : f.crypt === "unchecked" ? (pg ? "?sslmode=no-verify" : "?ssl=no-verify") : pg ? "" : "?allowPublicKeyRetrieval=true";
  return `${pg ? "postgres" : f.kind === "mariadb" ? "mariadb" : "mysql"}://${enc(f.user)}${password && `:${enc(password)}`}@${host}${f.port && `:${f.port}`}/${enc(f.name)}${more}`;
}
/** What the database says, in words that help. */
function explain(e: any): string {
  const code = String(e?.code ?? e?.errors?.[0]?.code ?? ""), said = String(e?.message || code);
  if (/^(ECONNREFUSED|ENOENT|EHOSTUNREACH|ENETUNREACH)$/.test(code)) return tr("No database answers there. Check the server and the port, and whether the database is running.") + (inContainer() ? ` ${tr("Denofy runs in a container, where localhost means the container itself. Use the name of the database's container.")}` : "");
  if (/^(ENOTFOUND|EAI_AGAIN)$/.test(code)) return tr("There is no server with this name. Check the spelling.");
  if (/TIMEDOUT/.test(code) || /timeout/i.test(said)) return tr("The database didn't answer in time. A firewall may be in between, or the port is wrong.");
  if (/^(28P01|28000|ER_ACCESS_DENIED_ERROR)$/.test(code)) return /encryption/.test(said) ? tr("The database only takes encrypted connections. Choose one below.") : tr("The database refuses this user or password.");
  if (/^(3D000|ER_BAD_DB_ERROR|ER_DBACCESS_DENIED_ERROR)$/.test(code)) return tr("There is no database with this name, or this user may not open it.");
  if (/^(42501|ER_TABLEACCESS_DENIED_ERROR|ER_CREATE_TABLE_ACCESS_DENIED_ERROR)$/.test(code)) return tr("This user may not create tables. Give them all rights in this database, in PostgreSQL by making them its owner.");
  if (/CERT|SELF_SIGNED|UNABLE_TO|SSL|HANDSHAKE/i.test(code) || /\b(SSL|TLS|certificate)\b/i.test(said)) return tr`The encrypted connection failed: ${said}`;
  return tr`The database says: ${said}`;
}
/** Tries everything the forum needs. `forum` = there is one in it already. */
async function tryOut(url: string): Promise<{ forum: boolean }> {
  const d = await connect(url), pg = d.dialect.kind === "postgres", one = async (sql: string) => Object.values((await d.query(sql)).rows[0] ?? {})[0];
  try {
    if (pg && Number(await one("SHOW server_version_num")) < 140000) throw new Error(tr`Denofy needs PostgreSQL 14 at least. This is ${await one("SHOW server_version")}.`);
    if (pg && await one("SHOW server_encoding") !== "UTF8") throw new Error(tr("This database can't store all characters. Create it with the encoding UTF8."));
    const tables = await columnsOf(d), version = tables.has("schema_version") ? Number(await one("SELECT version FROM schema_version") ?? 0) : 0;
    if (version > migrations.length) throw new Error(tr("There is a forum of a newer version in this database. Update Denofy first."));
    const taken = !version && ["users", "topics", "posts", "groups", "settings"].find((t) => tables.has(t));
    if (taken) throw new Error(tr`This database belongs to something else: it has a table called ${taken}. Create an empty one for the forum.`);
    await d.query("CREATE TABLE denofy_try (x INTEGER)");
    await d.query("DROP TABLE denofy_try");
    return { forum: version > 0 };
  } finally { await d.close().catch(() => {}); }
}

/* ---------- Pages ---------- */

function page(step: number, title: string, body: Raw, more: Raw | false = false): string {
  const names = [...languages.values()];
  return `<!doctype html>${html`<html ${spoken()} data-theme="auto" data-size="m"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${`${title} – Denofy`}</title><meta name="robots" content="noindex">${more}<link rel="icon" href="/static/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/static/style.css"></head>
<body data-layout="top"><header class="top install-top"><div class="wrap"><span class="brand"><img class="logo" src="/static/icon.svg" alt=""><span class="name">${"Denofy"}</span></span>
  ${step === 1 && html`<nav class="install-languages" aria-label="Language">${names.map((l) => html`<a href="/?lang=${l.code}" lang="${l.code}"${l.code === language() && raw(' aria-current="true"')}>${l.name}</a>`)}</nav>`}</div></header>
<div class="frame"><main id="content" class="wrap narrow tight">${installSteps(step)}${body}</main></div></body></html>`}`;
}
const top = (sign: string, title: Raw, lead: Raw) => html`<div class="key-top"><span class="key-sign" aria-hidden="true">${icon(sign)}</span>${title}${lead}</div>`;
const bad = (error: string) => error && html`<p class="note bad" role="alert">${error}</p>`;

function first(): string {
  const all = checks(), stops = all.some((x) => x.stops);
  return page(1, tr("Set up forum"), html`<section class="panel form key-card">${top("gear", html`<h1>Welcome to Denofy</h1>`, html`<p>Your forum is set up in a few minutes. First, a look at your server.</p>`)}
    <ul class="install-checks">${all.map((x) => html`<li class="${x.ok ? "ok" : x.stops ? "bad" : "care"}">${icon(x.ok ? "check" : "warning")}<span>${!x.ok && html`<b class="sr">${x.stops ? tr("Problem:") : tr("Note:")}</b> `}${x.text}</span></li>`)}</ul>
    ${stops ? html`<a class="btn" href="/?lang=${language()}">Check again</a>` : html`<a class="btn" href="/database?lang=${language()}">Continue</a>`}</section>`);
}

const box = (label: string, name: string, value: string, attrs = "", hint = "") => html`<div class="field"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" value="${value}" ${raw(attrs)}${hint && html` aria-describedby="h-${name}"`}>${hint && html`<small id="h-${name}">${hint}</small>`}</div>`;
const choice = (label: string, name: string, value: string, all: [string, string][]) => html`<div class="field"><label for="f-${name}">${label}</label><select id="f-${name}" name="${name}">${all.map(([k, t]) => html`<option value="${k}"${k === value && raw(" selected")}>${t}</option>`)}</select></div>`;
const PLAIN = 'autocapitalize="none" autocomplete="off" spellcheck="false"';

function second(req: IncomingMessage, f: Form, error = "", whole = false): string {
  return page(2, tr("Database"), html`<form method="post" action="/database?lang=${language()}" class="panel form key-card">${top("database", html`<h1>Where is the database?</h1>`, html`<p>Denofy keeps accounts and posts in PostgreSQL, MySQL or MariaDB. Your host tells you the details.</p>`)}
    ${bad(error)}
    ${choice(tr("Database system"), "kind", f.kind, [["postgres", "PostgreSQL"], ["mysql", "MySQL"], ["mariadb", "MariaDB"]])}
    <div class="install-pair">${box(tr("Server"), "host", f.host, `${PLAIN} maxlength="250"`)}${box(tr("Port"), "port", f.port, `inputmode="numeric" maxlength="5" autocomplete="off" placeholder="${tr("Usual one")}"`)}</div>
    ${box(tr("Name of the database"), "name", f.name, `${PLAIN} maxlength="100"`)}
    ${box(tr("User"), "user", f.user, `${PLAIN} maxlength="100"`)}
    ${box(tr("Password"), "password", "", 'type="password" autocomplete="off" maxlength="500"')}
    ${choice(tr("Connection"), "crypt", f.crypt, [["", tr("Not encrypted: same computer or private network")], ["checked", tr("Encrypted, certificate is checked")], ["unchecked", tr("Encrypted, certificate isn't checked")]])}
    <details${whole && raw(" open")}><summary>I have a complete address</summary>${box(tr("Address of the database"), "url", "", `type="password" autocomplete="off" maxlength="1000" placeholder="postgres://…"`, tr("Some hosts show one that starts with postgres://, mysql:// or mariadb://. It replaces the fields above."))}</details>
    ${!process.env.BASE_URL && html`<h2>Address of the forum</h2>${box(tr("What visitors enter"), "site", f.site, `type="url" required maxlength="200" ${PLAIN}`, tr("Best open this page at this address already, then you know that it works. With https://, logins are only sent encrypted."))}`}
    ${!process.env.TRUST_PROXY && !!req.headers["x-forwarded-for"] && html`<label class="check"><input type="checkbox" name="proxy"${f.proxy && raw(" checked")}> A proxy of my own stands in front of the forum. Without this, all visitors look like one</label>`}
    <button class="btn">Connect and continue</button></form>`);
}
const already = (id: string) => page(2, tr("Database"), html`<form method="post" action="/database?lang=${language()}" class="panel form key-card">${top("database", html`<h1>There is a forum already</h1>`, html`<p>This database has a Denofy forum in it. You can go on with it, and everybody keeps their account. For a new forum, choose an empty database.</p>`)}
    <input type="hidden" name="keep" value="${id}"><button class="btn">Use this forum</button><p><a href="/database?lang=${language()}">Choose another database</a></p></form>`);
const ready = (to: string) => page(3, tr("Your forum is ready"), html`<section class="panel form key-card">${top("check", html`<h1>The database is ready</h1>`, html`<p>Next comes your account.</p>`)}<a class="btn" href="${to}">Continue</a></section>`, html`<meta http-equiv="refresh" content="0;url=${to}">`);
const failed = (error: string) => page(2, tr("Database"), html`<section class="panel form key-card">${top("database", html`<h1>The forum didn't start</h1>`, html`<p>Your entries weren't saved. Look at the message, start Denofy again and load this page once more.</p>`)}${bad(error)}</section>`);

/* ---------- Server ---------- */

const TYPES: Record<string, string> = { ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const HEADERS = { "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cache-Control": "no-store", Connection: "close" };
function send(r: ServerResponse, status: number, body: string | Buffer, headers: Record<string, string> = {}) { r.writeHead(status, { ...HEADERS, "Content-Type": "text/html; charset=utf-8", ...headers }); r.end(body); }

async function formOf(req: IncomingMessage): Promise<URLSearchParams> {
  let body = "";
  for await (const part of req.setEncoding("utf8")) if ((body += part).length > 20_000) throw new Error("too long");
  return new URLSearchParams(body);
}
/** As in http.ts: only forms of this page count. */
function own(req: IncomingMessage): boolean {
  const site = req.headers["sec-fetch-site"], origin = req.headers.origin ?? "";
  return site ? site === "same-origin" : URL.canParse(origin) && new URL(origin).host === req.headers.host;
}
const guess = (req: IncomingMessage) => `${String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim() === "https" ? "https" : "http"}://${req.headers.host ?? `localhost:${config.port}`}`;

/** Waits until somebody has set up the database. The forum is loaded then and only has to listen. */
export async function install(): Promise<void> {
  if (usedBefore()) throw new Error(`There are files of a forum in ${config.dataDir}, but nothing says where its database is. Set DATABASE_URL again, or put back ${chosenFile}. For a new forum, choose an empty DATA_DIR. See docs/INSTALL.md.`);
  let busy = false, waiting: { id: string; x: Chosen } | undefined, done!: () => void;
  const finished = new Promise<void>((ok) => { done = ok; });

  async function start(r: ServerResponse, x: Chosen, lang: string) {
    // Before the forum is loaded, which can't be taken back. Only gets its name once everything works
    const file = `${chosenFile}.new`;
    try { mkdirSync(config.dataDir, { recursive: true }); rmSync(file, { force: true }); writeFileSync(file, JSON.stringify(x, null, 2), { mode: 0o600 }); }
    catch { throw new Error(cantWrite()); }
    useChosen(x);
    try {
      const { server: forum } = await import("./app.ts");
      renameSync(file, chosenFile);
      // The forum takes over the port. Whoever waits is sent there once it listens
      forum.once("listening", () => inLanguage(lang, () => send(r, 200, ready(`${config.siteUrl}/setup`), { "Set-Cookie": `lang=${language()}; Path=/; HttpOnly; SameSite=Lax` })));
      server.close(); server.closeIdleConnections();
      done();
    } catch (e) {
      console.error(e);
      rmSync(file, { force: true });
      // What is loaded can't be loaded again
      r.once("close", () => process.exit(1));
      send(r, 500, failed((e as Error).message));
    }
  }
  async function database(req: IncomingMessage, r: ServerResponse) {
    const blank: Form = { kind: "postgres", host: inContainer() ? "" : "localhost", port: "", name: "denofy", user: "denofy", crypt: "", site: guess(req), proxy: true };
    if (req.method !== "POST") return send(r, 200, second(req, blank));
    if (!own(req)) return send(r, 403, second(req, blank, tr("This form came from another page. Try again.")));
    const p = await formOf(req), get = (k: string) => (p.get(k) ?? "").trim();
    if (busy) return send(r, 409, second(req, blank, tr("Somebody is already setting up this forum.")));
    busy = true;
    try {
      if (p.has("keep")) return waiting && get("keep") === waiting.id ? await start(r, waiting.x, language()).catch((e) => send(r, 422, second(req, blank, e.message))) : send(r, 409, second(req, blank));
      const f: Form = { kind: get("kind"), host: get("host"), port: get("port"), name: get("name"), user: get("user"), crypt: get("crypt"), site: get("site"), proxy: p.has("proxy") }, whole = get("url");
      try {
        const site = process.env.BASE_URL || f.site;
        if (!URL.canParse(site) || !/^https?:$/.test(new URL(site).protocol) || new URL(site).pathname !== "/") throw new Error(tr("The address of the forum has to look like https://forum.example.org."));
        let url = whole;
        if (whole) { try { kindOf(whole); new URL(whole); } catch { throw new Error(tr("The address of the database has to start with postgres://, mysql:// or mariadb://.")); } } else url = addressOf(f, p.get("password") ?? "");
        const x: Chosen = { databaseUrl: url, baseUrl: new URL(site).origin, trustProxy: f.proxy };
        const { forum } = await tryOut(url);
        if (!forum) return await start(r, x, language());
        waiting = { id: randomBytes(16).toString("hex"), x };
        return send(r, 200, already(waiting.id));
      } catch (e) { return send(r, 422, second(req, f, (e as any)?.code || (e as any)?.errors ? explain(e) : (e as Error).message, !!whole)); }
    } finally { busy = false; }
  }

  const server = createServer((req, r) => {
    const u = URL.parse(req.url ?? "/", "http://local"), path = u?.pathname ?? "/", lang = languages.has(u?.searchParams.get("lang") ?? "") ? u!.searchParams.get("lang")! : fromBrowser(req.headers["accept-language"]) || "en";
    inLanguage(lang, async () => {
      // For Docker and others who only send visitors to what answers
      if (path === "/health") return send(r, 200, "ok", { "Content-Type": "text/plain" });
      const file = /^\/static\/([\w-]+\.(?:css|svg|woff2))$/.exec(path)?.[1];
      if (file && existsSync(join(config.publicDir, file))) return send(r, 200, readFileSync(join(config.publicDir, file)), { "Content-Type": TYPES[extname(file)] });
      if (path === "/database") return database(req, r);
      if (path === "/") return send(r, 200, first());
      send(r, 303, "", { Location: "/" });
    }).catch((e) => { console.error(e); if (!r.headersSent) send(r, 500, "error", { "Content-Type": "text/plain" }); });
  });
  const stop = () => process.exit(0);
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  await new Promise<void>((ok, no) => { server.once("error", no); server.listen(config.port, config.host, ok); });
  console.log(`Denofy isn't set up yet. Open it in the browser now, before others can: http://${config.host === "127.0.0.1" ? "localhost" : config.host}:${config.port}`);
  await finished;
  process.off("SIGINT", stop); process.off("SIGTERM", stop);
}
