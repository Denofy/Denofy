/** Parts of the pages for permissions: how a setting is shown, chosen and read. */
import { NEVER, LABELS, isMod, standard, type Access, type AnyRight } from "../access.ts";
import * as AR from "../admin-rights.ts";
import { type Row } from "../db.ts";
import { type Ctx } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { tr } from "../i18n.ts";

export const word = (v: number) => v > 0 ? tr("Yes") : v < 0 ? tr("Never") : tr("No");
export const labelOf = (r: AR.Name) => r === "minutes" ? tr("Own posts can be changed and deleted") : tr(LABELS[r]);
/** From a form: "1" or a tick from before = yes, "0" = no, "-1" = never, empty = nothing of its own. */
export const chosenValue = (s: string): number | undefined => s === "" ? undefined : s === "on" || Number(s) > 0 ? 1 : Number(s) < 0 ? NEVER : 0;

/** What counts in this place as long as nothing is set there, in words. `n` can be a forum that doesn't exist yet. */
export function otherwise(a: Access, g: Row, r: AnyRight, n?: Row): string {
  const key = String(g.id), up = n && !n.id ? (n.inherit ?? 1) && n.parent_id || 0 : 0;
  const hit = !n ? undefined : n.id ? a.find(key, r, n.id, true) : a.find(key, r, up);
  if (hit) return hit.place ? tr`As in ${a.nodes.get(hit.place)!.title}: ${word(hit.value)}` : tr`Like everywhere: ${word(hit.value)}`;
  return isMod(r) && r !== "erase" ? tr("Like “Moderate”") : tr`Standard: ${word(standard(g, r) ? 1 : 0)}`;
}

const options = (now: number | undefined, nothing: string, blocked: boolean) => [["", nothing], ["1", tr("Yes")], ["0", tr("No")], ["-1", tr("Never")]].map(([v, l]) =>
  html`<option value="${v}"${v === String(now ?? "") && raw(" selected")}${v === "1" && blocked && raw(" disabled")}>${l}</option>`);
const asked = new WeakMap<Ctx, Map<number, Access>>();
/** One object per group and page, because every one of them reads all forums. */
function groupAccess(c: Ctx, g: Row): Access {
  const all = asked.get(c) ?? new Map<number, Access>();
  asked.set(c, all);
  if (!all.has(g.id)) all.set(g.id, AR.nobodyIn(g));
  return all.get(g.id)!;
}
/** The choice for one group and permission in a table. */
export const cell = (c: Ctx, g: Row, r: AnyRight, n: Row | undefined, now: number | undefined, name: string, label: string): Raw =>
  html`<select name="${name}" aria-label="${label}">${options(now, otherwise(groupAccess(c, g), g, r, n), !((now ?? 0) > 0) && !AR.holds(c.access, r, n ? n.id ?? -1 : 0))}</select>`;
/** The same with a label of its own, for the longer lists. */
export const choice = (c: Ctx, g: Row, r: AnyRight, n: Row | undefined, now: number | undefined, name: string): Raw =>
  html`<div class="field"><label for="f-${name}">${tr(LABELS[r])}</label><select id="f-${name}" name="${name}">${options(now, otherwise(groupAccess(c, g), g, r, n), !((now ?? 0) > 0) && !AR.holds(c.access, r, n?.id ?? 0))}</select></div>`;
/** For a single member: nothing, yes or never. A plain no would change nothing. */
export const exception = (c: Ctx, r: AnyRight, place: number, now: number | undefined): Raw =>
  html`<div class="field"><label for="f-${r}">${tr(LABELS[r])}</label><select id="f-${r}" name="${r}">${[["", tr("As the groups say")], ["1", tr("Yes")], ["-1", tr("Never")]].map(([v, l]) =>
    html`<option value="${v}"${v === String(now ?? "") && raw(" selected")}${v === "1" && !((now ?? 0) > 0) && !AR.holds(c.access, r, place) && raw(" disabled")}>${l}</option>`)}</select></div>`;
export const forGuests = (r: AnyRight) => r === "view" || r === "download";
