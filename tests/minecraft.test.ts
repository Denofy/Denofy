/** The extension that brings the Minecraft theme along. */
import "./database.ts";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { Browser, listen } from "./browser.ts";

const { server } = await import("../src/app.ts");
const E = await import("../src/extension.ts");
const T = await import("../src/themes.ts");
const S = await import("../src/style.ts");
const { missingIn } = await import("../src/texts.ts");

const ID = "minecraft-blocks", guest = new Browser(), admin = new Browser();
const css = async () => (await guest.get(/href="(\/style\.css[^"]*)"/.exec((await guest.get("/")).text)![1].replaceAll("&amp;", "&"))).text;

before(async () => {
  await listen(server);
  await admin.post("/setup", { username: "Boss", email: "boss@mail.example", password: "a-long-test-password" });
});
after(() => { server.close(); server.closeAllConnections(); });

test("The Minecraft theme comes with its extension, with all its files, and goes with it", async () => {
  assert.equal(T.hasTheme(ID), false);
  assert.equal((await admin.post("/admin/extensions/minecraft", { on: "1" })).status, 303);
  assert.ok(E.listExtensions().find((x) => x.id === "minecraft")!.official);
  assert.equal((await admin.post(`/admin/themes/${ID}`, { do: "use" })).status, 303);

  const files = new Set([...(await css()).matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]));
  assert.deepEqual([...files].map((f) => /^\/ext\/minecraft\/([\w.-]+)\?v=1\.\d+\.\d+$/.exec(f)?.[1]).sort(), readdirSync("extensions/minecraft/public").filter((f) => !f.startsWith("extras.")).sort(), "every file is used, with a version");
  for (const f of files) { const r = await guest.get(f); assert.equal(r.status, 200, f); assert.match(r.headers["content-type"], /^(image\/png|font\/woff2)$/); }

  assert.equal((await admin.post(`/admin/themes/${ID}`, { do: "use", variant: "red" })).status, 303);
  assert.match((await guest.get("/")).text, /data-accent="red"/);
  assert.ok((await css()).includes(T.theme(ID).variants.red.dark.bg!));

  // Switched off while in use: the forum gets the standard theme
  assert.equal((await admin.post("/admin/extensions/minecraft", { on: "0" })).status, 303);
  assert.equal(T.hasTheme(ID), false); assert.match((await guest.get("/")).text, /style\.css\?theme=modern/);
});

test("The Minecraft theme is easy to read in all its colours, and translated", async () => {
  assert.equal(await E.setEnabled("minecraft", true), "");
  const t = T.theme(ID);
  assert.equal(t.name, "Pixel Meadow");
  assert.deepEqual(Object.keys(t.variants), ["red", "violet"]);
  assert.deepEqual(S.weakSpots(t), []);
  for (const v of ["", "red", "violet"]) for (const scheme of ["light", "dark"] as const) assert.ok(S.contrast("#ffffff", S.dressed(t, v)[scheme].bar!) >= 4.5, `header ${v} ${scheme}`);
  for (const code of ["de", "fr", "es"]) assert.deepEqual(missingIn("minecraft", code), { missing: [], unused: [], broken: [] }, code);
});
