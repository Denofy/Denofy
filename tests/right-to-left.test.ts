/** Languages that are written from right to left. None comes with the forum yet, so one is put into the folder for own ones. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const own = mkdtempSync(join(tmpdir(), "denofy-own-"));
process.env.FORUM_OWN = own;
mkdirSync(join(own, "languages")); writeFileSync(join(own, "languages/ar.json"), JSON.stringify({ name: "العربية", words: { "Log in": "تسجيل الدخول" } }));
await import("./database.ts");
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { Browser, listen } from "./browser.ts";
const { server } = await import("../src/app.ts");
const { fromRight, inLanguage } = await import("../src/i18n.ts");
const { spoken } = await import("../src/html.ts");

const guest = new Browser(), PW = "a-long-test-password";
before(async () => { await listen(server); await new Browser().post("/setup", { username: "Boss", email: "boss@x.example", password: PW }); });
after(() => { server.close(); server.closeAllConnections(); rmSync(own, { recursive: true, force: true }); });

test("Which languages start on the right", () => {
  for (const x of ["ar", "he", "fa", "ur", "ar-EG", "ckb", "ku-Arab"]) assert.ok(fromRight(x), x);
  for (const x of ["en", "de", "fr", "es", "az", "ur-Latn", "arn", "art"]) assert.ok(!fromRight(x), x);
  assert.equal(String(inLanguage("ar", spoken)), 'lang="ar" dir="rtl"'); assert.equal(String(inLanguage("de", spoken)), 'lang="de"');
});

test("Every kind of page says so, and no other language does", async () => {
  await guest.post("/language", { language: "ar", back: "/" });
  for (const path of ["/", "/login", "/nothing-here", "/offline"]) { const { text } = await guest.get(path); assert.match(text, /<html lang="ar" dir="rtl"/, path); }
  assert.match((await guest.get("/login")).text, /تسجيل الدخول/);
  assert.match((await new Browser().get("/")).text, /<html lang="en" data-/);
});

test("Styles name no sides, so that they fit both directions", () => {
  for (const file of ["public/style.css", "extensions/plugin-page/public/page.css", "extensions/copy-code/public/copy.css"]) {
    const css = readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !l.includes('[dir="rtl"]') && !l.startsWith("pre, code")).join("\n");
    // The rounded edges of a phone stay where they are
    const found = [...css.matchAll(/(?<![\w-])(?:(?:margin|padding|border)-)?(?:left|right)(?:-\w+)?:[^;}]*|text-align: (?:left|right)|float: (?:left|right)/g)].map((m) => m[0]).filter((x) => !x.includes("safe-area-inset"));
    assert.deepEqual(found, [], `${file}: use inset-inline-start, margin-inline-end, text-align: start …`);
  }
});
