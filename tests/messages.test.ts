/** Private messages after they were written: changing, deleting, finding, and people who are added later. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const F = await import("../src/forum.ts");
const M = await import("../src/messages.ts");
const P = await import("../src/privacy.ts");
const Rep = await import("../src/reports.ts");
const files = await import("../src/files.ts");
const { Access } = await import("../src/access.ts");
const { signups } = await import("../src/auth.ts");
const { createKey } = await import("../src/keys.ts");
const { saveSettings } = await import("../src/settings.ts");

const PW = "a-long-test-password", names = ["Mod", "Anna", "Ben", "Cara", "Dora"] as const;
const admin = new Browser(), b = Object.fromEntries(names.map((n) => [n, new Browser()])) as Record<(typeof names)[number], Browser>;
const uid = (n: string) => db.value("SELECT id FROM users WHERE username = ?", n) as number;
const user = (n: string) => db.get("SELECT * FROM users WHERE username = ?", n)!;
const row = (id: number) => db.get("SELECT * FROM messages WHERE id = ?", id)!;
const talk = (from: string, to: string[], title: string, body: string) => { const c = F.startConversation(uid(from), to.map(uid), title, body); return { c, m: db.value("SELECT MAX(id) FROM messages WHERE conversation_id = ?", c) as number }; };
const read = async (n: (typeof names)[number], c: number) => (await b[n].get(`/messages/${c}`)).text;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  for (const n of names) { await b[n].post("/register", { username: n, email: `${n}@mail.example`, password: PW }); ["127.0.0.1", "::ffff:127.0.0.1", "::1"].forEach((k) => signups.clear(k)); }
  await admin.post(`/admin/members/${uid("Mod")}/group`, { group: "3" });
  db.run("UPDATE users SET created_at = 1, trust_fixed = 2"); // nobody is slowed down as a newcomer
});
after(() => { server.close(); server.closeAllConnections(); });

test("Only the author changes a message, and everybody sees that it was changed", async () => {
  const { c, m } = talk("Anna", ["Ben"], "Plans", "We meet at **noon**");
  assert.match(await read("Anna", c), new RegExp(`/message/${m}/edit`)); assert.doesNotMatch(await read("Ben", c), new RegExp(`/message/${m}/(edit|delete)`));
  for (const n of ["Ben", "Cara"] as const) { assert.equal((await b[n].get(`/message/${m}/edit`)).status, 404); assert.equal((await b[n].post(`/message/${m}/edit`, { body: "x" })).status, 404); }
  assert.match((await b.Anna.get(`/message/${m}/edit`)).text, /We meet at \*\*noon\*\*/);
  assert.doesNotMatch(await read("Ben", c), /edited/);
  assert.equal((await b.Anna.post(`/message/${m}/edit`, { body: "" })).status, 422);
  assert.equal((await b.Anna.post(`/message/${m}/edit`, { body: "We meet at **nine**" })).location, `/messages/${c}?page=1#m${m}`);
  const page = await read("Ben", c); assert.match(page, /<strong>nine<\/strong>/); assert.match(page, />edited</); assert.doesNotMatch(page, /noon/);
});

