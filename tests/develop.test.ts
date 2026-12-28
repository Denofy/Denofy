/** What helps people to write extensions and themes: events, personal data, examples, checking and packing. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Browser, listen } from "./browser.ts";

const own = mkdtempSync(join(tmpdir(), "denofy-own-"));
process.env.FORUM_OWN = own;
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const M = await import("../src/moderation.ts");
const E = await import("../src/extension.ts");
const D = await import("../src/develop.ts");
const { deleteUser, exportUser } = await import("../src/privacy.ts");
const { readPackage } = await import("../extensions/plugin-page/package.ts");
const { parseTheme } = await import("../src/themes.ts");

const PW = "a-long-test-password", world = globalThis as any;
const guest = new Browser(), boss = new Browser(), anna = new Browser(), ben = new Browser();
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
const topic = (id: number) => db.get("SELECT * FROM topics WHERE id = ?", id)!, post = (id: number) => db.get("SELECT * FROM posts WHERE id = ?", id)!, user = (id: number) => db.get("SELECT * FROM users WHERE id = ?", id)!;
const settle = () => new Promise((done) => setTimeout(done, 10));
function folder(kind: string, id: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) { mkdirSync(join(own, kind, id, name, ".."), { recursive: true }); writeFileSync(join(own, kind, id, name), text); }
}
const MANIFEST = { denofy: 1, name: "Some name", description: "Something", version: "1.0.0", author: "Me" };
const plugin = (id: string, code: string, more: object = {}, files: Record<string, string> = {}) => folder("extensions", id, { "extension.json": JSON.stringify({ ...MANIFEST, ...more }), "index.ts": code, ...files });
let kitchen = 0, garden = 0;

before(async () => {
  await listen(server);
  await boss.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const [b, n] of [[anna, "Anna"], [ben, "Ben"]] as const) await b.post("/register", { username: n, email: `${n.toLowerCase()}@mail.example`, password: PW });
  db.run("UPDATE users SET email_verified_at = 1");
  [kitchen, garden] = ["Kitchen", "Garden"].map((t) => {
    const id = db.run("INSERT INTO nodes (type, title) VALUES ('forum', ?)", t).id;
    for (const g of [1, 2, 4]) db.run("INSERT INTO permissions (node_id, group_id, view, topic, reply) VALUES (?, ?, 1, 1, 1)", id, g);
    return id;
  });
  for (const x of Object.keys(D.EXAMPLES)) D.createExtension(join(own, "extensions", `my-${x}`), `my-${x}`, x);
});
after(() => { server.close(); server.closeAllConnections(); });

test("Events tell when something disappears, comes back, moves or gets a reaction", async () => {
  plugin("ear", `export default { setup(api) { globalThis.heard = []; globalThis.api = api;
    for (const e of ["topic.removed", "post.removed", "topic.restored", "post.restored", "topic.moved", "topic.merged", "post.reacted", "post.published"]) api.on(e, (x) => { globalThis.heard.push([e, x]); });
    api.block("forum.bottom", (c, { forum }) => ({ s: "<i id='f" + forum.id + "'></i>" })); api.block("member.top", (c, { member }) => ({ s: "<i id='m" + member.id + "'></i>" })); } };`);
  assert.equal(await E.setEnabled("ear", true), "");
  const heard = async () => { await settle(); return world.heard.splice(0); };
  const a = uid("Anna"), b = uid("Ben"), t = F.createTopic(kitchen, a, "Hammers", "All about them"), first = topic(t).first_post_id, p = F.createReply(topic(t), b, "An answer");
  await heard();

  F.react(post(p), a, "like"); F.react(post(p), a, "like");
  assert.deepEqual(await heard(), [["post.reacted", { topicId: t, postId: p, userId: a, type: "like" }], ["post.reacted", { topicId: t, postId: p, userId: a, type: "" }]]);
  M.removePost(post(p), topic(t), 1, "Reason"); F.setPostDeleted(post(p), topic(t), 1, true); F.setPostDeleted(post(p), topic(t), 1, false);
  assert.deepEqual(await heard(), [["post.removed", { topicId: t, postId: p, byId: 1 }], ["post.restored", { topicId: t, postId: p }]], "only what changes something for readers");
  F.hide(post(p), topic(t)); F.setPostDeleted(post(p), topic(t), 1, true);
  assert.deepEqual(await heard(), [["post.removed", { topicId: t, postId: p, byId: null }]], "hidden after reports, then removed for good");
  M.removeTopic(topic(t), 1, "Reason"); F.setTopicDeleted(topic(t), false);
  assert.deepEqual(await heard(), [["topic.removed", { topicId: t, postId: first, byId: 1 }], ["topic.restored", { topicId: t, postId: first }]]);

  const waiting = F.createReply(topic(t), b, "Waits", true); await heard();
  F.setPostDeleted(post(waiting), topic(t), 1, true); assert.deepEqual(await heard(), [], "nobody ever saw it");
  const next = F.createReply(topic(t), b, "Waits, too", true); F.setPostDeleted(post(next), topic(t), 1, false);
  assert.deepEqual(await heard(), [["post.published", { topicId: t, postId: next }]], "approved, not restored");

  F.moveTopic(topic(t), garden); F.moveTopic(topic(t), garden);
  assert.deepEqual(await heard(), [["topic.moved", { topicId: t, from: kitchen, to: garden }]]);
  const other = F.createTopic(garden, a, "Nails", "Also good"); await heard(); F.mergeTopics(topic(t), topic(other));
  assert.deepEqual(await heard(), [["topic.merged", { topicId: t, into: other }]]);

  assert.match((await guest.get(`/forum/${garden}`)).text, new RegExp(`id='f${garden}'`)); assert.match((await guest.get(`/member/${a}`)).text, new RegExp(`id='m${a}'`));
  assert.equal(world.api.about("topic", other).title, "Nails"); assert.equal(world.api.about("post", p).author.name, "Ben"); assert.equal(world.api.about("member", a).name, "Anna"); assert.equal(world.api.about("forum", garden).title, "Garden");
  for (const kind of ["topic", "post", "member", "forum"]) for (const bad of [999_999, 0, NaN]) assert.equal(world.api.about(kind, bad), undefined);
  assert.deepEqual([1, 2, 3].map(() => world.api.tooOften("x", 1, 2, 5)), [false, false, true]); assert.equal(world.api.tooOften("x", 2, 2, 5), false); assert.equal(world.api.tooOften("y", 1, 2, 5), false);
  await E.setEnabled("ear", false);
});

test("Personal data of extensions is exported, and deleted with the account", async () => {
  const code = `export default { setup(api) { api.tables(["CREATE TABLE x_pets (user_id INTEGER PRIMARY KEY, name TEXT)"]);
    api.personal({ export: (id) => api.db.get("SELECT name FROM x_pets WHERE user_id = ?", id), erase: (id) => { if (globalThis.stuck) throw new Error("Stuck"); api.db.run("DELETE FROM x_pets WHERE user_id = ?", id); } }); } };`;
  plugin("pets", code); plugin("sick", `export default { setup(api) { api.personal({ export() { throw new Error("Ouch"); }, erase() { throw new Error("Ouch"); } }); } };`);
  for (const id of ["pets", "sick"]) assert.equal(await E.setEnabled(id, true), "");
  const ids = ["Cleo", "Dora", "Emil"].map((n) => db.run("INSERT INTO users (username, username_key, email, pass_hash, group_id, created_at, last_seen_at) VALUES (?, ?, ?, 'x', 2, 1, 1)", n, n.toLowerCase(), n.toLowerCase()).id);
  const pets = () => db.all("SELECT user_id FROM x_pets ORDER BY user_id").map((x) => x.user_id);
  for (const id of ids) db.run("INSERT INTO x_pets VALUES (?, 'Rex')", id);
  const data = exportUser(user(ids[0])).from_extensions as any;
  assert.deepEqual(data.pets, { name: "Rex" }); assert.match(data.sick.error, /ask the administrators/);
  assert.equal((exportUser(user(uid("Ben"))).from_extensions as any).pets, undefined, "nothing stored, nothing shown");
  await deleteUser(user(ids[0]), false);
  assert.deepEqual(pets(), ids.slice(1)); assert.ok(user(ids[0]).deleted_at, "a mistake in one extension stops neither the account nor the others");
  // One is deleted while the extension is off, one while it fails
  await E.setEnabled("pets", false); await deleteUser(user(ids[1]), false); assert.deepEqual(pets(), ids.slice(1));
  world.stuck = true; assert.equal(await E.setEnabled("pets", true), ""); await deleteUser(user(ids[2]), false); assert.deepEqual(pets(), ids.slice(1));
  await E.setEnabled("pets", false); world.stuck = false; assert.equal(await E.setEnabled("pets", true), "");
  assert.deepEqual(pets(), []);
  for (const id of ["pets", "sick"]) await E.setEnabled(id, false);
});

test("Every example starts, has no mistakes, and can be packed for the catalogue", async () => {
  for (const x of Object.keys(D.EXAMPLES)) {
    const id = `my-${x}`, { errors, hints } = await D.checkExtension(id);
    assert.deepEqual(errors, [], x); assert.deepEqual(hints.filter((h) => !/“(author|description)” is empty/.test(h)), [], x);
    assert.equal(await E.setEnabled(id, true), "", x);
    if (x === "simple") { assert.throws(() => D.packExtension(id), /name and a description/); continue; }
    const file = D.packExtension(id), p = readPackage(file);
    assert.deepEqual([file.name, p.slug, p.version, p.warnings], [`${id}-0.1.0.zip`, id, "0.1.0", []]);
    assert.deepEqual(D.packExtension(id).data, file.data);
  }
  const home = (await guest.get("/")).text;
  assert.match(home, /Hello!/); assert.match(home, /\/ext\/my-script\/top\.js/); assert.match(home, /class="to-top/);
});

test("The example with a page: signing, limits, deleting only what is yours", async () => {
  assert.match((await guest.get("/guestbook")).text, /Nobody has written/); assert.notEqual((await guest.post("/guestbook", { text: "Hello there" })).location, "/guestbook");
  assert.match((await anna.post("/guestbook", { text: "x" })).text, /a little more/);
  assert.equal((await anna.post("/guestbook", { text: "<b>Hello</b>" })).location, "/guestbook");
  assert.match((await guest.get("/guestbook")).text, /&lt;b&gt;Hello/); assert.doesNotMatch((await guest.get("/guestbook")).text, /\/delete"/);
  const id = db.value("SELECT id FROM guestbook");
  assert.equal((await ben.post(`/guestbook/${id}/delete`)).status, 404); assert.equal((await ben.post("/guestbook/999/delete")).status, 404);
  assert.deepEqual((exportUser(user(uid("Anna"))).from_extensions as any)["my-page"].map((x: any) => x.text), ["<b>Hello</b>"]);
  assert.equal((await anna.post(`/guestbook/${id}/delete`)).status, 303); assert.equal(db.value("SELECT COUNT(*) FROM guestbook"), 0);
  for (let i = 0; i < 4; i++) await anna.post("/guestbook", { text: "Again and again" });
  assert.match((await anna.post("/guestbook", { text: "Again and again" })).text, /a lot at once/);
});

test("The example with events thanks whoever solved something", async () => {
  (await import("../src/settings.ts")).saveSettings({ "ext.my-events.every": "2" });
  for (let i = 0; i < 2; i++) { const t = F.createTopic(kitchen, uid("Anna"), "A question", "How?"), p = F.createReply(topic(t), uid("Ben"), "Like this"); F.setSolution(topic(t), post(p), uid("Anna")); await settle(); }
  assert.deepEqual(db.all("SELECT text FROM alerts WHERE user_id = ?", uid("Ben")).map((x) => x.text), ["You have solved 2 topics. Thank you!"]);
});

test("Checking an extension names the usual mistakes, and never runs it", async () => {
  const API = "../../src/extension.ts", says = async (id: string) => { const r = await D.checkExtension(id); return [...r.errors.map((x) => `! ${x}`), ...r.hints].join("\n"); };
  plugin("bad", `import { html, Extension, nothing as n } from "${API}"; import { db } from "../../src/db.ts"; globalThis.wasRun = true;
    export default { setup(api) { api.style("gone.css"); api.tables(["CREATE TABLE x_bad (user_id INTEGER)"]); api.post("/x", () => {}); } };`,
    { denofy: 2, version: "one", homepage: "http://x.example", needs: ["nobody"] }, { "public/a.txt": "", ".env": "", "languages/de.json": '{ "Old text": "Alt" }' });
  const all = await says("bad");
  for (const x of [/! .*“denofy” has to be 1/, /“version”/, /“homepage”/, /needs “nobody”/, /! .*no “Extension”.*type Extension/, /! .*no “nothing”/, /uses db\.ts from src/, /! public\/gone\.css is missing/, /public\/a\.txt/, /api\.personal/, /never asks who/, /\.env can contain/, /no longer used: “Old text”/]) assert.match(all, x);
  assert.equal(world.wasRun, undefined);
  plugin("odd", "export default { setup( { }"); assert.match(await says("odd"), /! index\.ts:/);
  plugin("enum", "enum A { B }\nexport default { setup() {} };"); assert.match(await says("enum"), /! index\.ts:.*enum/i);
  folder("extensions", "empty", { "extension.json": "{" }); assert.match(await says("empty"), /! extension\.json isn't valid JSON[^]*! index\.ts is missing/);
  assert.throws(() => D.packExtension("bad"), /\.env can contain/);
});

test("Checking a theme names what the forum would silently ignore", () => {
  folder("themes", "typo", { "theme.json": JSON.stringify({ ...MANIFEST, layuot: "side", header: "red", corners: 99, font: "comic", light: { accent: "#ffffff", acent: "#000000" }, variants: { pink: {} } }), "theme.css": "a { color: var(--acent); top: var(--mine); left: var(--lost, 1px) }\n:root { --mine: 0 }" });
  const all = D.checkTheme("typo").hints.join("\n");
  for (const x of [/accent \/ bg \(light\) 1\.\d/, /ignored: layuot/, /“header” has to be plain or color/, /“corners”/, /“font”/, /no colour “acent”/, /no variant “pink”/, /don't exist: --acent$/m]) assert.match(all, x);
  folder("themes", "broken", { "theme.json": JSON.stringify(MANIFEST), "theme.css": "a { background: url(https://x.example/a.png) }" });
  assert.match(D.checkTheme("broken").errors.join(), /other sites/);
  folder("themes", "fine", { "theme.json": JSON.stringify({ ...MANIFEST, name: "Fine", corners: 4 }), "theme.css": "a { color: var(--accent) }" });
  assert.deepEqual(D.checkTheme("fine"), { errors: [], hints: [] });
  const file = D.packTheme("fine"); assert.equal(file.name, "fine-1.0.0.theme.json"); assert.equal(parseTheme(JSON.parse(file.data.toString())).css, "a { color: var(--accent) }");
  assert.equal(readPackage(file).kind, "theme");
  for (const id of ["modern", "classic"]) assert.deepEqual(D.checkTheme(id), { errors: [], hints: [] }, id);
});

test("Extensions that come with Denofy have no mistakes", async () => {
  for (const id of ["copy-code", "info-box", "minecraft", "plugin-page", "word-filter"]) { const r = await D.checkExtension(id); assert.deepEqual([r.errors, r.hints.filter((h) => !/which can change with any update/.test(h))], [[], []], id); }
  assert.ok(readFileSync(join(own, "extensions/my-page/index.ts"), "utf8").includes('"../../src/extension.ts"'));
});
