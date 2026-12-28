import test from "node:test";
import assert from "node:assert/strict";
import { forum } from "../../../src/testing.ts";

// An empty forum with this extension switched on, and two members who are logged in
const f = await forum(), anna = await f.member("Anna"), ben = await f.member("Ben");
const last = () => f.db.value("SELECT MAX(id) FROM guestbook");

test("Members sign, guests only read", async () => {
  assert.equal((await anna.post("/guestbook", { text: "<b>Hello</b>" })).status, 303);
  const page = await f.guest.get("/guestbook");
  assert.match(page.text, /&lt;b&gt;Hello/, "what people write is never HTML");
  assert.doesNotMatch(page.text, /<button class="btn">Sign/);
  await f.guest.post("/guestbook", { text: "I am a guest" });
  assert.equal(f.db.value("SELECT COUNT(*) FROM guestbook"), 1);
});

test("Only chosen groups may sign", async () => {
  f.set({ who: "3" });
  assert.equal((await anna.post("/guestbook", { text: "Hello again" })).status, 403);
  assert.equal((await f.admin.post("/guestbook", { text: "Welcome" })).status, 303, "administrators always may");
  f.set({ who: "2" });
});

test("Only the author and administrators delete", async () => {
  await anna.post("/guestbook", { text: "Mine" });
  assert.equal((await ben.post(`/guestbook/${last()}/delete`)).status, 404);
  assert.equal((await anna.post(`/guestbook/${last()}/delete`)).status, 303);
});

test("Greetings are part of the export, and go with the account", async () => {
  assert.deepEqual(f.exported(anna).map((x: { text: string }) => x.text), ["<b>Hello</b>"]);
  await f.deleteAccount(anna);
  assert.equal(f.db.value("SELECT COUNT(*) FROM guestbook WHERE user_id = ?", anna.id), 0);
});