test("The time for changing own posts counts for messages, too, and the oldest ones can't be changed", async () => {
  const { c, m } = talk("Anna", ["Ben"], "Late", "Too late"), old = talk("Anna", ["Ben"], "Old", "From long ago");
  db.run("UPDATE messages SET created_at = created_at - 3600000 WHERE id = ?", m); db.run("UPDATE messages SET body = NULL WHERE id = ?", old.m);
  saveSettings({ editMinutes: "15" });
  try { assert.equal((await b.Anna.post(`/message/${m}/edit`, { body: "x" })).status, 403); assert.doesNotMatch(await read("Anna", c), /\/edit"/); } finally { saveSettings({ editMinutes: "0" }); }
  assert.equal((await b.Anna.get(`/message/${m}/edit`)).status, 200);
  assert.equal((await b.Anna.get(`/message/${old.m}/edit`)).status, 403);
  assert.equal((await b.Anna.post(`/message/${old.m}/delete`)).status, 303);
});

test("Whoever is blocked can't write by changing an old message", async () => {
  const { m } = talk("Anna", ["Dora"], "Before", "Friendly");
  db.run("INSERT INTO blocks (user_id, blocked_id) VALUES (?, ?)", uid("Dora"), uid("Anna"));
  assert.equal((await b.Anna.post(`/message/${m}/edit`, { body: "Nasty" })).status, 422);
  assert.match(row(m).html, /Friendly/);
  db.run("DELETE FROM blocks");
});

test("A deleted message is gone for everybody, with its text, words and files", async () => {
  const f = files.store(new Access(user("Anna")), "holiday.png", PNG) as any; assert.equal(typeof f, "object", String(f));
  const { c, m } = talk("Anna", ["Ben"], "Pictures", `Marmalade ![x](${files.href(f)})`), mayOpen = (n: string) => files.mayOpen(new Access(user(n)), db.get("SELECT * FROM files WHERE id = ?", f.id)!);
  assert.equal(mayOpen("Ben"), true);
  for (const n of ["Ben", "Cara", "Mod"] as const) assert.equal((await b[n].post(`/message/${m}/delete`)).status, 404);
  assert.equal((await b.Anna.post(`/message/${m}/delete`)).status, 303);
  for (const n of ["Anna", "Ben"] as const) { const page = await read(n, c); assert.match(page, /This message was deleted/); assert.doesNotMatch(page, /Marmalade/); }
  const x = row(m); assert.doesNotMatch(`${x.html} ${x.body} ${x.words}`, /marmalade/i);
  assert.equal(db.get("SELECT 1 FROM files WHERE id = ?", f.id), undefined);
  assert.equal((await b.Anna.post(`/message/${m}/delete`)).status, 404, "only once");
  assert.equal((await b.Ben.get(`/message/${m}/report`)).status, 404);
});

test("What was reported stays as it was for the team, whatever its author does afterwards", async () => {
  const f = files.store(new Access(user("Anna")), "proof.png", PNG) as any, { c, m } = talk("Anna", ["Ben"], "Trouble", `A nasty insult ![x](${files.href(f)})`), file = () => db.get("SELECT * FROM files WHERE id = ?", f.id);
  await b.Ben.post(`/message/${m}/report`, { reason: "Insult" });
  await b.Anna.post(`/message/${m}/edit`, { body: "Kind words" });
  assert.match((await b.Mod.get("/mod")).text, /A nasty insult/); assert.match(await read("Ben", c), /Kind words/);
  assert.equal(files.mayOpen(new Access(user("Mod")), file()!), true, "the team can open its picture");
  await b.Anna.post(`/message/${m}/delete`);
  assert.match((await b.Mod.get("/mod")).text, /A nasty insult/); assert.doesNotMatch(await read("Ben", c), /insult|Kind words/);
  assert.equal(files.mayOpen(new Access(user("Ben")), file()!), false); assert.equal(files.mayOpen(new Access(user("Mod")), file()!), true);
  Rep.close(db.get("SELECT * FROM other_reports WHERE ref = ?", m)!, uid("Boss"), true, "Anna"); P.eraseMessages();
  assert.equal(db.value("SELECT seen FROM other_reports WHERE ref = ?", m), null); assert.doesNotMatch(row(m).html, /Kind|insult/); assert.equal(file(), undefined);
});

test("People added later see only what is written from then on", async () => {
  const { c, m } = talk("Anna", ["Ben"], "Party", "A secret about Cara");
  assert.doesNotMatch(await read("Ben", c), /action="\/messages\/\d+\/add"/);
  assert.equal((await b.Ben.post(`/messages/${c}/add`, { names: "Cara" })).status, 403);
  assert.equal((await b.Cara.post(`/messages/${c}/add`, { names: "Cara" })).status, 404);
  for (const [names, why] of [["Nobody", /No member named/], ["", /at least one/], ["Ben", /already part/]] as const) { const r = await b.Anna.post(`/messages/${c}/add`, { names }); assert.equal(r.status, 422); assert.match(r.text, why); }
  assert.equal((await b.Anna.post(`/messages/${c}/add`, { names: "@Cara" })).status, 303);
  const fresh = (n: string) => !!db.get("SELECT 1 FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id WHERE c.id = ? AND m.user_id = ? AND c.last_message_id > m.last_read_id", c, uid(n));
  assert.deepEqual([fresh("Cara"), fresh("Ben"), fresh("Anna")], [true, true, false], "both hear about it");
  assert.match(await read("Ben", c), /Anna added Cara/);
  F.addMessage(c, uid("Ben"), "Welcome!");
  const page = await read("Cara", c); assert.match(page, /Welcome!/); assert.match(page, /You were added later/); assert.doesNotMatch(page, /secret/);
  // Not through any other door either
  assert.equal((await b.Cara.get(`/message/${m}`)).status, 404); assert.equal((await b.Cara.get(`/message/${m}/report`)).status, 404);
  assert.equal(M.find(uid("Cara"), "secret", 20).total, 0); assert.equal(M.find(uid("Ben"), "secret", 20).total, 1);
  assert.doesNotMatch(JSON.stringify(P.exportUser(user("Cara"))), /secret about/);
  const key = createKey(uid("Cara"), "Test", ["messages"], 30), list = JSON.parse((await b.Cara.send("GET", `/api/v1/messages/${c}`, undefined, { authorization: `Bearer ${key}` })).text).messages;
  assert.deepEqual(list.map((x: any) => /Welcome/.test(x.html)), [true]);
  // Whoever has left isn't pulled back
  await b.Cara.post(`/messages/${c}/leave`);
  assert.match((await b.Anna.post(`/messages/${c}/add`, { names: "Cara" })).text, /has left this conversation/);
  assert.match(await read("Ben", c), /somebody who is no longer here/);
});

test("Files from before stay closed for those who are added", () => {
  const f = files.store(new Access(user("Anna")), "early.png", PNG) as any, { c } = talk("Anna", ["Ben"], "Files", `![x](${files.href(f)})`), may = (n: string) => files.mayOpen(new Access(user(n)), db.get("SELECT * FROM files WHERE id = ?", f.id)!);
  M.addPeople(c, uid("Anna"), [uid("Cara")]);
  assert.deepEqual([may("Ben"), may("Cara")], [true, false]);
});

test("Adding people doesn't get around blocks, settings and the greatest number", async () => {
  const { c } = talk("Anna", ["Ben"], "Around", "Hello"), add = (names: string) => b.Anna.post(`/messages/${c}/add`, { names });
  db.run("INSERT INTO blocks (user_id, blocked_id) VALUES (?, ?)", uid("Ben"), uid("Anna"));
  assert.match((await add("Cara")).text, /Ben doesn(&#39;|')t accept messages/, "a third person would open the conversation again");
  db.run("UPDATE blocks SET user_id = ?", uid("Dora"));
  assert.match((await add("Dora")).text, /Dora doesn(&#39;|')t accept messages/);
  db.run("DELETE FROM blocks");
  db.run("UPDATE users SET may_write = 'nobody' WHERE username = 'Dora'");
  const refused = await add("Dora"); db.run("UPDATE users SET may_write = 'members' WHERE username = 'Dora'");
  assert.equal(refused.status, 422);
  assert.match(M.whyNotAdd(c, uid("Anna"), Array.from({ length: 10 }, (_, i) => 1000 + i)), /11 participants at most/);
  assert.equal(M.whyNotAdd(c, uid("Anna"), Array.from({ length: 9 }, (_, i) => 1000 + i)), "");
});

test("Members find words in their own conversations and nowhere else", async () => {
  const { m } = talk("Anna", ["Ben"], "Kitchen", "The Crème brûlée recipe is from 1987, 100% sure"), other = talk("Cara", ["Dora"], "Creme for hands", "Nothing here for Anna: brulee");
  const ids = (n: string, q: string) => M.find(uid(n), q, 20).hits.map((h) => Number(h.id));
  for (const q of ["creme brulee", "BRÛL", '"creme brulee recipe"', "recipe -lemon", "100%"]) assert.deepEqual(ids("Ben", q), [m], q);
  for (const q of ['"brulee creme"', "recipe -1987", "%", "_", "", "rule"]) assert.deepEqual(ids("Ben", q), [], q);
  assert.deepEqual(ids("Mod", "brulee"), []); assert.deepEqual(ids("Dora", "brulee"), [other.m]);
  assert.deepEqual(M.find(uid("Dora"), "creme", 20).titles, [other.c]);
  const page = (await b.Ben.get("/messages?q=creme")).text;
  assert.match(page, /<mark>Crème<\/mark>/); assert.match(page, new RegExp(`/message/${m}"`)); assert.doesNotMatch(page, /hands|Nothing here/);
  assert.match((await b.Ben.get("/messages?q=xylophone")).text, /Nothing found/); assert.equal((await b.Ben.get("/messages?q=creme&page=9")).status, 404);
  assert.equal((await new Browser().get("/messages?q=creme")).status, 303);
  await b.Anna.post(`/message/${m}/edit`, { body: "Now about waffles" });
  assert.deepEqual([ids("Ben", "brulee"), ids("Ben", "waffles")], [[], [m]]);
});

test("A result leads to the right page of a long conversation", async () => {
  const { c } = talk("Anna", ["Ben"], "Long", "One");
  const all = Array.from({ length: 65 }, (_, i) => F.addMessage(c, uid("Anna"), `Line ${i}`));
  assert.equal((await b.Ben.get(`/message/${all[28]}`)).location, `/messages/${c}?page=1#m${all[28]}`);
  assert.equal((await b.Ben.get(`/message/${all[29]}`)).location, `/messages/${c}?page=2#m${all[29]}`);
  assert.match((await b.Ben.get(`/messages/${c}?page=2`)).text, new RegExp(`id="m${all[29]}"`));
});

test("Older messages get their words after the update", () => {
  const { m } = talk("Anna", ["Ben"], "Archive", "Pumpernickel");
  db.run("UPDATE messages SET words = NULL");
  assert.equal(M.find(uid("Ben"), "pumpernickel", 20).total, 0);
  M.prepareWords(7); assert.ok(db.value("SELECT COUNT(*) FROM messages WHERE words IS NULL") > 0, "little by little");
  for (let i = 0; i < 50; i++) M.prepareWords(7);
  assert.equal(db.value("SELECT COUNT(*) FROM messages WHERE words IS NULL"), 0);
  assert.deepEqual(M.find(uid("Ben"), "pumpernickel", 20).hits.map((h) => Number(h.id)), [m]);
});

test("The API changes and deletes one's own messages, with the right for it", async () => {
  const { c, m } = talk("Anna", ["Ben"], "Machine", "Before"), key = (n: string, scope: any[]) => createKey(uid(n), "Test", scope, 30);
  const call = async (method: string, path: string, token: string, body?: unknown) => { const r = await new Browser().send(method, `/api/v1${path}`, body ? Buffer.from(JSON.stringify(body)) : undefined, { authorization: `Bearer ${token}`, "content-type": "application/json" }); return { status: r.status, json: r.text ? JSON.parse(r.text) : {} }; };
  const anna = key("Anna", ["messages"]);
  assert.equal((await call("PATCH", `/message/${m}`, key("Anna", ["write"]), { text: "x" })).status, 403);
  assert.equal((await call("PATCH", `/message/${m}`, key("Ben", ["messages"]), { text: "x" })).status, 404);
  assert.equal((await call("PATCH", `/message/${m}`, anna, { text: "After" })).status, 204);
  const one = async () => (await call("GET", `/messages/${c}`, anna)).json.messages[0];
  assert.deepEqual([(await one()).html.includes("After"), (await one()).edited, (await one()).deleted], [true, true, false]);
  assert.equal((await call("DELETE", `/message/${m}`, key("Ben", ["messages"]))).status, 404);
  assert.equal((await call("DELETE", `/message/${m}`, anna)).status, 204);
  assert.deepEqual([(await one()).html, (await one()).deleted], ["", true]);
});

test("All conversations can be reached, page by page", async () => {
  for (let i = 0; i < 101; i++) talk("Cara", ["Dora"], `Talk number ${i}.`, "x");
  const all = db.value("SELECT COUNT(*) FROM conversation_members WHERE user_id = ?", uid("Dora")) as number, seen = new Set<string>(), last = Math.ceil(all / 50);
  for (let page = 1; page <= last; page++) for (const m of (await b.Dora.get(`/messages?page=${page}`)).text.matchAll(/href="(\/messages\/\d+)"/g)) seen.add(m[1]);
  assert.equal(seen.size, all); assert.match((await b.Dora.get("/messages")).text, /href="\/messages\?page=2"/); assert.equal((await b.Dora.get(`/messages?page=${last + 1}`)).status, 404);
  assert.match((await b.Dora.get("/messages?q=Talk")).text, /Talk number 100\./);
});

test("New messages come into the open conversation, but only for those who are part of it, and only if the forum wants that", async () => {
  const { c, m } = talk("Anna", ["Ben"], "Live", "First words"), api = async (n: (typeof names)[number], path: string) => JSON.parse((await b[n].get(path)).text);
  assert.match(await read("Ben", c), new RegExp(`data-talk="${c}"`));
  const next = F.addMessage(c, uid("Anna"), "Second words"), unread = () => F.unreadConversations(uid("Ben"));
  const before = unread();
  assert.equal((await api("Ben", `/api/status?talk=${c}&after=${m}`)).fresh, 1); assert.equal(unread(), before); // asking alone reads nothing
  assert.equal((await api("Cara", `/api/status?talk=${c}&after=0`)).fresh, 0); assert.equal((await b.Cara.get(`/api/messages/${c}?from=0`)).status, 404);
  assert.match((await new Browser().get(`/api/messages/${c}?from=0`)).location, /login/);
  const { html } = await api("Ben", `/api/messages/${c}?from=${next}`);
  assert.match(html, /Second words/); assert.doesNotMatch(html, /First words/); assert.equal(unread(), before - 1);

  // Whoever was added later gets nothing from before, whatever they ask for
  const joined = M.addPeople(c, uid("Anna"), [uid("Dora")]), late = await api("Dora", `/api/messages/${c}?from=0`);
  assert.doesNotMatch(late.html, /words/); assert.match(late.html, new RegExp(`id="m${joined}"`)); assert.equal((await api("Dora", `/api/status?talk=${c}&after=0`)).fresh, 1);

  await admin.post("/admin", { part: "posts", liveMessages: "0" }); assert.doesNotMatch(await read("Ben", c), /data-talk/);
  await admin.post("/admin", { part: "posts", liveMessages: "1" }); assert.match(await read("Ben", c), /data-talk/);
  for (let i = 0; i < 31; i++) F.addMessage(c, uid("Anna"), `Number ${i}`);
  assert.doesNotMatch((await b.Ben.get(`/messages/${c}?page=1`)).text, /data-talk/); assert.match((await b.Ben.get(`/messages/${c}?page=2`)).text, /data-talk/);
});
