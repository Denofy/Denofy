/** Parts of the pages for permissions: the frame with its tabs, the list of places, and one row per permission. */
import { NEVER, LABELS, isMod, isRight, standard, type Access, type AnyRight } from "../access.ts";
import { permissionsAt } from "../admin-menu.ts";
import * as AR from "../admin-rights.ts";
import { type Row } from "../db.ts";
import { type Ctx } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { tr } from "../i18n.ts";
import { adminPage } from "./admin.ts";

export const word = (v: number) => v > 0 ? tr("Yes") : v < 0 ? tr("Never") : tr("No");
export const labelOf = (r: AR.Name) => r === "minutes" ? tr("Own posts can be changed and deleted") : tr(LABELS[r]);
export const says = (v: number, bold = false): Raw => html`<span class="says ${v > 0 ? "yes" : v < 0 ? "never" : "no"}">${bold ? html`<b>${word(v)}</b>` : word(v)}</span>`;
/** From a form: "1" or a tick from before = yes, "0" = no, "-1" = never, empty = nothing of its own. */
export const chosenValue = (s: string): number | undefined => s === "" ? undefined : s === "on" || Number(s) > 0 ? 1 : Number(s) < 0 ? NEVER : 0;
/** With all forums above it, so that two forums with the same name can be told apart. */
export const path = (c: Ctx, n: Row): string => { const up = n.parent_id && c.access.nodes.get(n.parent_id); return up ? `${path(c, up)} / ${n.title}` : n.title; };

/* ---------- One permission ---------- */

/** What counts in a place as long as nothing is set there, and where that comes from. */
export interface Falls { value: number; from: string; /** Where to look at it or change it. */ href?: string; /** It follows “Moderate” in the same list. */ follows?: true }
export function fallsTo(a: Access, g: Row, r: AnyRight, place: number): Falls {
  const key = String(g.id), hit = place ? a.find(key, r, place, true) : undefined;
  const name = (at: number) => a.nodes.get(at)!.title, href = hit && `${permissionsAt(hit.place, key)}#p-${r}`;
  if (hit && hit.value < 0) return { value: hit.value, from: hit.place ? tr`set in “${name(hit.place)}”, can only be changed there` : tr("set for everywhere, can only be changed there"), href };
  if (hit) return { value: hit.value, from: hit.place ? tr`as in “${name(hit.place)}”` : tr("as everywhere"), href };
  if (isMod(r) && r !== "erase") return { value: a.find(key, "moderate", place)?.value ?? (standard(g, "moderate") ? 1 : 0), from: tr("follows “Moderate”"), follows: true };
  return { value: standard(g, r) ? 1 : 0, from: tr("standard") };
}

interface Choice { name: string; right: AnyRight; now: number | undefined; falls: Falls; mayYes: boolean; person?: boolean; /** In a forum. Elsewhere a forum can still allow what is missing. */ forum?: boolean }
/** One line: the permission, what counts now, and the choices as buttons. A single member has no plain “No”, because it would change nothing. */
export function line({ name, right, now, falls, mayYes, person, forum }: Choice): Raw {
  const from = falls.href ? html`<a href="${falls.href}">${falls.from}</a>` : falls.from;
  const choices: [string, string][] = [["", tr("Not set")], ["1", tr("Yes")], ...(person ? [] : [["0", tr("No")] as [string, string]]), ["-1", tr("Never")]];
  // Whoever can't read a forum can't write or moderate there either. The style sheet shows that, so that it is right while choosing
  return html`<div class="perm${falls.value < 0 && " stuck"}" role="radiogroup" aria-labelledby="p-${right}" aria-describedby="w-${right}" data-right="${right}" data-falls="${falls.value}"${falls.follows && raw(" data-follows")}><div class="perm-text"><b class="perm-name" id="p-${right}">${labelOf(right)}</b>
    <span class="perm-why" id="w-${right}"><span class="falls">${says(falls.value)} · ${from}</span><span class="fixed">${tr("set here")} <span class="else">(${tr("otherwise")} ${says(falls.value)} · ${from})</span></span>${(isRight(right) && right !== "view" || isMod(right)) && html`<span class="unread">${forum ? tr("Doesn't count without “Read”") : tr("Only counts in forums that allow “Read”")}</span>`}</span></div>
    <div class="seg">${choices.map(([v, l]) => html`<label><input type="radio" name="${name}" value="${v}"${v === String(now ?? "") && raw(" checked")}${v === "1" && !((now ?? 0) > 0) && !mayYes && raw(" disabled")}><span>${l}</span></label>`)}</div></div>`;
}
/** A part of the list. The first one is always open, the others if something in them is different from usual. */
export const part = (title: string, open: boolean, set: number, body: Raw, key = ""): Raw => html`<details class="panel fold perms-part"${key && raw(` data-part="${key}"`)}${open && raw(" open")}><summary><b>${title}</b>${set > 0 && html` <span class="tag">${tr`${set} set here`}</span>`}</summary><div class="perm-list">${body}</div></details>`;

