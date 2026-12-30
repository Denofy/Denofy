import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { Browser, listen } from "./browser.ts";

// The forum plays both sides of a login with another account, so its address has to be known beforehand.
// Not one that the system gives away, or another test could get it before the forum listens.
const PORT = 20_000 + process.pid % 10_000;
Object.assign(process.env, { PORT: String(PORT), PRIVATE_NETWORK: "1" });
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const { config } = await import("../src/config.ts");
const { Access } = await import("../src/access.ts");
const F = await import("../src/forum.ts");
const W = await import("../src/webhooks.ts");
const O = await import("../src/oidc.ts");
const P = await import("../src/programs.ts");
const { calls } = await import("../src/routes/api.ts");
const { setPassword, signups } = await import("../src/auth.ts");
const { saveSettings } = await import("../src/settings.ts");
const { exportUser, deleteUser } = await import("../src/privacy.ts");

const PW = "a-long-test-password";
const names = ["Mod", "Anna", "Ben"] as const;
const guest = new Browser(), admin = new Browser(), b = Object.fromEntries(names.map((n) => [n, new Browser()])) as Record<(typeof names)[number], Browser>;
const id = (name: string): number => db.value("SELECT id FROM users WHERE username = ?", name);
const user = (name: string) => db.get("SELECT * FROM users WHERE username = ?", name)!;
let open = 0, secret = 0;

const keyOf = async (who: Browser, scopes: string[], days = "0") => {
  const body = new URLSearchParams([["name", "Test"], ["days", days], ["current", PW], ...scopes.map((s) => ["scope", s])]).toString();
  const r = await who.send("POST", "/account/keys", Buffer.from(body));
  return /dnf_[\w-]+/.exec(r.text)?.[0] ?? "";
};
const call = async (method: string, path: string, key = "", body?: unknown, headers = {}) => {
  const r = await new Browser().send(method, "/api/v1" + path, body === undefined ? undefined : Buffer.from(JSON.stringify(body)), { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers });
  return { status: r.status, headers: r.headers, json: r.text ? JSON.parse(r.text) : undefined };
};

before(async () => {
  await listen(server, PORT);
  await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  for (const n of names) { await b[n].post("/register", { username: n, email: `${n}@x.example`, password: PW }); signups.clear("127.0.0.1"); }
  db.run("UPDATE users SET group_id = 3 WHERE username = 'Mod'");
  open = db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Open')").id; secret = db.run("INSERT INTO nodes (type, title) VALUES ('forum', 'Secret')").id;
  for (const g of [1, 2]) db.run("INSERT INTO permissions VALUES (?, ?, 0, 0, 0, 0)", secret, g);
  saveSettings({ holdLinks: "0" });
});
after(() => { server.closeAllConnections(); server.close(); });

/* ---------- API ---------- */

test("The API shows guests what they can see on the pages, and nothing else", async () => {
  const a = F.createTopic(open, id("Anna"), "Public topic", "Hello **there**"), s = F.createTopic(secret, id("Mod"), "Hidden topic", "Between us");
  assert.deepEqual((await call("GET", "/forums")).json.forums.map((f: any) => f.title), ["Open"]);
  const list = await call("GET", "/topics");
  assert.deepEqual(list.json.topics.map((t: any) => t.title), ["Public topic"]);
  assert.equal(list.headers["access-control-allow-origin"], "*");
  assert.equal((await call("GET", `/topics/${s}`)).status, 404);
  assert.equal((await call("GET", `/topics/${s}/posts`)).status, 404);
  const hidden = db.value("SELECT first_post_id FROM topics WHERE id = ?", s);
  assert.equal((await call("GET", `/posts/${hidden}`)).status, 404);
  assert.equal((await call("GET", "/search?q=between")).json.total, 0);
  const post = (await call("GET", `/topics/${a}/posts`)).json.posts[0];
  assert.equal(post.text, "Hello **there**"); assert.match(post.html, /<strong>there/);
  for (const x of calls.filter((x) => x.scope)) assert.equal((await call(x.method, x.path.replace(":id", String(a)), "", x.body ? {} : undefined)).status, 401, `${x.method} ${x.path}`);
});

test("Keys are made with the password, work as their member and only for what was ticked", async () => {
  assert.equal((await b.Anna.post("/account/keys", { name: "x", current: "wrong password" })).status, 422);
  const read = await keyOf(b.Anna, []), write = await keyOf(b.Anna, ["write"]);
  assert.ok(read && write && !JSON.stringify(db.all("SELECT * FROM api_keys")).includes(write), "only a hash is stored");
  const me = await call("GET", "/me", read);
  assert.equal(me.json.name, "Anna"); assert.deepEqual(me.json.scopes, ["read"]);
  const topic = { forum: open, title: "From a program", text: "Hello" };
  assert.equal((await call("POST", "/topics", read, topic)).status, 403);
  const made = await call("POST", "/topics", write, topic);
  assert.equal(made.status, 201); assert.equal(made.json.author.name, "Anna");
  assert.equal((await call("GET", "/messages", write)).status, 403);
  assert.equal((await call("GET", "/me", "dnf_nonsense")).status, 401);
  // Keys are for the API and cookies for the pages
  assert.equal((await new Browser().send("GET", "/account", undefined, { authorization: `Bearer ${write}` })).status, 303);
  assert.equal((await b.Anna.get("/api/v1/me")).status, 401);
  assert.equal((await b.Anna.post("/api/v1/topics", topic as any)).status, 401);
});

test("Writing through the API follows the same rules", async () => {
  const key = await keyOf(b.Ben, ["write"]), t = F.createTopic(open, id("Anna"), "Rules", "First"), T = () => db.get("SELECT * FROM topics WHERE id = ?", t)!;
  assert.equal((await call("POST", "/topics", key, { forum: secret, title: "Sneaky", text: "x" })).status, 403);
  assert.equal((await call("POST", "/topics", key, { forum: open, title: "x", text: "x" })).status, 422);
  assert.equal((await call("POST", `/topics/${t}/posts`, key, { text: 5 })).status, 422);
  assert.equal((await call("POST", `/topics/${t}/posts`, key, undefined, { "content-type": "application/json" })).status, 422);
  const reply = await call("POST", `/topics/${t}/posts`, key, { text: "A reply" });
  assert.equal(reply.status, 201);
  const first = T().first_post_id;
  assert.equal((await call("PATCH", `/posts/${first}`, key, { text: "Mine now" })).status, 403);
  assert.equal((await call("PATCH", `/posts/${reply.json.id}`, key, { text: "Better" })).json.text, "Better");
  assert.equal((await call("PATCH", `/topics/${t}`, key, { pinned: true })).status, 403);
  assert.equal((await call("DELETE", `/topics/${t}`, key, { reason: "x" })).status, 403);
  assert.equal((await call("PUT", `/posts/${first}/solution`, key)).status, 403);
  assert.deepEqual((await call("PUT", `/posts/${first}/reaction`, key, { type: "thanks" })).json.reactions, { thanks: 1 });
  assert.deepEqual((await call("PUT", `/posts/${first}/reaction`, key, { type: "thanks" })).json.reactions, { thanks: 1 }, "asking twice changes nothing");
  assert.deepEqual((await call("DELETE", `/posts/${first}/reaction`, key)).json.reactions, {});
  assert.equal((await call("PUT", `/posts/${reply.json.id}/reaction`, key, { type: "thanks" })).status, 403);
  db.run("UPDATE topics SET locked = 1 WHERE id = ?", t);
  assert.equal((await call("POST", `/topics/${t}/posts`, key, { text: "Late" })).status, 403);
  db.run("UPDATE topics SET locked = 0 WHERE id = ?", t);
  assert.equal((await call("DELETE", `/posts/${reply.json.id}`, key, {})).status, 204);
  db.run("UPDATE nodes SET questions = 'Which version? *' WHERE id = ?", open);
  assert.equal((await call("POST", "/topics", key, { forum: open, title: "No answers", text: "x" })).status, 422);
  assert.match((await call("POST", "/topics", key, { forum: open, title: "With answers", text: "x", answers: ["1.2"] })).json.title, /With answers/);
  db.run("UPDATE nodes SET questions = ''");
});

