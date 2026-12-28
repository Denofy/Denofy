/** Choosing a language or light and dark, closing the notice about cookies, and the words for the script in the browser. */
import { readFileSync } from "node:fs";
import { get, notFound, post, safePath } from "../http.ts";
import { db } from "../db.ts";
import { languages, wordsOf } from "../i18n.ts";
import { isLook } from "../views/layout.ts";

const SCRIPTS = ["app", "card", "password", "rich", "signup", "suggest"];
/** Every text the scripts in the browser ask for. */
export const scriptTexts = [...new Set([...SCRIPTS.map((f) => readFileSync(new URL(`../../public/${f}.js`, import.meta.url), "utf8")).join("\n").matchAll(/\btr\("((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string))];

get("/words/:file", (c) => {
  const l = languages.get(c.params.file.replace(/\.js$/, ""));
  if (!l || !c.params.file.endsWith(".js")) throw notFound();
  const all = wordsOf(l.code) ?? {}, words = Object.fromEntries(scriptTexts.filter((t) => Object.hasOwn(all, t) && typeof all[t] === "string").map((t) => [t, all[t]]));
  return { status: 200, headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300" }, body: `window.words = ${JSON.stringify(words)};\n` };
});
post("/look", async (c) => {
  const f = await c.form(), look = f.str("look", 10);
  if (isLook(look)) {
    if (c.user) db.run("UPDATE users SET theme = ? WHERE id = ?", look, c.user.id);
    else c.setCookie("look", look, look === "auto" ? 0 : 365 * 86400);
  }
  return c.redirect(safePath(f.str("back", 1000)));
});
/** The notice about cookies was read. There is nothing to choose, because all of them are necessary. */
post("/cookies", async (c) => {
  const back = safePath((await c.form()).str("back", 1000));
  c.setCookie("cookies", "1", 365 * 86400);
  return c.redirect(back);
});
post("/language", async (c) => {
  const f = await c.form(), code = f.str("language", 10);
  if (languages.has(code)) {
    if (c.user) db.run("UPDATE users SET language = ? WHERE id = ?", code, c.user.id);
    else c.setCookie("lang", code, 365 * 86400);
  }
  return c.redirect(safePath(f.str("back", 1000)));
});
