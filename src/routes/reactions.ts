/** Admin, Reactions: which ones there are, what they are called and in which order they stand. */
import { tr } from "../i18n.ts";
import { get, post, type Ctx, type Form } from "../http.ts";
import { html, raw } from "../html.ts";
import { db } from "../db.ts";
import { logAction, reactions, type Reaction } from "../forum.ts";
import { saveSettings } from "../settings.ts";
import { fmt } from "../util.ts";
import { problem } from "../views/layout.ts";
import { adminPage } from "./admin.ts";

const MAX = 20;
/** One sign people see as one, whatever it is made of. */
const isSign = (s: string) => s.length <= 16 && [...new Intl.Segmenter().segment(s)].length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s);
const uses = () => new Map(db.all("SELECT type, COUNT(*) n FROM reactions GROUP BY type").map((r) => [r.type as string, r.n as number]));

function page(c: Ctx, list: Reaction[] = reactions(), fresh = { icon: "", label: "" }, error = "") {
  const used = uses();
  return adminPage(c, "Reactions", html`${problem(error)}
    <form method="post" class="panel form"><h2>Reactions</h2><p>Members answer a post with them in one click. Whoever turned one off keeps those that were given: they stay below the posts, but nobody can choose them any more.</p>
      <div class="scroll"><table class="inputs"><thead><tr><th scope="col">Position</th><th scope="col">Sign</th><th scope="col">Name</th><th scope="col">On</th><th scope="col">Given</th><th scope="col">Remove</th></tr></thead><tbody>
      ${list.map((r, i) => html`<tr><td><input name="at-${r.key}" type="number" min="1" max="99" value="${i + 1}" aria-label="${tr`Position of ${tr(r.label)}`}"></td>
        <td><input name="icon-${r.key}" value="${r.icon}" maxlength="16" required aria-label="${tr`Sign of ${tr(r.label)}`}"></td>
        <td><input name="label-${r.key}" value="${tr(r.label)}" maxlength="24" required aria-label="${tr`Name of ${tr(r.label)}`}"></td>
        <td><input name="on-${r.key}" type="checkbox"${r.on && raw(" checked")} aria-label="${tr`Offer ${tr(r.label)}`}"></td><td>${fmt(used.get(r.key) ?? 0)}</td>
        <td>${used.has(r.key) ? html`<span class="hint">in use</span>` : html`<input name="gone-${r.key}" type="checkbox" aria-label="${tr`Remove ${tr(r.label)}`}">`}</td></tr>`)}
      ${list.length < MAX && html`<tr><td>New</td><td><input name="new-icon" value="${fresh.icon}" maxlength="16" placeholder="🎉" aria-label="Sign of the new reaction"></td><td><input name="new-label" value="${fresh.label}" maxlength="24" aria-label="Name of the new reaction"></td><td></td><td></td><td></td></tr>`}
      </tbody></table></div>
      <p class="hint">The sign is a single emoji. Each device draws it in its own way.</p><button class="btn">Save</button></form>`);
}

/** The address of a reaction never changes, even if its name does. */
function keyFor(label: string, taken: string[]) {
  const base = label.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 20) || "reaction";
  let key = base;
  for (let i = 2; taken.includes(key); i++) key = base + i;
  return key;
}
function read(f: Form): { list: Reaction[]; fresh: { icon: string; label: string }; error: string } {
  const old = reactions(), used = uses(), fresh = { icon: f.str("new-icon", 16), label: f.str("new-label", 24) };
  const list = old.filter((r) => !f.has(`gone-${r.key}`) || used.has(r.key)).map((r, i) => {
    const label = f.str(`label-${r.key}`, 24);
    return { at: f.int(`at-${r.key}`) || 99, i, r: { key: r.key, icon: f.str(`icon-${r.key}`, 16), label: label === tr(r.label) ? r.label : label, on: f.has(`on-${r.key}`) } };
  }).sort((a, b) => a.at - b.at || a.i - b.i).map((x) => x.r);
  const added = fresh.icon || fresh.label ? [{ key: keyFor(fresh.label, [...old.map((r) => r.key), ...used.keys()]), ...fresh, on: true }] : [], all = [...list, ...added];
  const names = all.map((r) => tr(r.label).toLowerCase());
  const error = all.some((r) => !r.label) ? "Every reaction needs a name." : all.some((r) => !isSign(r.icon)) ? "Every reaction needs a single emoji as its sign."
    : new Set(names).size < names.length ? "Two reactions have the same name." : all.length > MAX ? "There can't be more than 20 reactions." : "";
  return { list: error ? list : all, fresh, error };
}

get("/admin/reactions", (c) => { c.needAdmin(); return c.html(page(c)); });
post("/admin/reactions", async (c) => {
  const me = c.needAdmin(), r = read(await c.form());
  if (r.error) return c.html(page(c, r.list, r.fresh, r.error), 422);
  saveSettings({ reactions: JSON.stringify(r.list) });
  logAction(me.id, "Reactions changed", r.list.filter((x) => x.on).map((x) => x.icon).join(" "), "/admin/reactions");
  return c.redirect("/admin/reactions", "Saved.");
});