test("A key of the team only has team rights with “moderate”, and never reaches the admin area", async () => {
  const plain = await keyOf(b.Mod, ["write"]), mod = await keyOf(b.Mod, ["write", "moderate"]), boss = await keyOf(admin, ["write", "moderate"]);
  const t = F.createTopic(open, id("Anna"), "To moderate", "First");
  assert.equal((await call("PATCH", `/topics/${t}`, plain, { pinned: true })).status, 403);
  const r = await call("PATCH", `/topics/${t}`, mod, { pinned: true, locked: true });
  assert.ok(r.json.pinned && r.json.locked);
  await call("PATCH", `/topics/${t}`, mod, { locked: false }); db.run("UPDATE topics SET lock_at = 1, lock_by = 1 WHERE id = ?", t);
  await call("PATCH", `/topics/${t}`, mod, { locked: true }); assert.deepEqual(db.get("SELECT locked, lock_at, lock_by FROM topics WHERE id = ?", t), { locked: 1, lock_at: null, lock_by: null }, "the plan is gone, as on the page");
  assert.equal((await call("DELETE", `/topics/${t}`, mod, {})).status, 422, "a reason is needed");
  assert.equal((await call("DELETE", `/topics/${t}`, mod, { reason: "Off topic" })).status, 204);
  assert.equal((await call("GET", `/topics/${t}`, plain)).status, 404);
  assert.equal(new Access(user("Boss"), new Set(["moderate"])).isAdmin, false);
  assert.equal((await call("GET", "/forums", boss)).json.forums.length, 2);
});

test("Keys end when they expire, are deleted, the password changes or the member is banned", async () => {
  const a = await keyOf(b.Ben, [], "30");
  db.run("UPDATE api_keys SET expires_at = 1 WHERE name = 'Test' AND expires_at IS NOT NULL");
  assert.equal((await call("GET", "/me", a)).status, 401);
  const c = await keyOf(b.Ben, []), row = db.value("SELECT MAX(id) FROM api_keys");
  assert.equal((await b.Anna.post(`/account/keys/${row}/delete`)).status, 404);
  assert.equal((await call("GET", "/me", c)).status, 200);
  db.run("UPDATE users SET banned_at = 1 WHERE username = 'Ben'");
  assert.equal((await call("GET", "/me", c)).status, 401);
  db.run("UPDATE users SET banned_at = NULL WHERE username = 'Ben'");
  await b.Ben.post("/account/password", { current: PW, password: PW + "2" });
  assert.equal((await call("GET", "/me", c)).status, 401);
  await b.Ben.post("/account/password", { current: PW + "2", password: PW });
});

test("The documentation lists every call", async () => {
  const page = await guest.get("/developers"), spec = JSON.parse((await guest.get("/developers/openapi.json")).text);
  assert.equal(page.status, 200);
  for (const x of calls) assert.ok(spec.paths[x.path.replace(/:(\w+)/g, "{$1}") || "/"][x.method.toLowerCase()].summary, x.path);
  assert.equal((await call("OPTIONS", "/topics")).status, 204);
});

test("Private messages need their own permission and membership", async () => {
  const c = F.startConversation(id("Anna"), [id("Mod")], "Private", "Psst"), key = await keyOf(b.Anna, ["messages"]), other = await keyOf(b.Ben, ["messages"]);
  assert.equal((await call("GET", `/messages/${c}`, key)).json.messages.length, 1);
  assert.equal((await call("GET", `/messages/${c}`, other)).status, 404);
  assert.equal((await call("POST", `/messages/${c}`, other, { text: "Hi" })).status, 404);
  assert.equal((await call("POST", `/messages/${c}`, key, { text: "And another" })).status, 201);
});

/* ---------- Webhooks ---------- */