/* ---------- The frame ---------- */

/** What lies directly in a category or forum, as far as somebody can see it. */
const inside = (c: Ctx, parent: number | null): Row[] => [...c.access.nodes.values()].filter((n) => n.parent_id === parent && (n.type === "category" || c.access.can("view", n.id)));
/** All places in the order of the forum, with how deep they lie. */
export const placesOf = (c: Ctx, parent: number | null = null, deep = 0): { n: Row; deep: number }[] => inside(c, parent).flatMap((n) => [{ n, deep }, ...placesOf(c, n.id, deep + 1)]);

export type Tab = "set" | "overview" | "check" | "copy";
interface Frame { tab: Tab; place?: number; who?: string; body: Raw; /** Without the places at the left. */ wide?: boolean; /** Which places have something of their own. */ marked?: ReadonlySet<number> }
/** All pages for permissions look the same: the tabs at the top and, where it matters, the places at the left. */
export function permissionsPage(c: Ctx, { tab, place, who = "2", body, marked, wide }: Frame): Raw {
  const node = place ? c.access.nodes.get(place) : undefined, forum = node?.type === "forum";
  const tabs: [Tab, string, string][] = [["set", tr("Set"), permissionsAt(place ?? 0, who)], ["overview", tr("Compare"), `/admin/permissions/overview?place=${place ?? 0}&who=${who}`],
    ["check", tr("Check a member"), `/admin/permissions/check${forum ? `?forum=${place}` : ""}`], ...(c.access.mayAdmin(["forums"]) ? [["copy", tr("Copy"), `/admin/permissions/copy${forum ? `?from=${place}` : ""}`] as [Tab, string, string]] : [])];
  const to = (id: number) => tab === "set" ? permissionsAt(id, who) : `/admin/permissions/overview?place=${id}&who=${who}`;
  const link = (id: number, title: string) => html`<a href="${to(id)}"${id === place && raw(' aria-current="page"')}><span>${title}</span>${marked?.has(id) && html`<i class="dot" title="${tr("Something is set here")}"></i><span class="sr">${tr("Something is set here")}</span>`}</a>`;
  const below = (parent: number | null): Raw => { const list = inside(c, parent); return list.length ? html`<ul>${list.map((n) => html`<li${n.type === "category" && raw(' class="cat"')}>${link(n.id, n.title)}${below(n.id)}</li>`)}</ul>` : html``; };
  const tree = html`<ul><li class="cat">${link(0, tr("Everywhere"))}</li></ul>${below(null)}`;
  return adminPage(c, tr("Permissions"), html`<nav class="tabs" aria-label="Permissions">${tabs.map(([key, label, href]) => html`<a href="${href}"${key === tab && raw(' aria-current="page"')}>${label}</a>`)}</nav>
    ${place === undefined || wide ? body : html`<div class="perms"><div class="perms-cols"><nav class="places panel" aria-label="Where">${tree}</nav>
      <details class="places-fold panel"><summary>${tr("Where")}: <b>${node ? path(c, node) : tr("Everywhere")}</b></summary><nav class="places" aria-label="Where">${tree}</nav></details>
      <div class="perms-main">${body}</div></div></div>`}`);
}
export const forGuests = (r: AnyRight) => r === "view" || r === "download";
