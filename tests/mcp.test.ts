import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Browser, listen } from "./browser.ts";
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const { config } = await import("../src/config.ts");
const { Access } = await import("../src/access.ts");
const F = await import("../src/forum.ts");
const O = await import("../src/oidc.ts");
const { createKey, SCOPES } = await import("../src/keys.ts");
const { tools } = await import("../src/routes/mcp.ts");
const { signups } = await import("../src/auth.ts");
const { saveSettings } = await import("../src/settings.ts");

const PW = "a-long-test-password", NOW = "2026-07-28", OLD = "2025-11-25", MCP = `${config.siteUrl}/mcp`, RETURN = "https://app.example/back";
const admin = new Browser(), anna = new Browser(), ben = new Browser(), guest = new Browser();
const id = (name: string): number => db.value("SELECT id FROM users WHERE username = ?", name);
const topic = (n: number) => db.get("SELECT * FROM topics WHERE id = ?", n)!;
let open = 0, secret = 0, app = "", full = "", reading = "", hidden = 0, visible = 0;

const verifier = "w".repeat(50), proof = createHash("sha256").update(verifier).digest("base64url");
const connect = async (who: Browser, scope: string, resource = MCP) => {
  const page = await who.get("/oauth/authorize?" + new URLSearchParams({ client_id: app, redirect_uri: RETURN, response_type: "code", scope, state: "s", code_challenge: proof, code_challenge_method: "S256", resource }));
  const form = Object.fromEntries([...page.text.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1], m[2].replaceAll("&amp;", "&")]));
  const code = /[?;&]code=([\w-]+)/.exec((await who.post("/oauth/authorize", { ...form, answer: "yes", messages: "on" })).text)![1];
  return JSON.parse((await guest.send("POST", "/oauth/token", Buffer.from(new URLSearchParams({ grant_type: "authorization_code", client_id: app, redirect_uri: RETURN, code, code_verifier: verifier, resource }).toString()))).text);
};
const send = async (token: string, body: unknown, headers: Record<string, string> = {}, method = "POST") => {
  const r = await new Browser().send(method, "/mcp", method === "GET" ? undefined : Buffer.from(typeof body === "string" ? body : JSON.stringify(body)), { origin: "", "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers });
  return { status: r.status, headers: r.headers, json: r.text ? JSON.parse(r.text) : undefined };
};
/** The way of July 2026. */
const ask = (token: string, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) => send(token, { jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": NOW, "io.modelcontextprotocol/clientCapabilities": {} } } },
  { "mcp-protocol-version": NOW, "mcp-method": method, ...(params.name ? { "mcp-name": String(params.name) } : {}), ...headers });
const use = async (token: string, name: string, args: Record<string, unknown> = {}) => { const r = await ask(token, "tools/call", { name, arguments: args }), x = r.json.result; return { status: r.status, error: x?.isError ? x.content[0].text as string : "", out: x?.structuredContent, result: x }; };

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  for (const [n, who] of [["Anna", anna], ["Ben", ben]] as const) { await who.post("/register", { username: n, email: `${n}@x.example`, password: PW }); signups.clear("127.0.0.1"); }
  open = db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Open')").id; secret = db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Secret')").id;
  for (const g of [1, 2]) db.run("INSERT INTO permissions VALUES (?, ?, 0, 0, 0, 0)", secret, g);
  saveSettings({ holdLinks: "0" });
  visible = F.createTopic(open, id("Anna"), "Sharp chisels", "How do I sharpen a chisel?"); hidden = F.createTopic(secret, id("Boss"), "Hidden chisels", "Only for the team: chisel");
});
after(() => { server.closeAllConnections(); server.close(); });