test("Webhooks are signed, keep private forums private and try again", async () => {
  const got: { req: IncomingMessage; body: string }[] = []; let status = 200;
  const other = createServer((req, res) => { let body = ""; req.on("data", (d) => (body += d)).on("end", () => { got.push({ req, body }); res.writeHead(status).end(); }); });
  await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}/hook`;
  const form = (more: string[][]) => Buffer.from(new URLSearchParams([["name", "Hook"], ["url", url], ["event", "topic.created"], ["event", "post.created"], ...more]).toString());
  assert.equal((await b.Mod.send("POST", "/admin/webhooks", form([]))).status, 403);
  assert.equal((await admin.send("POST", "/admin/webhooks", form([["format", "json"]]))).status, 303);
  await admin.send("POST", "/admin/webhooks", form([["format", "discord"], ["name", "Chat"]]));
  const settle = async (now?: number) => { await new Promise((ok) => setTimeout(ok, 20)); await W.deliver(now); };
  F.createTopic(secret, id("Mod"), "Not for others", "secret"); F.createTopic(open, id("Anna"), "Waiting", "x", { pending: true });
  await settle(); assert.equal(got.length, 0);
  const t = F.createTopic(open, id("Anna"), "News @everyone", "Text");
  await settle(); assert.equal(got.length, 2);
  const json = got.find((g) => g.req.headers["denofy-event"])!, w = db.get("SELECT * FROM webhooks WHERE format = 'json'")!;
  const [, time, sig] = /^t=(\d+),v1=(\w+)$/.exec(String(json.req.headers["denofy-signature"]))!;
  assert.equal(sig, createHmac("sha256", w.secret).update(`${time}.${json.body}`).digest("hex"));
  assert.equal(JSON.parse(json.body).topic.id, t);
  const chat = JSON.parse(got.find((g) => g !== json)!.body);
  assert.ok(!chat.content.includes("@everyone")); assert.deepEqual(chat.allowed_mentions.parse, []);
  db.run("DELETE FROM webhooks WHERE format = 'discord'");
  status = 500; F.createReply(db.get("SELECT * FROM topics WHERE id = ?", t)!, id("Ben"), "Reply");
  await settle();
  let d = db.get("SELECT * FROM deliveries ORDER BY id DESC LIMIT 1")!;
  assert.equal(d.status, 500); assert.ok(d.next_at > Date.now());
  status = 200; await settle(d.next_at);
  d = db.get("SELECT * FROM deliveries WHERE id = ?", d.id)!;
  assert.deepEqual([d.status, d.error, d.next_at], [200, "", null]);
  assert.match((await admin.get(`/admin/webhooks/${w.id}`)).text, /arrived/);
  db.run("DELETE FROM webhooks"); other.close();
});
test("Webhooks hear nothing about changes to topics that nobody can read", async () => {
  const { attachedOf } = await import("../src/attached.ts");
  db.run("INSERT INTO webhooks (name, url, secret, events, reach, created_at) VALUES ('All', 'https://hook.example/', 's', 'post.edited', 'all', 1)");
  const row = (t: number) => db.get("SELECT * FROM topics WHERE id = ?", t)!, first = (t: number) => db.get("SELECT * FROM posts WHERE id = ?", row(t).first_post_id)!;
  const sent = async () => { await new Promise((ok) => setTimeout(ok, 20)); const n: number = db.value("SELECT COUNT(*) FROM deliveries WHERE event = 'post.edited'"); db.run("DELETE FROM deliveries"); return n; };
  const waiting = F.createTopic(open, id("Anna"), "Still waiting", "x", { pending: true }), removed = F.createTopic(open, id("Anna"), "Removed soon", "x"), shown = F.createTopic(open, id("Anna"), "For everybody", "x");
  F.setTopicDeleted(row(removed), true, id("Mod")); await sent();
  for (const t of [waiting, removed]) { F.editPost(first(t), row(t), id("Mod"), "Not for others"); assert.equal(await sent(), 0, row(t).title); }
  F.editPost(first(shown), row(shown), id("Mod"), "For all"); assert.equal(await sent(), 1);
  const stars = { ...attachedOf(first(shown).id), stars: 4 };
  for (const [t, n] of [[waiting, 0], [shown, 1]]) { F.editAttached(first(t), row(t), id("Mod"), stars as any); assert.equal(await sent(), n, `pictures and stars of ${row(t).title}`); }
  db.run("DELETE FROM webhooks");
});
test("Webhooks hear what was taken down, but not once more what it said", async () => {
  db.run("INSERT INTO webhooks (name, url, secret, events, reach, format, created_at) VALUES ('All', 'https://hook.example/', 's', 'topic.removed topic.restored post.removed post.restored', 'public', 'json', 1)");
  const row = (t: number) => db.get("SELECT * FROM topics WHERE id = ?", t)!, sent = async () => { await new Promise((ok) => setTimeout(ok, 20)); const l = db.all("SELECT event, body FROM deliveries ORDER BY id"); db.run("DELETE FROM deliveries"); return l; };
  const t = F.createTopic(open, id("Anna"), "Soon gone", "Something embarrassing"), hidden = F.createTopic(secret, id("Mod"), "Not for others", "x");
  F.setTopicDeleted(row(t), true, id("Mod")); F.setTopicDeleted(row(hidden), true, id("Mod"));
  const [gone, ...more] = await sent(); assert.equal(more.length, 0); assert.equal(gone.event, "topic.removed"); assert.equal(JSON.parse(gone.body).topic.id, t); assert.doesNotMatch(gone.body, /Soon gone|embarrassing/);
  F.setTopicDeleted(row(t), false); const [back] = await sent(); assert.equal(back.event, "topic.restored"); assert.match(back.body, /embarrassing/);
  db.run("DELETE FROM webhooks");
});
test("A receiver that doesn't answer holds up nobody else", async () => {
  const got: string[] = [], other = createServer((req, res) => { got.push(req.url!); if (req.url === "/fast") res.end(); });
  await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
  for (const x of ["slow", "fast"]) W.test(db.get("SELECT * FROM webhooks WHERE id = ?", db.run("INSERT INTO webhooks (name, url, secret, events, reach, format, created_at) VALUES (?1, ?2, 's', '', 'all', 'json', 1)", x, `http://127.0.0.1:${(other.address() as AddressInfo).port}/${x}`).id)!);
  const first = W.deliver(); while (got.length < 2) await new Promise((ok) => setTimeout(ok, 5));
  W.test(db.get("SELECT * FROM webhooks WHERE name = 'slow'")!); W.test(db.get("SELECT * FROM webhooks WHERE name = 'fast'")!);
  await W.deliver(Date.now() + 1);
  assert.deepEqual(got.toSorted(), ["/fast", "/fast", "/slow"]);
  other.closeAllConnections(); other.close(); await first; db.run("DELETE FROM webhooks");
});
test("Without permission of the operator, nothing on the own network can be reached", async () => {
  config.privateNetwork = false;
  const { send } = await import("../src/fetch.ts");
  await assert.rejects(send(`http://127.0.0.1:${PORT}/health`), /not allowed/); await assert.rejects(send(`http://localhost:${PORT}/health`), /not allowed/);
  await assert.rejects(send("file:///etc/passwd"));
  config.privateNetwork = true;
});

/* ---------- Passkeys ---------- */

const sha = (x: string | Buffer) => createHash("sha256").update(x).digest(), b64 = (x: string | Buffer) => Buffer.from(x).toString("base64url");
const head = (kind: number, n: number) => n < 24 ? Buffer.from([kind << 5 | n]) : n < 256 ? Buffer.from([kind << 5 | 24, n]) : Buffer.from([kind << 5 | 25, n >> 8, n & 255]);
const enc = (v: any): Buffer => typeof v === "number" ? (v < 0 ? head(1, -1 - v) : head(0, v)) : typeof v === "string" ? Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]) : Buffer.isBuffer(v) ? Buffer.concat([head(2, v.length), v])
  : Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]: any) => [enc(k), enc(x)])]);
/** A phone made of software. */
class Phone {
  keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" }); id = randomBytes(32); count = 0;
  origin = `http://localhost:${PORT}`; flags = 5;
  client(type: string, challenge: string) { return b64(JSON.stringify({ type, challenge, origin: this.origin })); }
  data(extra = Buffer.alloc(0), flags = this.flags) { const n = Buffer.alloc(4); n.writeUInt32BE(this.count); return Buffer.concat([sha("localhost"), Buffer.from([flags]), n, extra]); }
  create(challenge: string) {
    const j = this.keys.publicKey.export({ format: "jwk" }), cose = enc(new Map<number, any>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(j.x!, "base64url")], [-3, Buffer.from(j.y!, "base64url")]]));
    const auth = this.data(Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, cose]), this.flags | 64);
    return { client: this.client("webauthn.create", challenge), attestation: b64(enc(new Map<string, any>([["fmt", "none"], ["attStmt", new Map()], ["authData", auth]]))) };
  }
  use(challenge: string) {
    this.count++;
    const client = this.client("webauthn.get", challenge), auth = this.data();
    return { id: b64(this.id), client, auth: b64(auth), signature: b64(sign("sha256", Buffer.concat([auth, sha(Buffer.from(client, "base64url"))]), this.keys.privateKey)) };
  }
}
const J = { accept: "application/json" };
test("Passkeys: created with the password, used once per challenge, bound to this address", async () => {
  const p = new Phone(), start = async (who: Browser, form: Record<string, string>) => { const r = await who.post("/account/passkeys/start", form, J); return { status: r.status, c: JSON.parse(r.text).challenge as string }; };
  assert.equal((await start(b.Anna, { name: "Phone", current: "wrong password" })).status, 422);
  const own = await start(b.Anna, { name: "Phone", current: PW });
  assert.equal((await b.Ben.post("/account/passkeys", { name: "Phone", ...p.create(own.c) }, J)).status, 422, "somebody else's challenge");
  const again = await start(b.Anna, { name: "Phone", current: PW });
  assert.equal((await b.Anna.post("/account/passkeys", { name: "Phone", ...p.create(again.c) }, J)).status, 200);
  const challenge = async () => JSON.parse((await guest.post("/login/passkey/start", {}, J)).text).challenge as string;
  const login = (who: Browser, x: Record<string, string>) => who.post("/login/passkey", { next: "/new", ...x }, J);
  const c = await challenge(), v = new Browser(), good = p.use(c);
  assert.deepEqual(JSON.parse((await login(v, good)).text), { to: "/new" });
  assert.match((await v.get("/account")).text, /Anna@x|anna@x/i);
  const w = new Browser();
  assert.equal((await login(w, good)).status, 422, "the same answer again");
  assert.equal((await login(w, { ...p.use(await challenge()), signature: good.signature })).status, 422, "another signature");
  p.origin = "https://evil.example"; assert.equal((await login(w, p.use(await challenge()))).status, 422, "another site");
  p.origin = `http://localhost:${PORT}`; p.flags = 1; assert.equal((await login(w, p.use(await challenge()))).status, 422, "nobody checked who it was");
  p.flags = 5; p.count = 0; assert.equal((await login(w, p.use(await challenge()))).status, 422, "a copied key");
  p.count = 50; db.run("UPDATE users SET banned_at = 1 WHERE username = 'Anna'"); assert.equal((await login(w, p.use(await challenge()))).status, 403);
  db.run("UPDATE users SET banned_at = NULL WHERE username = 'Anna'");
  assert.equal(w.jar.has("sid"), false);
  const key = db.value("SELECT id FROM passkeys");
  assert.equal((await b.Ben.post(`/account/passkeys/${key}/delete`)).status, 404);
  assert.equal((await b.Anna.post(`/account/passkeys/${key}/delete`)).status, 303);
  assert.equal((await login(w, p.use(await challenge()))).status, 422);
});

