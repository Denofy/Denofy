import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { PassThrough, Writable } from "node:stream";
import { Browser, listen } from "./browser.ts";
import { isCommon } from "../public/common-passwords.js";
import { askSecretly } from "../src/secret.ts";
const { server } = await import("../src/app.ts");

before(() => listen(server));
after(() => { server.close(); server.closeAllConnections(); });

test("Passwords that everybody tries first are found, also in disguise", () => {
  const own = ["Mara", "mara@mail.example", "Oak Forum"];
  for (const p of ["password123", "Password123!", "p4ssw0rd2024", "P@$$w0rd!!", "passwort1234", "qwertz12345", "qwerty123456", "1234567890", "0987654321", "1111111111", "11111111112222", "!!!!!!!!!!", "abc123abc123",
    "123qweasdzxc", "1q2w3e4r5t", "iloveyou123", "letmein2024!", "Sommer2024!", "2024Sommer!", "adminadmin", "password password", "mara123456", "mara@mail.example", "oakforum2024"]) assert.ok(isCommon(p, own), p);
  // A common word inside a longer password is fine
  for (const p of ["a-long-test-password", "blue horse battery", "mein hund frisst schuhe", "K7#mvPq2!xLd", "9f3kd02mxz", "sommerregen im garten", "thomas-mag-gurken", "mara und die vier katzen"]) assert.ok(!isCommon(p, own), p);
  assert.ok(!isCommon("mara123456x9k", []));
});

test("They are refused wherever a password is chosen, but old ones still work", async () => {
  const boss = new Browser(), PW = "a-long-test-password", setup = { username: "Boss", email: "boss@mail.example" }, no = /one of the first that others would try/;
  assert.match((await boss.post("/setup", { ...setup, password: "password123" })).text, no);
  assert.match((await boss.post("/setup", { ...setup, password: "boss123456" })).text, no);
  assert.equal((await boss.post("/setup", { ...setup, password: PW })).status, 303);
  const r = await new Browser().post("/register", { username: "Mara", email: "mara@mail.example", password: "qwertz12345" });
  assert.equal(r.status, 422);
  assert.match(r.text, no);
  assert.match((await boss.post("/account/password", { password: "letmein2024!", current: PW })).text, no);
  const { db } = await import("../src/db.ts"), { hashPassword } = await import("../src/util.ts");
  db.run("UPDATE users SET pass_hash = ? WHERE username = 'Boss'", await hashPassword("password123"));
  assert.equal((await new Browser().post("/login", { name: "Boss", password: "password123" })).status, 303);
});

test("A password typed into the terminal never appears on it", async () => {
  const keys = new PassThrough();
  let screen = "";
  const output = new Writable({ write(part, _encoding, done) { screen += part; done(); } });
  const asked = askSecretly("Password", keys, output);
  for (const k of "hunter2x") keys.write(k);
  keys.write("\x7f\r"); // the last letter was a mistake
  assert.equal(await asked, "hunter2");
  assert.match(screen, /^Password .*: \n$/);
  assert.doesNotMatch(screen, /h?unter/);

  const cancelled = askSecretly("Password", keys, output);
  keys.write("abc\x03");
  await assert.rejects(cancelled, /Cancelled/);
});
