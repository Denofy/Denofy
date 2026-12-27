import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const PW = "a-long-test-password", CARD = { "x-card": "1" };
const guest = new Browser(), boss = new Browser(), anna = new Browser();
before(() => listen(server));
after(() => { server.close(); server.closeAllConnections(); });

test("Setup, signing up and logging in share one card, which works as a plain form, too", async () => {
  assert.match((await guest.get("/setup")).text, /data-keycard="gear"[\s\S]*data-rule="rare"/);
  assert.equal((await boss.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW })).status, 303);
  const join = (await guest.get("/register")).text;
  assert.match(join, /<form method="post" action="\/register"[^>]*data-keycard="invite"/);
  assert.match(join, /data-rule="long"[\s\S]*data-rule="rare"/); assert.doesNotMatch(join, /data-rule="same"/);
  const login = (await guest.get("/login?next=/search")).text;
  assert.match(login, /<form method="post" action="\/login"[^>]*data-keycard="lock"[\s\S]*name="next" value="\/search"/); assert.doesNotMatch(login, /key-rules/);
});

test("The card is told where to go, and errors are part of the page", async () => {
  const joined = await anna.post("/register", { username: "Anna", email: "anna@mail.example", password: PW }, CARD);
  assert.deepEqual([joined.status, JSON.parse(joined.text)], [200, { to: "/" }]);
  assert.match((await anna.get("/")).text, /Welcome, Anna!/);
  const wrong = await guest.post("/login", { name: "Anna", password: "not-her-password" }, CARD);
  assert.equal(wrong.status, 422); assert.match(wrong.text, /class="key-note"><p class="note bad" role="alert">Wrong name or password/); assert.match(wrong.text, /value="Anna"/);
  const right = await guest.post("/login", { name: "Anna", password: PW, next: "//evil.example" }, CARD);
  assert.deepEqual(JSON.parse(right.text), { to: "/" }, "never to another site"); assert.ok(guest.jar.has("sid"));
});

test("The browser gets the same rules as the server", async () => {
  const { isCommon } = await import(new URL("../public/common-passwords.js", import.meta.url).href);
  assert.equal(isCommon("Password123!"), true); assert.equal(isCommon("Anna2024!!", ["Anna"]), true); assert.equal(isCommon("wooden boats 7"), false);
  for (const f of ["password.js", "common-passwords.js"]) assert.equal((await guest.get(`/static/${f}`)).status, 200);
});