/* ---------- OpenID Connect: this forum is both sides ---------- */

const target = (text: string) => { const m = /url=([^"]+)"/.exec(text)!; const u = new URL(m[1].replaceAll("&amp;", "&")); return u.pathname + u.search; };
const consent = async (who: Browser, path: string, answer = "yes") => {
  const r = await who.get(path);
  if (r.text.includes("http-equiv")) return target(r.text);
  const form = Object.fromEntries([...r.text.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1], m[2].replaceAll("&amp;", "&")]));
  return target((await who.post("/oauth/authorize", { ...form, answer })).text);
};
let service = 0, client = { id: "", secret: "" };
test("Logging in with another account: sign-up, coming back, and no way around", async () => {
  client = O.addClient("Forum itself", [`${config.siteUrl}/login/with/1/done`], true);
  assert.equal((await b.Mod.post("/admin/logins/services", {})).status, 403);
  assert.equal((await admin.post("/admin/logins/services", { name: "Itself", issuer: config.siteUrl, client_id: client.id, client_secret: client.secret, signup: "1" })).status, 303);
  service = db.value("SELECT id FROM login_services"); assert.equal(service, 1);
  const begin = async (who: Browser) => { const u = new URL((await who.get(`/login/with/${service}?next=/new`)).location); return u.pathname + u.search; };
  db.run("UPDATE users SET email_verified_at = 1 WHERE username = 'Ben'");
  const taken = new Browser(), t = await taken.get(await consent(b.Ben, await begin(taken)));
  assert.match(t.text, /You already have an account/); assert.equal(taken.jar.has("sid"), false, "the same address alone opens no account");
  db.run("UPDATE users SET email_verified_at = NULL WHERE username = 'Ben'");
  const v = new Browser(), back = await consent(b.Ben, await begin(v));
  assert.match((await new Browser().get(back)).text, /another browser/, "someone else's answer");
  const form = await v.get(back);
  assert.match(form.text, /Almost done/);
  assert.match((await v.get(back)).text, /Login failed|took too long/, "an answer works once");
  assert.equal((await v.post("/login/with/finish", { username: "Ben", email: "new@x.example" })).status, 422, "the name is taken");
  assert.equal((await v.post("/login/with/finish", { username: "Newbie", email: "new@x.example" })).location, "/new");
  const u = user("Newbie"); assert.equal(u.no_password, 1); assert.equal(u.email_verified_at, null);
  const w = new Browser(), r = await w.get(await consent(b.Ben, await begin(w)));
  assert.equal(r.location, "/new"); assert.match((await w.get("/account")).text, /Choose a password/);
  // Without a password, sensitive things need a fresh login, and the only way in can't be cut off
  assert.match((await w.post(`/account/services/${service}/disconnect`)).location, /security/); assert.equal(O.identitiesOf(u.id).length, 1);
  db.run("UPDATE sessions SET created_at = 1 WHERE user_id = ?", u.id);
  assert.equal((await w.post("/account/password", { password: PW })).status, 422);
  db.run("UPDATE sessions SET created_at = ? WHERE user_id = ?", Date.now(), u.id);
  assert.equal((await w.post("/account/password", { password: PW })).status, 303); assert.equal(user("Newbie").no_password, 0);
  await w.post(`/account/services/${service}/disconnect`); assert.equal(O.identitiesOf(u.id).length, 0);
  saveSettings({ registration: "0" });
  const x = new Browser(); assert.equal((await x.get(await consent(b.Ben, await begin(x)))).status, 403);
  saveSettings({ registration: "1" });
  const no = new Browser(); assert.match((await no.get(await consent(b.Mod, await begin(no), "no"))).text, /Not logged in/);
});
test("Connecting an account needs the password, and two-factor login still counts", async () => {
  assert.equal((await b.Anna.post(`/account/services/${service}/connect`, { current: "wrong password" })).status, 303);
  const page = await b.Anna.post(`/account/services/${service}/connect`, { current: PW });
  assert.equal((await b.Anna.get(await consent(b.Mod, target(page.text)))).location, "/account/security");
  assert.equal(O.identitiesOf(id("Anna")).length, 1);
  db.run("UPDATE users SET totp_at = 1, totp_secret = 'AAAA' WHERE username = 'Anna'");
  const v = new Browser(), u = new URL((await v.get(`/login/with/${service}`)).location);
  assert.match((await v.get(await consent(b.Mod, u.pathname + u.search))).location, /^\/login\/code/); assert.equal(v.jar.has("sid"), false);
  db.run("UPDATE users SET totp_at = NULL WHERE username = 'Anna'");
});
test("Groups follow the login service, but never into the team", async () => {
  const C = await import("../src/community.ts"), group = (name: string, more = "") => db.run(`INSERT INTO groups (name${more && ", " + more}) VALUES (?${more && ", 1"})`, name).id;
  const theirs = group("Theirs"), ours = group("Ours"), byHand = group("By hand"), team = group("Second team", "is_staff");
  const at = `/admin/logins/services/${service}/groups`, set = (groups: string, claim = "") => admin.post(at, { groups, claim });
  assert.equal((await b.Mod.post(at, { groups: "" })).status, 403);
  assert.match((await set("Theirs = Nobody knows")).text, /no group for this line/);
  for (const g of ["Second team", "Administrators", "Members"]) assert.equal((await set(`Theirs = ${g}`)).status, 422, g);
  assert.equal(O.mapped(service).length, 0);
  await set("Theirs = Ours\nTheirs = By hand"); db.run("INSERT INTO service_groups (service_id, theirs, group_id) VALUES (?, 'Theirs', ?)", service, team);
  C.joinGroup(id("Anna"), byHand);
  const login = async () => { const v = new Browser(), u = new URL((await v.get(`/login/with/${service}`)).location); assert.match(u.searchParams.get("scope")!, / groups$/); await v.get(await consent(b.Mod, u.pathname + u.search)); assert.ok(v.jar.has("sid")); };
  const mine = () => C.groupsOf(id("Anna")).map((g) => g.name).sort();
  await login(); assert.deepEqual(mine(), ["By hand"], "not a member there yet");
  C.joinGroup(id("Mod"), theirs); await login(); assert.deepEqual(mine(), ["By hand", "Ours"]);
  assert.match((await admin.get("/admin/logins")).text, /Theirs = Ours/);
  C.leaveGroup(id("Mod"), theirs); await login(); assert.deepEqual(mine(), ["By hand"], "added by hand stays");
  C.joinGroup(id("Mod"), theirs); await login(); await set("Theirs = By hand"); assert.deepEqual(mine(), ["By hand"], "a line that is gone takes it back");
  await set("Theirs = Ours"); await login(); O.forgetGroups(service, id("Anna")); assert.deepEqual(mine(), ["By hand"]);
  assert.deepEqual(O.groupsIn({ realm_access: { roles: ["a", 5, "b"] } }, "realm_access.roles"), ["a", "b"]); assert.deepEqual(O.groupsIn({ "https://x.example/groups": "a" }, "https://x.example/groups"), ["a"]);
  assert.equal(O.groupsIn({ sub: "1" }, ""), undefined); assert.equal(O.groupsIn({}, "constructor.name"), undefined);
  await set(""); db.run(`DELETE FROM groups WHERE id IN (${[theirs, ours, byHand, team].join(",")})`);
});
test("This forum as a login for other sites", async () => {
  const redirect = `${config.siteUrl}/login/with/1/done`, verifier = "v".repeat(50), challenge = createHash("sha256").update(verifier).digest("base64url");
  const ask = (x: Record<string, string>) => "/oauth/authorize?" + new URLSearchParams({ client_id: client.id, redirect_uri: redirect, response_type: "code", scope: "openid profile", state: "s", nonce: "n", ...x });
  assert.equal((await b.Mod.get(ask({ redirect_uri: "https://evil.example/" }))).status, 400);
  assert.match((await guest.get(ask({}))).location, /^\/login\?next=/);
  assert.match(target((await b.Mod.get(ask({ response_type: "token" }))).text), /error=unsupported/);
  const codeFor = async (x = {}) => new URL("http://x" + await consent(b.Mod, ask({ code_challenge: challenge, code_challenge_method: "S256", ...x }))).searchParams.get("code")!;
  const token = (x: Record<string, string>) => new Browser().send("POST", "/oauth/token", Buffer.from(new URLSearchParams({ grant_type: "authorization_code", redirect_uri: redirect, client_id: client.id, client_secret: client.secret, code_verifier: verifier, ...x }).toString()));
  let code = await codeFor(); assert.equal((await token({ code, client_secret: "no" })).status, 401);
  assert.equal((await token({ code, code_verifier: "x" })).status, 400); assert.equal((await token({ code })).status, 400, "a code works once, even after a mistake");
  code = await codeFor(); const r = JSON.parse((await token({ code })).text), claims = O.readToken(r.id_token, O.publicKeys().keys);
  assert.deepEqual([claims.iss, claims.aud, claims.nonce, claims.sub, claims.name, claims.email], [config.siteUrl, client.id, "n", String(id("Mod")), "Mod", undefined]);
  const [h, , s] = r.id_token.split("."); assert.throws(() => O.readToken(`${h}.${b64(JSON.stringify({ ...claims, sub: "1" }))}.${s}`, O.publicKeys().keys));
  assert.throws(() => O.readToken(`${b64('{"alg":"none"}')}.${r.id_token.split(".")[1]}.`, O.publicKeys().keys));
  const info = () => new Browser().send("GET", "/oauth/userinfo", undefined, { authorization: `Bearer ${r.access_token}` });
  assert.equal(JSON.parse((await info()).text).name, "Mod");
  assert.equal((await call("GET", "/me", r.access_token)).status, 401, "it is no API key");
  await b.Mod.post(`/account/sites/${client.id}/remove`); assert.equal((await info()).status, 401);
  assert.equal(target((await b.Mod.get(ask({ prompt: "none" }))).text).includes("consent_required"), true);
  const app = O.addClient("App", [redirect], false);
  assert.match(target((await b.Mod.get(ask({ client_id: app.id }))).text), /invalid_request/, "without a secret, PKCE is a must");
  assert.equal(O.goodRedirect("http://example.org/x"), false); assert.equal(O.goodRedirect("javascript:alert(1)"), false);
});
/* ---------- Apps that act for members ---------- */