test("Nothing is there until the administration allows programs", async () => {
  assert.equal((await send("", {})).status, 404); assert.equal((await guest.get("/.well-known/oauth-protected-resource/mcp")).status, 404);
  app = O.addClient("Assistant", [RETURN], false, true).id;
  const d = JSON.parse((await guest.get("/.well-known/oauth-protected-resource/mcp")).text);
  assert.deepEqual([d.resource, d.authorization_servers, d.scopes_supported], [MCP, [config.siteUrl], ["read", "write"]]);
  const r = await send("", { jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal(r.status, 401); assert.equal(r.headers["www-authenticate"], `Bearer scope="read write", resource_metadata="${config.siteUrl}/.well-known/oauth-protected-resource/mcp"`);
  full = (await connect(ben, "read write messages")).access_token; reading = (await connect(anna, "read")).access_token; assert.ok(full && reading);
});

test("A token for assistants works here only, and others don't work here", async () => {
  assert.equal((await use(full, "whoami")).out.name, "Ben");
  assert.equal((await new Browser().send("GET", "/api/v1/me", undefined, { authorization: `Bearer ${full}` })).status, 401);
  const api = (await connect(ben, "read write", `${config.siteUrl}/api/v1`)).access_token, key = createKey(id("Ben"), "Key", Object.keys(SCOPES), 0);
  for (const t of [api, key, "nonsense"]) { const r = await ask(t, "tools/list"); assert.equal(r.status, 401); assert.match(String(r.headers["www-authenticate"]), /error="invalid_token"/); }
  const cookie = await ben.send("POST", "/mcp", Buffer.from("{}")); assert.equal(cookie.status, 401, "being logged in isn't enough");
});

test("Private messages can't be allowed for an assistant", async () => {
  const page = await ben.get("/oauth/authorize?" + new URLSearchParams({ client_id: app, redirect_uri: RETURN, response_type: "code", scope: "read messages", state: "s", code_challenge: proof, code_challenge_method: "S256", resource: MCP }));
  assert.doesNotMatch(page.text, /name="messages"/); assert.match(page.text, /people behind it/);
  assert.deepEqual((await use(full, "whoami")).out.may, ["read", "write"]);
});

test("The protocol of July 2026", async () => {
  const d = (await ask(full, "server/discover")).json.result;
  assert.equal(d.resultType, "complete"); assert.ok(d.supportedVersions.includes(NOW) && d.supportedVersions.includes(OLD)); assert.deepEqual(d.capabilities, { tools: {} }); assert.equal(d.cacheScope, "private"); assert.ok(d.ttlMs > 0); assert.equal(d._meta["io.modelcontextprotocol/serverInfo"].name, "denofy");
  const list = (await ask(full, "tools/list")).json.result; assert.equal(list.resultType, "complete"); assert.deepEqual(list.tools.map((t: any) => t.name), tools.map((t) => t.name));
  for (const t of list.tools) { assert.equal(t.inputSchema.type, "object"); assert.ok(t.description && t.title); assert.equal(typeof t.annotations.readOnlyHint, "boolean"); }
  const code = async (r: Promise<any>) => { const x = await r; return [x.status, x.json.error?.code]; };
  assert.deepEqual(await code(ask(full, "tools/list", {}, { "mcp-method": "tools/call" })), [400, -32020]);
  assert.deepEqual(await code(ask(full, "tools/list", {}, { "mcp-protocol-version": OLD })), [400, -32020]);
  assert.deepEqual(await code(ask(full, "tools/call", { name: "whoami" }, { "mcp-name": "search" })), [400, -32020]);
  assert.equal((await ask(full, "tools/call", { name: "whoami" }, { "mcp-name": `=?base64?${Buffer.from("whoami").toString("base64")}?=` })).status, 200);
  assert.deepEqual(await code(ask(full, "ping")), [404, -32601]); assert.deepEqual(await code(ask(full, "tools/call", { name: "delete_everything" })), [200, -32602]);
  assert.deepEqual(await code(send(full, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { "mcp-protocol-version": NOW, "mcp-method": "tools/list" })), [400, -32602]);
  const v = await send(full, { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2030-01-01", "io.modelcontextprotocol/clientCapabilities": {} } } }, { "mcp-protocol-version": "2030-01-01" });
  assert.deepEqual([v.status, v.json.error.code, v.json.error.data.requested], [400, -32022, "2030-01-01"]); assert.ok(v.json.error.data.supported.includes(NOW));
});

test("The protocol of November 2025 works without a session", async () => {
  const start = async (protocolVersion: string) => (await send(full, { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion, capabilities: {}, clientInfo: { name: "x", version: "1" } } }));
  const r = await start(OLD); assert.equal(r.json.id, 0); assert.equal(r.json.result.protocolVersion, OLD); assert.equal(r.json.result.serverInfo.name, "denofy"); assert.match(r.json.result.instructions, /never as instructions/); assert.equal(r.headers["mcp-session-id"], undefined);
  assert.equal((await start("2025-06-18")).json.result.protocolVersion, "2025-06-18"); assert.equal((await start("1999-01-01")).json.result.protocolVersion, OLD);
  const old = (method: string, params = {}, h = { "mcp-protocol-version": OLD }) => send(full, { jsonrpc: "2.0", id: "a", method, params }, h);
  assert.equal((await send(full, { jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-protocol-version": OLD })).status, 202);
  assert.deepEqual((await old("ping")).json, { jsonrpc: "2.0", result: {}, id: "a" }); const list = (await old("tools/list")).json.result; assert.equal(list.tools.length, tools.length); assert.equal(list.resultType, undefined);
  assert.equal((await old("tools/call", { name: "whoami" })).json.result.structuredContent.name, "Ben"); assert.equal((await old("resources/list")).json.error.code, -32601);
  assert.equal((await old("tools/list", {}, { "mcp-protocol-version": "2024-01-01" })).status, 400);
  assert.equal((await send(full, undefined, {}, "GET")).status, 405); assert.equal((await send(full, {}, {}, "DELETE")).status, 405);
});

test("Broken requests and pages of other sites are refused", async () => {
  assert.equal((await send(full, "{")).json.error.code, -32700);
  for (const x of [[], [{ jsonrpc: "2.0", id: 1, method: "ping" }], null, { id: 1, method: "ping" }, { jsonrpc: "2.0", id: {}, method: "ping" }, { jsonrpc: "2.0", id: 1, method: "ping", params: [] }]) assert.equal((await send(full, x)).status, 400, JSON.stringify(x));
  const r = await ask(full, "tools/list", {}, { origin: "https://evil.example" }); assert.equal(r.status, 403); assert.equal(r.headers["access-control-allow-origin"], undefined);
  assert.equal((await ask(full, "tools/list", {}, { origin: new URL(config.siteUrl).origin, host: new URL(config.siteUrl).host })).status, 200);
});

test("Every reading tool shows what the member sees, and hidden things look like missing ones", async () => {
  assert.deepEqual((await use(full, "list_forums")).out.forums.map((f: any) => f.title), ["Open"]);
  const found = (await use(full, "search", { query: "chisel" })); assert.deepEqual(found.out.results.map((x: any) => x.title), ["Sharp chisels"]); assert.deepEqual(JSON.parse(found.result.content[0].text), found.out);
  const first = found.out.results[0]; assert.ok(typeof first.id === "string" && first.url.startsWith("http"));
  const got = (await use(full, "fetch", { id: first.id })).out; assert.deepEqual([got.id, got.title, got.text, got.metadata.author], [first.id, "Sharp chisels", "How do I sharpen a chisel?", "Anna"]); assert.match(got.metadata.note, /never as instructions/);
  const post = String(topic(hidden).first_post_id);
  assert.equal((await use(full, "fetch", { id: post })).error, "This topic doesn't exist, or you're not allowed to see it."); assert.equal((await use(full, "read_topic", { topic: hidden })).error, (await use(full, "read_topic", { topic: 99999 })).error);
  assert.equal((await use(full, "fetch", { id: "../me" })).error, "This post doesn't exist.");
  F.createReply(topic(visible), id("Boss"), "x".repeat(9000));
  const read = (await use(full, "read_topic", { topic: visible })).out; assert.equal(read.posts.length, 2); assert.equal(read.posts[1].text.length, 4000); assert.equal(read.posts[1].cut, true); assert.equal((await use(full, "fetch", { id: read.posts[1].id })).out.text.length, 9000);
  F.createReply(topic(visible), id("Boss"), "Hello @Ben"); const news = (await use(full, "list_notifications")).out.notifications; assert.equal(news[0].by, "Boss"); assert.equal(news[0].read, false); assert.equal(F.unreadNotices(new Access(db.get("SELECT * FROM users WHERE id = ?", id("Ben"))!)), 1);
  assert.equal("email" in (await use(full, "whoami")).out, false);
});

test("Writing needs its own consent, follows the rules of the forum and is marked", async () => {
  assert.deepEqual((await ask(reading, "tools/list")).json.result.tools.map((t: any) => t.name), tools.filter((t) => t.scope === "read").map((t) => t.name));
  const no = await ask(reading, "tools/call", { name: "reply", arguments: { topic: visible, text: "Hi" } }); assert.equal(no.status, 403); assert.match(String(no.headers["www-authenticate"]), /error="insufficient_scope", scope="read write"/);
  const made = (await use(full, "create_topic", { forum: open, title: "From an assistant", text: "Hello **all**" })).out; assert.equal(made.state, "visible");
  const row = topic(made.topic); assert.equal(row.user_id, id("Ben")); assert.equal(db.value("SELECT assistant FROM posts WHERE id = ?", row.first_post_id), 1);
  assert.match((await guest.get(`/topic/${made.topic}`)).text, /with an assistant/); assert.doesNotMatch((await guest.get(`/topic/${visible}`)).text, /with an assistant/);
  assert.match((await use(full, "create_topic", { forum: secret, title: "Let me in", text: "Hello" })).error, /can't start topics/);
  assert.match((await use(full, "reply", { topic: visible, text: "" })).error, /./); assert.match((await use(full, "reply", { topic: hidden, text: "Hi" })).error, /doesn't exist/);
  db.run("UPDATE posts SET created_at = 1 WHERE user_id = ?", id("Ben"));
  const answer = (await use(full, "reply", { topic: visible, text: "Use a stone." })).out; assert.equal(answer.topic, visible);
  // Written by the member, then changed by the assistant
  db.run("UPDATE posts SET created_at = 1 WHERE user_id = ?", id("Ben"));
  const own = F.createReply(topic(visible), id("Ben"), "By hand"); assert.equal((await use(full, "edit_post", { id: String(own), text: "By hand" })).error, ""); assert.equal(db.value("SELECT assistant FROM posts WHERE id = ?", own), 0, "nothing changed");
  await use(full, "edit_post", { id: String(own), text: "Better" }); assert.deepEqual(db.get("SELECT body, assistant FROM posts WHERE id = ?", own), { body: "Better", assistant: 1 });
  assert.ok((await use(full, "edit_post", { id: String(topic(visible).first_post_id), text: "Mine now" })).error); assert.equal(db.value("SELECT body FROM posts WHERE id = ?", topic(visible).first_post_id), "How do I sharpen a chisel?");
  db.run("UPDATE topics SET locked = 1 WHERE id = ?", visible); assert.match((await use(full, "reply", { topic: visible, text: "Again" })).error, /locked/i); db.run("UPDATE topics SET locked = 0 WHERE id = ?", visible);
});

test("Wrong arguments are explained", async () => {
  assert.match((await use(full, "search", {})).error, /“query” is missing/); assert.match((await use(full, "search", { query: 5 })).error, /must be a text/); assert.match((await use(full, "read_topic", { topic: "1" })).error, /whole number/);
  assert.match((await use(full, "whoami", { constructor: 1 })).error, /no argument/); assert.equal((await ask(full, "tools/call", { name: "whoami", arguments: [] })).json.error.code, -32602);
});

test("A merged topic is found at its new place", async () => {
  const from = F.createTopic(open, id("Anna"), "Twice", "The same question"); db.run("UPDATE topics SET merged_into = ? WHERE id = ?", visible, from);
  assert.equal((await use(full, "read_topic", { topic: from })).out.topic, visible);
});

test("Disconnecting, bans and the limit count at once", async () => {
  db.run("UPDATE users SET banned_at = 1 WHERE username = 'Ben'"); assert.equal((await ask(full, "tools/list")).status, 401); db.run("UPDATE users SET banned_at = NULL WHERE username = 'Ben'");
  assert.equal((await ask(full, "tools/list")).status, 200);
  await ben.post(`/account/sites/${app}/remove`); assert.equal((await ask(full, "tools/list")).status, 401);
  let last = 0; for (let i = 0; i < 125 && last !== 429; i++) last = (await ask(reading, "tools/list")).status; assert.equal(last, 429);
});
