/** The design of emails, and its page in the administration. */
import "./database.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";
import { FakeSmtp } from "./smtp-server.ts";

const smtp = new FakeSmtp();
await smtp.start();
Object.assign(process.env, { SMTP_URL: `smtp://127.0.0.1:${smtp.port}`, MAIL_FROM: "forum@forum.example", BASE_URL: "http://forum.example" });
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const { flush, format } = await import("../src/mail.ts");
const { letterHtml } = await import("../src/letter.ts");
const { settings } = await import("../src/settings.ts");
const { saveAsset } = await import("../src/style.ts");

const PW = "a-long-test-password", PAGE = "/admin/mail/design", SITE = "http://forum.example";
const admin = new Browser(), anna = new Browser();
const mails = async () => { smtp.inbox = []; await flush(); return smtp.inbox; };
const save = (x: Record<string, string> = {}) => admin.post(PAGE, { mailLogo: "on", ...x });

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: PW });
  await anna.post("/register", { username: "Anna", email: "anna@mail.example", password: PW });
  db.run("UPDATE users SET language = 'de' WHERE username = 'Anna'");
});
after(() => { server.close(); server.closeAllConnections(); smtp.server.close(); });

test("Emails come as text and with a design, in the language of the reader", async () => {
  await mails();
  await anna.post("/forgot", { name: "Anna" });
  const [m] = await mails(), path = /\/reset\/[\w-]+/.exec(m.text)![0];
  assert.match(m.raw, /Content-Type: multipart\/alternative;\r\n boundary=/);
  assert.match(m.html, /<html lang="de">/); assert.match(m.html, /<h1[^>]*>Hallo Anna,<\/h1>/);
  assert.match(m.html, new RegExp(`<a href="${SITE}${path}" class="m-btn"[^>]*>Neues Passwort wählen</a>`));
  assert.ok(!m.text.includes("<"), "the text stays text");
  assert.doesNotMatch(m.html, /<script|<link/);
});

test("What members write can't change the design or hide where a link leads", () => {
  const page = letterHtml("<b>S</b>", `Hello Anna,\n\nBen replied in <img src=x onerror=alert(1)>\n${SITE}/post/1\n\nBank: https://evil.example/x\n\nhttps://evil.example/y\n\n${settings().name}\n${SITE}/\n`);
  assert.doesNotMatch(page, /<img|<b>S/);
  assert.match(page, /href="http:\/\/forum\.example\/post\/1"[^>]*>Ben replied in &lt;img/);
  for (const x of ["x", "y"]) assert.match(page, new RegExp(`<a href="https://evil\\.example/${x}" class="m-link"[^>]*>https://evil\\.example/${x}</a>`));
});

test("Only administrators change the design, and only sensible values are kept", async () => {
  assert.equal((await anna.get(PAGE)).status, 403); assert.equal((await anna.get(`${PAGE}/preview`)).status, 403); assert.equal((await anna.post(PAGE, {})).status, 403);
  assert.equal((await save({ mailColors: "own", mailBar: "#ffff00", mailButton: "red;}</style>", mailHeader: "x", mailCorners: "99", mailFooter: "Example Ltd\n\nhttps://example.org/legal" })).status, 303);
  const s = settings();
  assert.deepEqual([s.mailColors, s.mailBar, s.mailButton, s.mailHeader, s.mailCorners], ["own", "#ffff00", "#17634a", "", ""]);
  await save({ mailColors: "own", mailBar: "#ffff00", mailButton: "#aa0000", mailHeader: "color", mailCorners: "0", mailFooter: "Example Ltd\nhttps://example.org/legal" });
  await anna.post("/forgot", { name: "Anna" });
  const [m] = await mails();
  assert.match(m.html, /background:#aa0000/); assert.doesNotMatch(m.html, /background:#ffff00/, "white on yellow can't be read");
  assert.match(m.html, /Example Ltd<br><a href="https:\/\/example\.org\/legal"/); assert.match(m.text, /Example Ltd\nhttps:\/\/example\.org\/legal\n$/);
});

test("The logo appears if mail programs can show it", async () => {
  const html = () => letterHtml("S", "Hello,\n\nx\n");
  saveAsset("logo", "image/svg+xml", Buffer.from("<svg/>")); assert.doesNotMatch(html(), /<img/); assert.match((await admin.get(PAGE)).text, /SVG file/);
  saveAsset("logo", "image/png", Buffer.from("x")); assert.match(html(), /<img src="http:\/\/forum\.example\/asset\/logo\?v=\d+" alt="Denofy"/);
  await save({ mailLogo: "" }); assert.doesNotMatch(html(), /<img/);
});

test("The preview shows what isn't saved yet, in a frame that can do nothing", async () => {
  await save();
  const page = await admin.get(`${PAGE}/preview?look=1&mailColors=own&mailButton=%23aa0000&mailHeader=none&sample=news&scheme=light`), policy = String(page.headers["content-security-policy"]);
  assert.match(page.text, /color:#aa0000/); assert.match(page.text, /Anna replied in/); assert.doesNotMatch(page.text, /prefers-color-scheme/);
  assert.match(policy, /sandbox/); assert.match(policy, /frame-ancestors 'self'/); assert.doesNotMatch(policy, /script-src/);
  assert.equal(settings().mailColors, "");
  assert.match(String((await admin.get(PAGE)).headers["content-security-policy"]), /frame-ancestors 'none'/);
});

test("Only text, and a test right after saving", async () => {
  smtp.inbox = [];
  await save({ act: "test" }); assert.equal(smtp.inbox.length, 1); assert.match(smtp.inbox[0].html, /Hello Boss,/);
  await save({ mailFormat: "text", mailFooter: "Bye", act: "test" });
  assert.equal(smtp.inbox[1].html, ""); assert.match(smtp.inbox[1].text, /Bye\n$/);
  assert.match(format({ to: "a@b.example", subject: "S", text: "x" }), /Content-Type: text\/plain/);
});