const RETURN = "https://app.example/back", API = `${config.siteUrl}/api/v1`, verifier = "w".repeat(50), proof = createHash("sha256").update(verifier).digest("base64url");
const askFor = (app: string, x: Record<string, string> = {}) => "/oauth/authorize?" + new URLSearchParams({ client_id: app, redirect_uri: RETURN, response_type: "code", scope: "read write", state: "s", code_challenge: proof, code_challenge_method: "S256", ...x });
/** Agrees on the page like a member would. `tick` is the box for private messages. */
const agree = async (who: Browser, path: string, tick = false) => {
  const r = await who.get(path);
  if (r.text.includes("http-equiv")) return new URL("http://x" + target(r.text)).searchParams;
  const form = Object.fromEntries([...r.text.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1], m[2].replaceAll("&amp;", "&")]));
  return new URL("http://x" + target((await who.post("/oauth/authorize", { ...form, answer: "yes", ...(tick ? { messages: "on" } : {}) })).text)).searchParams;
};
const tokens = async (x: Record<string, string>) => { const r = await new Browser().send("POST", "/oauth/token", Buffer.from(new URLSearchParams(x).toString())); return { status: r.status, json: JSON.parse(r.text) }; };
const swap = (app: string, code: string, x = {}) => tokens({ grant_type: "authorization_code", client_id: app, redirect_uri: RETURN, code, code_verifier: verifier, ...x });
const renew = (app: string, token: string, x = {}) => tokens({ grant_type: "refresh_token", client_id: app, refresh_token: token, ...x });
const connected = async (who: Browser, app: string, x = {}, tick = false) => (await swap(app, (await agree(who, askFor(app, x), tick)).get("code")!)).json;

test("An app acts for a member who agreed, and never beyond that", async () => {
  const app = O.addClient("Pocket", [RETURN], false, true).id, page = (await b.Ben.get(askFor(app))).text;
  assert.match(page, /Connect Pocket\?/); assert.match(page, /app\.example/); assert.match(page, /Write topics and posts/); assert.doesNotMatch(page, /private messages/);
  const t = await connected(b.Ben, app);
  assert.deepEqual([t.scope, t.token_type, t.expires_in, t.id_token], ["read write", "Bearer", 3600, undefined]);
  const me = await call("GET", "/me", t.access_token); assert.equal(me.status, 200); assert.equal(me.json.name, "Ben");
  assert.equal((await call("GET", "/messages", t.access_token)).status, 403);
  assert.equal((await new Browser().send("GET", "/oauth/userinfo", undefined, { authorization: `Bearer ${t.access_token}` })).status, 401, "it didn't ask who this is");
  assert.equal((await call("GET", "/me", t.refresh_token)).status, 401);
  // Moderating isn't on offer, not even for those who may
  const mod = await connected(b.Mod, app, { scope: "read moderate" }); assert.equal(mod.scope, "read");
  // Without a secret, everybody could call themselves Pocket: the member is asked each time
  assert.match((await b.Ben.get(askFor(app))).text, /Connect Pocket\?/);
  assert.match(target((await b.Ben.get(askFor(app, { prompt: "none" }))).text), /consent_required/);
  db.run("UPDATE users SET banned_at = 1 WHERE username = 'Ben'");
  assert.equal((await call("GET", "/me", t.access_token)).status, 401); assert.equal((await renew(app, t.refresh_token)).json.error, "invalid_grant");
  db.run("UPDATE users SET banned_at = NULL WHERE username = 'Ben'");
  assert.equal((await renew(app, t.refresh_token)).status, 200, "a ban that is over doesn't end the connection");
});

test("A site that is only for logins can't ask for more", async () => {
  const site = O.addClient("Wiki", [RETURN], false).id;
  assert.equal((await agree(b.Ben, askFor(site))).get("error"), "invalid_scope");
  const t = await connected(b.Ben, site, { scope: "openid read write offline_access" });
  assert.deepEqual([t.scope, t.refresh_token], ["openid", undefined]); assert.equal((await call("GET", "/me", t.access_token)).status, 401);
});

test("Private messages have a box of their own, and leaving it empty takes them back", async () => {
  const app = O.addClient("Mailer", [RETURN], false, true).id, all = { scope: "read messages" }, page = (await b.Ben.get(askFor(app, all))).text;
  assert.match(page, /name="messages">/);
  assert.equal((await connected(b.Ben, app, all)).scope, "read");
  const t = await connected(b.Ben, app, all, true); assert.equal(t.scope, "read messages");
  assert.equal((await call("GET", "/messages", t.access_token)).status, 200);
  assert.match((await b.Ben.get(askFor(app, all))).text, /name="messages" checked/);
  await connected(b.Ben, app, all);
  assert.equal((await call("GET", "/messages", t.access_token)).status, 403, "also for a token from before"); assert.equal((await call("GET", "/me", t.access_token)).status, 200);
  const next = (await renew(app, t.refresh_token)).json; assert.equal((await call("GET", "/messages", next.access_token)).status, 403);
});

test("A token says what it is for", async () => {
  const app = O.addClient("Aimed", [RETURN], false, true).id;
  assert.equal((await agree(b.Ben, askFor(app, { resource: "https://other.example/api" }))).get("error"), "invalid_target");
  const code = async () => (await agree(b.Ben, askFor(app, { resource: API }))).get("code")!;
  assert.equal((await swap(app, await code(), { resource: "https://other.example/api" })).json.error, "invalid_target");
  const t = (await swap(app, await code(), { resource: API })).json;
  assert.equal((await call("GET", "/me", t.access_token)).status, 200);
  assert.equal((await renew(app, t.refresh_token, { resource: "https://other.example/api" })).json.error, "invalid_target");
  db.run("UPDATE client_tokens SET resource = ? WHERE client_id = ?", `${config.siteUrl}/mcp`, app);
  assert.equal((await call("GET", "/me", t.access_token)).status, 401, "made out to something else");
});

test("Renewing works once, and a copy ends that connection but no other", async () => {
  const app = O.addClient("Renewer", [RETURN], false, true).id, other = O.addClient("Other", [RETURN], false, true).id;
  const one = await connected(b.Ben, app), two = await connected(b.Ben, app);
  assert.equal((await renew(other, one.refresh_token)).json.error, "invalid_grant", "it belongs to another app");
  assert.equal((await renew(app, one.refresh_token, { scope: "read write messages" })).json.error, "invalid_scope");
  const less = (await renew(app, one.refresh_token, { scope: "read" })).json; assert.equal(less.scope, "read");
  assert.equal((await call("POST", "/notifications/read", less.access_token, {})).status, 403);
  const full = (await renew(app, less.refresh_token)).json; assert.equal(full.scope, "read write", "less was only meant for that token");
  assert.equal((await call("GET", "/me", full.access_token)).status, 200);
  assert.equal((await renew(app, one.refresh_token)).json.error, "invalid_grant", "used before");
  assert.equal((await call("GET", "/me", full.access_token)).status, 401); assert.equal((await renew(app, full.refresh_token)).json.error, "invalid_grant");
  assert.equal((await call("GET", "/me", two.access_token)).status, 200, "another device stays connected");
  // Time
  assert.equal(O.renew(app, "", { token: two.refresh_token }, Date.now() + 61 * 86400000).error, "invalid_grant");
  const later = O.renew(app, "", { token: two.refresh_token }, Date.now() + 59 * 86400000); assert.ok(later.access_token);
  const secret = O.addClient("Server", [RETURN], true, true), t = (await swap(secret.id, (await agree(b.Ben, askFor(secret.id))).get("code")!, { client_secret: secret.secret })).json;
  assert.equal((await renew(secret.id, t.refresh_token)).status, 401); assert.equal((await renew(secret.id, t.refresh_token, { client_secret: secret.secret })).status, 200);
});

test("Members see and disconnect their apps, and so do a new password and the administration", async () => {
  const made = await admin.post("/admin/logins/clients", { name: "Visible", redirects: RETURN, kind: "public", api: "on" }), app = db.value("SELECT id FROM clients WHERE name = 'Visible'") as string;
  assert.match(made.text, /Visible/); assert.equal(O.client(app)!.api, 1);
  let t = await connected(b.Ben, app); await call("GET", "/me", t.access_token);
  const page = (await b.Ben.get("/account/security")).text; assert.match(page, /Visible/); assert.match(page, /Last used/);
  assert.ok((exportUser(user("Ben")) as any).sites_with_access.some((s: any) => s.name === "Visible" && /^20/.test(s.used_at)));
  const gone = async () => { assert.equal((await call("GET", "/me", t.access_token)).status, 401); assert.equal((await renew(app, t.refresh_token)).json.error, "invalid_grant"); };
  const mods = await connected(b.Mod, app);
  await b.Ben.post(`/account/sites/${app}/remove`); await gone();
  assert.equal((await call("GET", "/me", mods.access_token)).status, 200, "only one's own");
  t = await connected(b.Ben, app); await setPassword(id("Ben"), PW); await gone();
  await b.Ben.post("/login", { name: "Ben", password: PW });
  t = await connected(b.Ben, app);
  assert.equal((await b.Mod.post(`/admin/logins/clients/${app}/api`, { api: "0" })).status, 403);
  assert.equal((await admin.post(`/admin/logins/clients/${app}/api`, { api: "0" })).status, 303); await gone();
  await admin.post(`/admin/logins/clients/${app}/api`, { api: "1" }); await gone();
  assert.equal((await call("GET", "/me", mods.access_token)).status, 401);
});

/* ---------- Programs nobody has added ---------- */

/** Another server where programs describe themselves. */
const pages = new Map<string, { status?: number; type?: string; body?: string; to?: string; slow?: boolean }>(), visits: string[] = [];
const elsewhere = createServer((q, r) => {
  visits.push(q.url!); const p = pages.get(q.url!);
  if (p?.slow) return;
  r.writeHead(p ? p.status ?? 200 : 404, { "Content-Type": p?.type ?? "application/json", ...(p?.to ? { Location: p.to } : {}) }).end(p?.body ?? "");
});
await new Promise<void>((ok) => elsewhere.listen(0, "127.0.0.1", ok));
after(() => { elsewhere.closeAllConnections(); elsewhere.close(); });
const THERE = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}`;
/** Puts a description online and returns its address. */
const describe = (path: string, x: Record<string, unknown> = {}) => { const at = THERE + path; pages.set(path, { body: JSON.stringify({ client_id: at, client_name: "Helper", redirect_uris: [RETURN, "http://localhost/callback"], token_endpoint_auth_method: "none", ...x }) }); return at; };
const rows = () => db.value("SELECT COUNT(*) FROM clients WHERE url <> ''") as number;

test("Programs nobody has added stay out until the administration lets members decide", async () => {
  const at = describe("/first");
  assert.equal((await b.Ben.get(askFor(at))).status, 403); assert.deepEqual(visits, [], "nobody looks there");
  assert.equal((await b.Mod.post("/admin/logins/programs", { on: "1" })).status, 403);
  assert.equal(O.description().client_id_metadata_document_supported, undefined);
  assert.equal((await admin.post("/admin/logins/programs", { on: "1" })).status, 303);
  const d = JSON.parse((await guest.get("/.well-known/oauth-authorization-server")).text);
  assert.equal(d.client_id_metadata_document_supported, true); assert.equal(d.issuer, config.siteUrl); assert.deepEqual(d.scopes_supported, ["read", "write", "messages", "offline_access"]);
  assert.ok(d.token_endpoint_auth_methods_supported.includes("none") && d.authorization_response_iss_parameter_supported);
  assert.match((await guest.get(askFor(at))).location, /^\/login\?next=/); assert.deepEqual(visits, [], "guests can't send this server anywhere");
  const page = (await b.Ben.get(askFor(at))).text;
  assert.match(page, /Connect Helper\?/); assert.ok(page.includes(`<b class="origin">${new URL(THERE).host}</b>`)); assert.match(page, /sends you on to <b>app\.example/); assert.doesNotMatch(page, /runs on your computer/);
  assert.equal(rows(), 0, "asking stores nothing");
  const t = await connected(b.Ben, at); assert.equal(t.scope, "read write"); assert.equal((await call("GET", "/me", t.access_token)).json.name, "Ben");
  assert.equal(visits.length, 1, "the description is remembered"); assert.equal(rows(), 1);
  assert.match((await b.Ben.get(askFor(at))).text, /Connect Helper\?/, "asked every time");
  const next = (await renew(at, t.refresh_token)).json; assert.equal((await call("GET", "/me", next.access_token)).status, 200);
  assert.equal((await renew(P.idFor(at), next.refresh_token)).json.error, "invalid_client", "only under its own name"); assert.equal((await b.Ben.get(askFor(P.idFor(at)))).status, 400);
  const mine = (await b.Ben.get("/account/security")).text; assert.ok(mine.includes("Helper") && mine.includes(new URL(THERE).host));
  assert.ok((exportUser(user("Ben")) as any).sites_with_access.some((s: any) => s.address === at));
});

test("The address of such a program may have 500 characters everywhere", async () => {
  const at = describe(`/${"long".repeat(100)}`); assert.ok(at.length > 400);
  const t = await connected(b.Ben, at); assert.equal((await call("GET", "/me", t.access_token)).status, 200); assert.ok((await renew(at, t.refresh_token)).json.access_token);
});

test("Such a program gets access to the API and learns nothing else", async () => {
  const at = describe("/curious"), t = await connected(b.Ben, at, { scope: "openid email profile read moderate" });
  assert.deepEqual([t.scope, t.id_token], ["read", undefined]);
  assert.equal((await agree(b.Ben, askFor(at, { scope: "openid email" }))).get("error"), "invalid_scope");
  assert.equal((await connected(b.Ben, at, { scope: "" })).scope, "read");
  assert.match(target((await b.Ben.get(askFor(at, { code_challenge: "" }))).text), /invalid_request/);
});

test("On the own computer the port may change, and nothing else", async () => {
  const at = describe("/local"), to = (redirect_uri: string) => b.Ben.get(askFor(at, { redirect_uri }));
  const page = await to("http://localhost:51234/callback"); assert.equal(page.status, 200); assert.match(page.text, /runs on your computer/);
  for (const bad of ["http://127.0.0.1:51234/callback", "http://localhost:51234/other", "http://localhost:51234/callback?x=1", "http://x@localhost:5/callback", "https://localhost:51234/callback", "http://localhost.evil.example/callback", "https://app.example:444/back", "https://evil.example/", "javascript:alert(1)", ""]) assert.equal((await to(bad)).status, 400, bad);
  const back = "http://localhost:51234/callback", code = (await agree(b.Ben, askFor(at, { redirect_uri: back }))).get("code")!;
  assert.equal((await swap(at, code, { redirect_uri: back })).status, 200);
  // Those the administration has added are taken at their word
  const fixed = O.addClient("Fixed", ["http://localhost:1000/callback"], false, true).id; assert.equal((await b.Ben.get(askFor(fixed, { redirect_uri: back }))).status, 400);
});

test("Descriptions that can't be trusted are turned away", async () => {
  const refused = async (at: string, why: RegExp) => { const r = await b.Mod.get(askFor(at)); assert.equal(r.status, 422, at); assert.match(r.text, why); };
  await refused(describe("/liar", { client_id: "https://claude.ai/x" }), /another address/);
  await refused(describe("/nameless", { client_name: "\u200b " }), /name is missing/);
  await refused(describe("/nowhere", { redirect_uris: ["http://evil.example/", "cursor://x", 5] }), /address to return to/);
  await refused(describe("/proof", { token_endpoint_auth_method: "private_key_jwt" }), /prove itself/);
  await refused(describe("/secret", { client_secret: "x" }), /prove itself/);
  await refused(`${THERE}/missing`, /no description/);
  pages.set("/moved", { status: 302, to: describe("/first") }); await refused(`${THERE}/moved`, /no description/);
  pages.set("/page", { type: "text/html", body: "{}" }); await refused(`${THERE}/page`, /no description/);
  pages.set("/broken", { body: "{" }); await refused(`${THERE}/broken`, /no description/);
  pages.set("/huge", { body: " ".repeat(30_000) }); await refused(`${THERE}/huge`, /too large/);
  await refused(`${config.siteUrl}/file/1/x.json`, /address can&#39;t be used|address can't be used/); await refused(THERE + "/", /address can/); await refused(`${THERE}/a/../first`, /address can/);
  assert.doesNotThrow(() => P.readDescription("https://a.example/c", JSON.stringify({ client_id: "https://a.example/c", client_name: "A", redirect_uris: [RETURN], token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: ["none", "private_key_jwt"] })));
  assert.equal(P.readDescription("https://a.example/c", JSON.stringify({ client_id: "https://a.example/c", client_name: "A\u202e\n B".padEnd(200, "x"), redirect_uris: [RETURN] })).name.length, 60);
  // One member can't send this server around without end
  const before = visits.length; let last = 0; for (let i = 0; i < 25; i++) last = (await b.Anna.get(askFor(describe(`/many${i}`)))).status;
  assert.equal(last, 422); assert.equal(visits.length - before, 20);
});

test("Without the operator's permission only public, encrypted addresses are asked", async () => {
  config.privateNetwork = false;
  try {
    const n = visits.length; describe("/inside");
    await assert.rejects(P.program(`${THERE}/inside`, 1), /can't be used/);
    for (const x of ["https://127.0.0.1/x", "https://[::1]/x", "https://10.0.0.1/x", "https://169.254.169.254/latest", "https://localhost/x"]) await assert.rejects(P.program(x, 1), /can't be used/, x);
    for (const x of ["http://a.example/x", "https://a.example/", "https://a.example:8443/x", "https://u:p@a.example/x", "https://a.example/x#y", "https://A.example/x", `https://a.example/${"x".repeat(500)}`]) await assert.rejects(P.program(x, 1), /can't be used/, x);
    assert.equal(visits.length, n);
  } finally { config.privateNetwork = true; }
});

test("A slow server doesn't keep the member waiting", async () => {
  pages.set("/slow", { slow: true }); const start = Date.now();
  assert.equal((await b.Mod.get(askFor(`${THERE}/slow`))).status, 422); assert.ok(Date.now() - start < 8000);
});

test("Blocking a program, taking it from a group and turning everything off count at once", async () => {
  const at = describe("/first"), other = describe("/second"), key = P.idFor(at), alive = async (t: any) => (await call("GET", "/me", t.access_token)).status === 200;
  let t = await connected(b.Ben, at); const t2 = await connected(b.Ben, other);
  assert.ok((await admin.get("/admin/logins")).text.includes(at));
  await admin.post(`/admin/logins/clients/${key}/api`, { api: "0" });
  assert.equal(await alive(t), false); assert.equal(await alive(t2), true); assert.equal((await b.Ben.get(askFor(at))).status, 403);
  O.revoke(id("Ben"), key); await connected(b.Ben, other); assert.equal((await b.Ben.get(askFor(at))).status, 403, "blocked for good, also when nobody uses it");
  await admin.post(`/admin/logins/clients/${key}/api`, { api: "1" }); t = await connected(b.Ben, at); assert.equal(await alive(t), true);
  db.run("INSERT INTO fine_rights (group_id, name, value) VALUES (2, 'connect', 0)");
  assert.equal(await alive(t), false); assert.equal((await b.Ben.get(askFor(at))).status, 403); assert.equal((await renew(at, t.refresh_token)).json.error, "invalid_grant");
  const own = O.addClient("Own", [RETURN], false, true).id; assert.equal(await alive(await connected(b.Ben, own)), true, "those of the administration are another matter");
  db.run("DELETE FROM fine_rights WHERE name = 'connect'"); assert.equal(await alive(t), true);
  await admin.post("/admin/logins/programs", { on: "0" }); assert.equal(await alive(t), false);
  await admin.post("/admin/logins/programs", { on: "1" }); assert.equal(await alive(t), false, "it doesn't come back on its own"); assert.equal((await renew(at, t.refresh_token)).json.error, "invalid_grant");
});

test("The forum describes how apps connect", async () => {
  const d = JSON.parse((await guest.get("/.well-known/openid-configuration")).text);
  assert.ok(["read", "write", "messages", "offline_access"].every((s) => d.scopes_supported.includes(s)) && !d.scopes_supported.includes("moderate"));
  assert.deepEqual(d.grant_types_supported, ["authorization_code", "refresh_token"]); assert.equal(d.authorization_response_iss_parameter_supported, true);
});

test("Export and deletion include keys, passkeys and connections", async () => {
  await keyOf(b.Anna, []);
  const x = exportUser(user("Anna")) as any;
  assert.equal(x.logins_with_other_accounts[0].service, "Itself"); assert.ok(x.api_keys.length);
  const who = user("Anna"); await deleteUser(who, false);
  for (const t of ["api_keys", "identities", "passkeys", "client_grants", "client_refresh", "client_tokens"]) assert.equal(db.value(`SELECT COUNT(*) FROM ${t} WHERE user_id = ?`, who.id), 0, t);
});

/* ---------- Ways to log in ---------- */

const blockAll = async (on: boolean) => { const { changed } = await import("../src/rules.ts"); db.run("DELETE FROM rules"); if (on) db.run("INSERT INTO rules (kind, pattern, action, created_at) VALUES ('ip', '127.0.0.0/8', 'block', 1)"); changed(); };
test("Maintenance and blocked connections leave every way to log in open", async () => {
  const p = new Phone(), c = JSON.parse((await admin.post("/account/passkeys/start", { name: "Key", current: PW }, J)).text).challenge;
  assert.equal((await admin.post("/account/passkeys", { name: "Key", ...p.create(c) }, J)).status, 200);
  const service = db.run("INSERT INTO login_services (name, issuer, client_id, client_secret, signup) VALUES ('Nowhere', 'http://127.0.0.1:1', 'x', 'x', 1)").id;
  const works = async (closed: number) => {
    const v = new Browser(), start = await v.post("/login/passkey/start", {}, J); assert.equal(start.status, 200);
    assert.deepEqual(JSON.parse((await v.post("/login/passkey", { next: "/new", ...p.use(JSON.parse(start.text).challenge) }, J)).text), { to: "/new" }); assert.equal((await v.get("/new")).status, 200);
    const w = new Browser(); assert.equal((await w.get(`/login/with/${service}`)).status, 502, "it asks the service"); assert.equal((await w.get(`/login/with/${service}/done`)).status, 422, "the answer of the service arrives");
    for (const r of [await w.get("/"), await w.post("/login/with/finish", {}), await w.get("/login/with/x")]) assert.equal(r.status, closed);
  };
  try { saveSettings({ maintenance: "1" }); await works(503); saveSettings({ maintenance: "0" }); await blockAll(true); await works(403); }
  finally { saveSettings({ maintenance: "0" }); await blockAll(false); db.run("DELETE FROM login_services"); db.run("DELETE FROM passkeys"); }
});
test("Without a password, the last way to log in stays", async () => {
  const u = id("Ben"), add = (name: string, active: number) => { const s = db.run("INSERT INTO login_services (name, issuer, client_id, client_secret, signup, active) VALUES (?, 'http://x.example', 'x', 'x', 1, ?)", name, active).id; db.run("INSERT INTO identities (user_id, service_id, subject, created_at) VALUES (?, ?, ?, 1)", u, s, name); return s; };
  const key = (name: string) => db.run("INSERT INTO passkeys (user_id, name, credential_id, public_key, sign_count, created_at) VALUES (?, ?, ?, 'x', 0, 1)", u, name, name).id;
  const has = () => [db.value("SELECT COUNT(*) FROM passkeys WHERE user_id = ?", u), O.identitiesOf(u).length];
  db.run("UPDATE users SET no_password = 1 WHERE id = ?", u);
  try {
    const one = key("One"), two = key("Two"); await b.Ben.post(`/account/passkeys/${one}/delete`); assert.deepEqual(has(), [1, 0]);
    await b.Ben.post(`/account/passkeys/${two}/delete`); assert.deepEqual(has(), [1, 0]); assert.match((await b.Ben.get("/account/security")).text, /Choose a password first/);
    const off = add("Off", 0); await b.Ben.post(`/account/passkeys/${two}/delete`); assert.deepEqual(has(), [1, 1], "a service that is switched off is no way in");
    const on = add("On", 1); await b.Ben.post(`/account/passkeys/${two}/delete`); assert.deepEqual(has(), [0, 2]);
    await b.Ben.post(`/account/services/${on}/disconnect`); assert.deepEqual(has(), [0, 2]);
    await b.Ben.post(`/account/services/${off}/disconnect`); assert.deepEqual(has(), [0, 1]);
    db.run("UPDATE users SET no_password = 0 WHERE id = ?", u); await b.Ben.post(`/account/services/${on}/disconnect`); assert.deepEqual(has(), [0, 0]);
  } finally { db.run("UPDATE users SET no_password = 0 WHERE id = ?", u); db.run("DELETE FROM login_services"); db.run("DELETE FROM passkeys"); }
});
