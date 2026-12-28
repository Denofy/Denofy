/** Administration: everything about permissions. One page to set them for groups and single members in any place, and tabs to compare, check and copy. */
import { ADMIN, Access, FINE, GUEST, LABELS, MEMBER, MOD, RIGHTS, TEAM, defaultRights, isGeneral, isMod, isRight, isTeam, standard, type AnyRight, type Right } from "../access.ts";
import { AREAS, isArea, permissionsAt, type Area } from "../admin-menu.ts";
import * as AR from "../admin-rights.ts";
import { db, type Row } from "../db.ts";
import { explain, type Answer } from "../explain.ts";
import { logAction, lookupUser } from "../forum.ts";
import { forbidden, get, HttpError, notFound, post, type Ctx, type Form } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { tr } from "../i18n.ts";
import { duration } from "../posting.ts";
import { plural } from "../util.ts";
import { saveBar, tabs } from "../views/admin.ts";
import { field, problem, select, userLink } from "../views/layout.ts";
import { chosenValue, fallsTo, forGuests, labelOf, line, part, path, permissionsPage, placesOf, says, word, type Falls } from "../views/rights.ts";
import { forumOf } from "./admin.ts";

const BASE = Object.keys(RIGHTS) as Right[], WRITING: AnyRight[] = ["view", "topic", "reply"];
const TIMES = [0, 5, 15, 60, 1440, 10080, 43200];
const time = (n: number) => n === 0 ? tr("Always") : n % 1440 === 0 ? plural(n / 1440, "day", "days") : duration(n);

/* ---------- Reading the form ---------- */

type Change1 = [AR.Name, number | undefined];
/** What was changed for one group and place. `undefined` = nothing of its own. Whether it may be given is decided when it is stored, see guarded(). */
function readRights(f: Form, groupId: number, place: number, prefix = ""): Change1[] {
  const before = AR.valuesOf(groupId, place), out: Change1[] = [];
  for (const name of [...AR.namesFor(place), "minutes" as const]) {
    if (!f.has(prefix + name)) continue;
    const given = f.str(prefix + name), value = name !== "minutes" ? chosenValue(given) : given === "" || !Number.isFinite(Number(given)) ? undefined : Math.min(Math.max(0, Math.trunc(Number(given))), 525600);
    if (value !== before[name]) out.push([name, value]);
  }
  return out;
}
/** For the log, which is written in English. */
const describe = ([name, v]: Change1) => `${name === "minutes" ? "time for changes" : name}: ${v === undefined ? "standard" : name === "minutes" ? (v || "always") : v > 0 ? "yes" : v < 0 ? "never" : "no"}`;
const count = (now: AR.Values, names: readonly string[]) => names.filter((x) => now[x as AR.Name] !== undefined).length;

/* ---------- Setting: where, who, and one list ---------- */

const nodeOr404 = (c: Ctx, id = c.id): Row => { const n = forumOf(c, id); if (!n) throw notFound(); return n; };
/** 0 = everywhere. Unknown places and those a limited administrator can't see count as not there. */
const placeOf = (c: Ctx, s: string): number => { const id = Number(s) || 0; return id ? nodeOr404(c, id).id : 0; };
const settable = (): Row[] => db.all("SELECT * FROM groups WHERE is_admin = 0 ORDER BY id");
const nameOf = (c: Ctx, place: number) => place ? c.access.nodes.get(place)!.title : tr("Everywhere");
const said = (list: [AnyRight, number][]) => list.sort(([a], [b]) => AR.ALL.indexOf(a) - AR.ALL.indexOf(b)).map(([r, v]) => `${labelOf(r)}: ${word(v)}`).join(" · ");
/** The explanation for one right, or for all of them if `right` is empty. */
const checkOf = (name: string, forum: number, right = "") => `/admin/permissions/check?${new URLSearchParams({ name, forum: String(forum), right })}`;
/** Works in the browser, so it stays hidden without scripts. */
const finder = () => html`<div class="perm-find" hidden><input type="search" placeholder="Find a permission" aria-label="Find a permission" autocomplete="off"><p class="empty panel" role="status" hidden>No permission has this in its name.</p></div>`;
const isFull = (u: Row) => !!db.get("SELECT 1 FROM groups WHERE id = ? AND is_admin = 1", u.group_id);

/** The groups, and at the end the single members. */
function people(c: Ctx, place: number, who: string): Raw {
  const some = AR.exceptionsAt(place).length, tab = (to: string | number, label: string, n: number) => html`<a href="${permissionsAt(place, to)}"${(String(to) === who || (to === "members" && who.startsWith("u"))) && raw(' aria-current="true"')}>${label}${n > 0 && html` <span class="n" title="${tr`${n} set here`}">${n}<span class="sr"> ${tr("set here")}</span></span>`}</a>`;
  return html`<nav class="who" aria-label="Who">${settable().map((g) => tab(g.id, tr(g.name), count(AR.valuesOf(g.id, place), g.id === GUEST ? ["view"] : [...AR.namesFor(place), "minutes"])))}${tab("members", tr("Single members"), some)}</nav>`;
}
const help = (person: boolean) => html`<details class="perm-help"><summary>What do the choices mean?</summary><dl>
  <div><dt>Not set</dt><dd>${person ? tr("The groups of the member decide.") : tr("What counts further up decides. Every line says what that is.")}</dd></div>
  <div><dt>Yes</dt><dd>Allowed, also for people who are in this group in addition to another one.</dd></div>
  ${!person && html`<div><dt>No</dt><dd>Not allowed by this group. Another group can still allow it.</dd></div>`}
  <div><dt>Never</dt><dd>Beats every “Yes”, no matter where it comes from. Only full administrators aren't held back.</dd></div></dl></details>`;
/** Where a place stands: whether it follows the one above it. */
function standing(c: Ctx, n: Row | undefined, who: string): Raw {
  if (!n) return html`<p class="perm-note">This counts in all forums, as long as a category or forum says nothing else.</p>`;
  const up = n.parent_id ? c.access.nodes.get(n.parent_id) : undefined;
  if (n.type === "category") { const inside = within(c, n.id), apart = inside.filter((x) => !c.access.way(x.id).includes(n.id));
    if (!inside.length) return html`<p class="perm-note">There are no forums in this category yet.</p>`;
    if (!apart.length) return html`<p class="perm-note">This counts in all forums of this category, as long as they say nothing else.</p>`;
    return html`<form method="post" action="/admin/forums/${n.id}/follow" class="note perm-apart" data-confirm="Let these forums follow what is above them? What is set in them stays."><input type="hidden" name="who" value="${who}">
      <p><b>${apart.length === inside.length ? tr("No forum follows this category, so what you set here doesn't count anywhere yet.") : tr`${apart.length} of ${inside.length} forums don't follow this category. What you set here doesn't count in them:`}</b></p>
      <p>${apart.map((x, i) => html`${i > 0 && ", "}<a href="${permissionsAt(x.id, who)}">${x.title}</a>`)}</p>${c.access.mayAdmin(["forums"]) && html`<button class="btn quiet small" name="to" value="1">Let all follow</button>`}</form>`; }
  if (!up) return html``;
  return html`<form method="post" action="/admin/forums/${n.id}/follow" class="perm-note"><input type="hidden" name="who" value="${who}"><span>${n.inherit ? tr`What isn't set here follows “${up.title}”.` : tr`This forum doesn't follow “${up.title}”. What isn't set here is as everywhere.`}</span>
    ${c.access.mayAdmin(["forums"]) && html`<button class="btn quiet small" name="to" value="${n.inherit ? 0 : 1}">${n.inherit ? tr("Stop following") : tr`Follow “${up.title}”`}</button>`}</form>`;
}
/** All forums in a category, also those in other forums. */
const within = (c: Ctx, top: number): Row[] => placesOf(c, top).map((x) => x.n).filter((x) => x.type === "forum");

/** The parts of the list with their lines. `usual` says for a group what is standard, so that only what differs opens a part. */
function parts(place: number, now: AR.Values, falls: (r: AnyRight) => Falls, one: (r: AnyRight) => Raw, extra: Raw, team: boolean): Raw {
  const differs = (names: AnyRight[]) => names.some((r) => now[r] !== undefined && now[r] !== falls(r).value), some = (names: AnyRight[]) => html`${names.map(one)}`, fine = AR.fineNames(place), mod: AnyRight[] = ["moderate", ...AR.modNames];
  return html`${part(tr("Reading and writing"), true, count(now, WRITING), some(WRITING), "write")}
    ${part(tr("Own posts, polls and files"), differs(fine) || now.minutes !== undefined, count(now, [...fine, "minutes"]), html`${some(fine)}${extra}`, "own")}
    ${part(tr("Moderating"), team || differs(mod), count(now, mod), html`${one("moderate")}<p class="perm-sub">The single parts of “Moderate”. They follow it until something else is set.</p>${some(AR.modNames)}`, "mod")}
    ${!place && part(tr("Work of the team"), team || differs(AR.teamNames), count(now, AR.teamNames), html`<p class="perm-sub">This doesn't belong to a forum. Team groups have it as long as nothing else is set.</p>${some(AR.teamNames)}`, "team")}`;
}
const minutesLine = (name: string, now: number | undefined, nothing: string) => html`<div class="perm"><div class="perm-text"><label class="perm-name" for="f-minutes">${labelOf("minutes")}</label></div><select id="f-minutes" name="${name}">${[["", nothing] as [string, string], ...[...new Set([...TIMES, ...(now === undefined ? [] : [now])])].sort((a, b) => a - b).map((n): [string, string] => [String(n), n ? tr`For ${time(n)}` : tr("Always")])].map(([v, l]) => html`<option value="${v}"${v === String(now ?? "") && raw(" selected")}>${l}</option>`)}</select></div>`;

function setPage(c: Ctx, place: number, who: string, body: Raw, error = ""): Raw {
  const marked = new Set<number>((who === "members" ? db.all("SELECT DISTINCT COALESCE(node_id, 0) n FROM member_rights") : who.startsWith("u") ? db.all("SELECT DISTINCT COALESCE(node_id, 0) n FROM member_rights WHERE user_id = ?", Number(who.slice(1)))
    : db.all(`SELECT node_id n FROM permissions WHERE group_id = ?1 UNION SELECT COALESCE(node_id, 0) FROM fine_rights WHERE group_id = ?1 AND ?1 <> ${GUEST}`, Number(who))).map((r) => r.n as number));
  return permissionsPage(c, { tab: "set", place, who, marked, body: html`${people(c, place, who)}${problem(error)}${body}` });
}
function groupPart(c: Ctx, g: Row, place: number, error = ""): Raw {
  const n = place ? c.access.nodes.get(place) : undefined, a = AR.nobodyIn(g), now = AR.valuesOf(g.id, place), pre = place ? `${g.id}-` : "", guest = g.id === GUEST, may = c.access.mayAdmin([place ? "forums" : "members"]) && !(guest && !place);
  const falls = (r: AnyRight) => fallsTo(a, g, r, place), one = (r: AnyRight) => line({ name: `${pre}${r}`, right: r, now: now[r], falls: falls(r), mayYes: AR.holds(c.access, r, place), forum: n?.type === "forum" });
  const up = n?.type === "forum" && n.parent_id ? c.access.nodes.get(n.parent_id) : undefined, hidden = up?.type === "forum" && !a.can("view", up.id) ? up : undefined;
  const all = place ? a.find(String(g.id), "minutes", place, true)?.value ?? AR.editMinutes() : AR.editMinutes(), mine = AR.areasOf(g);
  const minutes = minutesLine(`${pre}minutes`, now.minutes, place ? tr`Not set: ${time(all)}` : tr`Not set: ${time(all)}, as in the settings`), own = settable().some((x) => count(AR.valuesOf(x.id, place), [...AR.namesFor(place), "minutes"]));
  return setPage(c, place, String(g.id), html`<h2>${n ? tr`${tr(g.name)} in “${n.title}”` : tr`${tr(g.name)} everywhere`}</h2>${standing(c, n, String(g.id))}
    ${hidden && html`<p class="note">${tr`This group can't read “${hidden.title}”, where this forum lies. So nothing here counts for it until that changes.`} <a href="${permissionsAt(hidden.id, g.id)}#p-view">${tr`Open “${hidden.title}”`}</a></p>`}
    ${(g.joining === "open" || g.joining === "auto") && html`<p class="note">People can join this group on their own, so a “Yes” for moderating or for the team doesn't count here.</p>`}
    ${guest && !place ? html`<p class="note">Guests can read all forums that aren't set up differently. Choose a forum or category to change that.</p>` : html`${!may && html`<p class="note">${place ? tr("You can look at this, but only administrators of forums can change it.") : tr("You can look at this, but only administrators of members can change it.")}</p>`}
    ${!guest && finder()}<form method="post" action="${place ? `/admin/forums/${place}/rights` : `/admin/groups/${g.id}/rights`}" class="perms-form" data-guard><input type="hidden" name="who" value="${g.id}"><fieldset class="plain"${!may && raw(" disabled")}>
      ${guest ? part(tr("Reading and writing"), true, count(now, ["view"]), html`${one("view")}<p class="perm-sub">Visitors who aren't logged in can only read.</p>`) : parts(place, now, falls, one, minutes, !place && !!g.is_staff)}
      ${!place && g.id !== MEMBER && c.access.isAdmin && part(tr("Administration"), mine.length > 0, 0, html`<p class="perm-sub">People whose main group this is become limited administrators: they can open the chosen areas and nothing else. They can't give anybody more than they have themselves, and can't touch full administrators.</p>
        <fieldset class="areas"><legend class="sr">Areas</legend>${(Object.keys(AREAS) as Area[]).map((k) => html`<label class="check"><input type="checkbox" name="area" id="area-${k}" value="${k}"${mine.includes(k) && raw(" checked")}> <span><b>${tr(AREAS[k][0])}</b><br><small>${tr(AREAS[k][1])}</small></span></label>`)}</fieldset><input type="hidden" name="areas" value="1">
        <p class="hint">Logins, webhooks, extensions, backups and maintenance stay with full administrators, because they lead to everything else.</p>`)}</fieldset>
      ${help(false)}${may && saveBar(tr("Save permissions"))}</form>`}
    ${!!place && may && html`<details class="perm-help perm-clear"><summary>Start over here</summary><form method="post" action="/admin/forums/${place}/plain" class="panel form"${own && raw(` data-confirm="${tr("Remove all permissions of groups that are set here?")}"`)}><input type="hidden" name="who" value="${g.id}">
      <p>Removes what is set here for all groups and starts with one of these. Exceptions for members stay.</p>${select(tr("Who can use it"), "access", Object.entries(AR.STARTS).map(([k, l]): [string, string] => [k, tr(l)]), "")}<button class="btn quiet">Start over</button></form></details>`}`, error);
}
/** Who has exceptions in this place, also from further up, and a form for more. */
function membersPart(c: Ctx, place: number, error = ""): Raw {
  const n = place ? c.access.nodes.get(place) : undefined, deep = c.access.mayAdmin(["members"]), may = place ? c.access.mayAdmin(["forums"]) : deep;
  const here = place ? [...c.access.way(place).filter((x) => x && forumOf(c, x)), 0] : [0], list = here.flatMap((at) => AR.exceptionsAt(at).map((p) => ({ ...p, at })));
  return setPage(c, place, "members", html`<h2>${n ? tr`Single members in “${n.title}”` : tr`Single members everywhere`}</h2><p class="perm-note">For exceptions beyond the groups, for example somebody who moderates only one forum.</p>
    ${list.length ? html`<ul class="people one panel">${list.map((p) => html`<li><p>${userLink(p.id, p.username)}<span>${p.at !== place && html`${nameOf(c, p.at)} · `}${said(p.list)}</span></p><div class="row push">${deep && html`<a class="btn quiet small" href="${permissionsAt(p.at, `u${p.id}`)}">Change<span class="sr"> ${p.username}</span></a>`}
      ${p.at === place && !!place && may && html`<form method="post" action="/admin/forums/${place}/members"><input type="hidden" name="user" value="${p.id}"><button class="btn quiet small" name="do" value="remove">Remove<span class="sr"> ${p.username}</span></button></form>`}</div></li>`)}</ul>` : html`<p class="empty panel">No exceptions here.</p>`}
    ${may && (place ? html`<form method="post" action="/admin/forums/${place}/members" class="panel form"><h3>Add a member</h3>${field({ label: tr("Name"), name: "name", id: "f-member", attrs: 'required maxlength="60" autocomplete="off" data-member' })}
      ${select(tr("What this member gets here"), "do", [["moderate", tr("Moderate")], ["write", tr("Read and write")], ["silent", tr("Never write")], ["out", tr("Never read")], ...(deep ? [["own", tr("Choose every permission myself")] as [string, string]] : [])], "moderate")}<button class="btn">Add</button></form>`
    : html`<form action="/admin/permissions" class="panel form"><h3>Add a member</h3><input type="hidden" name="place" value="0">${field({ label: tr("Name"), name: "member", id: "f-member", attrs: 'required maxlength="60" autocomplete="off" data-member' })}<button class="btn">Choose permissions</button></form>`)}`, error);
}
function memberPart(c: Ctx, u: Row, place: number): Raw {
  const n = place ? c.access.nodes.get(place) : undefined, a = new Access(u), now = AR.exceptionsOf(u.id, place), full = isFull(u), may = AR.mayChangeMember(c.access, u) && !full && (u.id !== c.user!.id || c.access.isAdmin);
  const why = (r: string) => n?.type === "forum" ? checkOf(u.username, place, r) : undefined;
  /** Without an exception here: what the groups and exceptions from further up say. */
  const falls = (r: AnyRight): Falls => { const up = place ? a.find("me", r, place, true) : undefined, d = a.weigh(r, place); return up && !d.reasons.some((x) => x.code === "group" && x.group && x.never) ? { value: up.value, from: up.place ? tr`as in “${nameOf(c, up.place)}”` : tr("as everywhere"), href: `${permissionsAt(up.place, `u${u.id}`)}#p-${r}` } : { value: d.yes ? 1 : d.reasons.some((x) => x.code === "group" && x.group && x.never) ? -1 : 0, from: tr("from the groups"), href: why(r) }; };
  const one = (r: AnyRight) => line({ name: r, right: r, now: now[r], falls: falls(r), mayYes: AR.holds(c.access, r, place), person: true, forum: n?.type === "forum" });
  return setPage(c, place, `u${u.id}`, html`<p class="up-link"><a href="${permissionsAt(place, "members")}">Single members</a></p><h2>${n ? tr`${u.username} in “${n.title}”` : tr`${u.username} everywhere`}</h2>
    <p class="perm-note"><span>${tr`Main group: ${tr(a.group.name)}.`} ${tr("Set only what should be different for this member.")}</span> <a href="/admin/members/${u.id}">Manage<span class="sr"> ${u.username}</span></a>${n?.type === "forum" && html` <a href="${why("")}">See everything that counts</a>`}</p>
    ${full ? html`<p class="note">Full administrators can always do everything.</p>` : html`${!may && html`<p class="note">You can't change the permissions of this account.</p>`}
    ${finder()}<form method="post" action="/admin/members/${u.id}/rights" class="perms-form" data-guard><input type="hidden" name="place" value="${place}"><fieldset class="plain"${!may && raw(" disabled")}>${parts(place, now, falls, one, html``, false)}</fieldset>${help(true)}${may && saveBar(tr("Save permissions"))}</form>`}`);
}
const missing = "There is no member with this name.";
get("/admin/permissions", (c) => {
  c.needAdmin();
  // Until 1.1 this was the address of the explanation
  if (c.url.searchParams.has("right") || c.url.searchParams.has("forum")) return c.redirect(`/admin/permissions/check${c.url.search}`);
  const place = placeOf(c, c.q("place")), who = c.q("who") || "2", deep = c.access.mayAdmin(["members"]);
  if (c.url.searchParams.has("member")) {
    const id = deep && lookupUser(c.q("member").slice(0, 60))?.id;
    return id ? c.redirect(permissionsAt(place, `u${id}`)) : c.html(membersPart(c, place, missing), 422);
  }
  if (who === "members") return c.html(membersPart(c, place));
  if (who.startsWith("u")) {
    if (!deep) throw forbidden();
    const u = db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", Number(who.slice(1)) || 0);
    if (!u) throw notFound();
    return c.html(memberPart(c, u, place));
  }
  const g = settable().find((x) => x.id === Number(who));
  if (!g) throw notFound("The permissions of this group can't be changed.");
  return c.html(groupPart(c, g, place));
});
/** Back to where somebody was. */
const back = (place: number, f: Form, usual: string | number = 2) => permissionsAt(place, /^(\d+|members|u\d+)$/.test(f.str("who")) ? f.str("who") : usual);

/* ---------- A group ---------- */

const groupOr404 = (c: Ctx): Row => { c.needAdmin(); const g = db.get("SELECT * FROM groups WHERE id = ?", c.id); if (!g || g.id === GUEST || g.id === ADMIN) throw notFound("The permissions of this group can't be changed."); return g; };
get("/admin/groups/:id/rights", (c) => c.redirect(permissionsAt(0, groupOr404(c).id)));
post("/admin/groups/:id/rights", async (c) => {
  const g = groupOr404(c), f = await c.form();
  AR.mustMayGive(c.access, g);
  const changes = readRights(f, g.id, 0), notes = changes.map(describe);
  let areas: string | undefined;
  if (f.has("areas") && g.id !== MEMBER) {
    if (!c.access.isAdmin) throw forbidden("Only full administrators decide who administers what.");
    areas = [...new Set(f.all("area").filter(isArea))].join(",");
    if (areas && !g.areas && !g.is_staff && (g.joining !== "closed" || db.get("SELECT 1 FROM user_groups WHERE group_id = ? LIMIT 1", g.id))) {
      return c.html(groupPart(c, g, 0, "People can join this group or are in it additionally. Limited administrators need a group of their own that is only given as a main group."), 422);
    }
    if (areas !== g.areas) notes.push(`administration: ${areas || "none"}`); else areas = undefined;
  }
  AR.guarded(c.access, () => {
    for (const [name, value] of changes) AR.setValue(g.id, 0, name, value);
    if (areas !== undefined) db.run("UPDATE groups SET areas = ? WHERE id = ?", areas, g.id);
  });
  if (notes.length) logAction(c.user!.id, "Permissions of a group changed", `${g.name}: ${notes.join(", ")}`.slice(0, 500), permissionsAt(0, g.id));
  return c.redirect(permissionsAt(0, g.id), "Permissions saved.");
});


/* ---------- A forum or category ---------- */

get("/admin/forums/:id/rights", (c) => { c.needAdmin(); return c.redirect(permissionsAt(nodeOr404(c).id)); });
post("/admin/forums/:id/rights", async (c) => {
  c.needAdmin();
  // Guests can only be allowed to read
  const n = nodeOr404(c), f = await c.form(), all = settable().map((g) => ({ g, changes: readRights(f, g.id, n.id, `${g.id}-`).filter(([name]) => g.id !== GUEST || name === "view") })).filter((x) => x.changes.length);
  AR.guarded(c.access, () => { for (const { g, changes } of all) for (const [name, value] of changes) AR.setValue(g.id, n.id, name, value); });
  if (all.length) logAction(c.user!.id, "Permissions in a forum changed", `${n.title}: ${all.map((x) => `${x.g.name} (${x.changes.map(describe).join(", ")})`).join("; ")}`.slice(0, 500), permissionsAt(n.id));
  return c.redirect(back(n.id, f), "Permissions saved.");
});
post("/admin/forums/:id/follow", async (c) => {
  c.needAdmin();
  const n = nodeOr404(c), f = await c.form(), on = f.str("to") === "1" ? 1 : 0;
  if (n.type === "category" && on) {
    const list = within(c, n.id).filter((x) => !x.inherit);
    AR.guarded(c.access, () => { for (const x of list) db.run("UPDATE nodes SET inherit = 1 WHERE id = ?", x.id); });
    if (list.length) logAction(c.user!.id, "Permissions in a forum changed", `${list.map((x) => x.title).join(", ")}: follow what is above them`.slice(0, 500), permissionsAt(n.id));
    return c.redirect(back(n.id, f), "Permissions saved.");
  }
  if (n.type !== "forum" || !n.parent_id) throw new HttpError(422, "There is nothing above this that it could follow.");
  AR.guarded(c.access, () => db.run("UPDATE nodes SET inherit = ? WHERE id = ?", on, n.id));
  logAction(c.user!.id, "Permissions in a forum changed", `${n.title}: ${on ? "follows what is above it" : "stands on its own"}`, permissionsAt(n.id));
  return c.redirect(back(n.id, f), "Permissions saved.");
});
post("/admin/forums/:id/plain", async (c) => {
  c.needAdmin();
  const n = nodeOr404(c), f = await c.form(), start = f.str("access");
  if (!Object.hasOwn(AR.STARTS, start)) throw new HttpError(422, "Choose who can use it.");
  AR.guarded(c.access, () => { AR.takeOver(n.id); AR.startWith(c.access, n.id, start); });
  logAction(c.user!.id, "Permissions in a forum changed", `${n.title}: started over${start ? ` (${start})` : ""}`, permissionsAt(n.id));
  return c.redirect(back(n.id, f), "Permissions saved.");
});

/* ---------- Exceptions for a member ---------- */

/** Checks everything about whose exceptions somebody may change. */
function mayExcept(c: Ctx, u: Row | undefined): Row {
  if (!u) throw new HttpError(422, missing);
  if (u.id === c.user!.id && !c.access.isAdmin) throw forbidden("You can't change your own permissions.");
  AR.mustMayChange(c.access, u);
  if (isFull(u)) throw new HttpError(422, "Full administrators can always do everything.");
  return u;
}
function storeExceptions(c: Ctx, u: Row, place: number, changes: [AnyRight, number | undefined][]) {
  if (!changes.length) return;
  AR.guarded(c.access, () => { for (const [name, value] of changes) AR.setException(u.id, place, name, value); });
  logAction(c.user!.id, "Exceptions of a member changed", `${u.username}, ${place ? c.access.nodes.get(place)!.title : "everywhere"}: ${changes.map(describe).join(", ")}`.slice(0, 500), permissionsAt(place, `u${u.id}`));
}
const PRESETS: Record<string, [AnyRight, number][]> = { moderate: [["view", 1], ["topic", 1], ["reply", 1], ["moderate", 1]], write: [["view", 1], ["topic", 1], ["reply", 1]], silent: [["topic", -1], ["reply", -1]], out: [["view", -1]] };
post("/admin/forums/:id/members", async (c) => {
  c.needAdmin();
  const n = nodeOr404(c), f = await c.form(), what = f.str("do"), u = mayExcept(c, db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", f.has("user") ? f.int("user") : lookupUser(f.str("name", 60))?.id ?? 0));
  if (what === "own") return c.redirect(permissionsAt(n.id, `u${u.id}`));
  const now = AR.exceptionsOf(u.id, n.id), next: AR.Values = what === "remove" ? {} : Object.hasOwn(PRESETS, what) ? { ...now, ...Object.fromEntries(PRESETS[what]) } : now;
  storeExceptions(c, u, n.id, AR.namesFor(n.id).filter((r) => now[r] !== next[r]).map((r) => [r, next[r]]));
  return c.redirect(permissionsAt(n.id, "members"), "Permissions saved.");
});

const memberOr404 = (c: Ctx): Row => { c.needAdmin(); const u = db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", c.id); if (!u) throw notFound(); return u; };
get("/admin/members/:id/rights", (c) => { const u = memberOr404(c); return c.redirect(permissionsAt(placeOf(c, c.q("place")), `u${u.id}`)); });
post("/admin/members/:id/rights", async (c) => {
  const u = mayExcept(c, memberOr404(c)), f = await c.form(), place = placeOf(c, f.str("place")), now = AR.exceptionsOf(u.id, place);
  // A plain no would say nothing, because the groups still say yes
  const changes = AR.namesFor(place).filter((r) => f.has(r)).map((r): [AnyRight, number | undefined] => [r, chosenValue(f.str(r)) || undefined]).filter(([r, v]) => v !== now[r]);
  storeExceptions(c, u, place, changes);
  return c.redirect(permissionsAt(place, `u${u.id}`), "Permissions saved.");
});


/* ---------- Everything at a glance ---------- */

get("/admin/permissions/overview", (c) => {
  c.needAdmin();
  const place = placeOf(c, c.q("place")), n = place ? c.access.nodes.get(place) : undefined, forum = n?.type === "forum";
  const groups = settable().map((g) => ({ g, a: AR.nobodyIn(g), own: AR.valuesOf(g.id, place) }));
  const parts: [string, AnyRight[]][] = [[tr("Reading and writing"), WRITING], [tr("Own posts, polls and files"), AR.fineNames(place)], [tr("Moderating"), ["moderate", ...AR.modNames]], ...(place ? [] : [[tr("Work of the team"), AR.teamNames] as [string, AnyRight[]]])];
  const answer = ({ g, a, own }: (typeof groups)[number], r: AnyRight): Raw => {
    if (g.id === GUEST && !forGuests(r)) return html`–`;
    const d = isTeam(r) || !forum ? a.weigh(r, place) : isRight(r) || isMod(r) ? a.decide(r, place) : a.decideFine(r, place);
    const v = d.yes ? 1 : d.reasons.some((x) => x.code === "group" && x.never) ? -1 : 0;
    const text = html`${says(v, own[r] !== undefined)}${own[r] !== undefined && html`<span class="sr"> (${tr("set here")})</span>`}`;
    return g.id === GUEST && r !== "view" ? text : html`<a href="${permissionsAt(place, g.id)}#p-${r}">${text}</a>`;
  };
  const who = groups.some(({ g }) => String(g.id) === c.q("who")) ? c.q("who") : "2", per = c.q("by") === "forum";
  const at = Math.min(Math.max(0, Number(c.q("part")) || 0), parts.length - 1) | 0, partAt = (i: number) => `/admin/permissions/overview?place=${place}&who=${who}&part=${i}`;
  const kinds = html`<nav class="who" aria-label="What to compare"><a href="/admin/permissions/overview?place=${place}&who=${who}"${!per && raw(' aria-current="true"')}>All groups in one place</a><a href="/admin/permissions/overview?by=forum&place=${place}&who=${who}"${per && raw(' aria-current="true"')}>One group in all forums</a></nav>`;
  if (per) {
    const { g, a } = groups.find((x) => String(x.g.id) === who)!, names: AnyRight[] = g.id === GUEST ? ["view"] : [...WRITING, "moderate"];
    const cell = (at: Row, r: AnyRight) => { const d = at.type === "forum" ? a.decide(r as Right, at.id) : a.weigh(r, at.id), own = AR.valuesOf(g.id, at.id)[r] !== undefined, v = d.yes ? 1 : d.reasons.some((x) => x.code === "group" && x.never) ? -1 : 0;
      return html`<a href="${permissionsAt(at.id, g.id)}#p-${r}">${says(v, own)}${own && html`<span class="sr"> (${tr("set here")})</span>`}</a>`; };
    return c.html(permissionsPage(c, { tab: "overview", place, who, wide: true, body: html`<div class="perms-main">${kinds}<h2>${tr`${tr(g.name)} in all forums`}</h2>
      <nav class="tabs" aria-label="Group">${groups.map((x) => html`<a href="/admin/permissions/overview?by=forum&place=${place}&who=${x.g.id}"${x.g.id === g.id && raw(' aria-current="page"')}>${tr(x.g.name)}</a>`)}</nav>
      <p class="perm-note">What people can do whose main group this is. Bold means that it is set exactly there. Click on an answer to change it.</p>
      <div class="panel scroll"><table class="rights matrix by-place"><thead><tr><th>Forum</th>${names.map((r) => html`<th scope="col">${labelOf(r)}</th>`)}</tr></thead>
        <tbody>${placesOf(c).map(({ n: at, deep }) => html`<tr${at.type === "category" && raw(' class="cat"')}><th scope="row"><span class="deep-${Math.min(deep, 4)}">${at.title}</span></th>${names.map((r) => html`<td>${cell(at, r)}</td>`)}</tr>`)}</tbody></table></div></div>` }));
  }
  return c.html(permissionsPage(c, { tab: "overview", place, who, body: html`${kinds}<h2>${n ? tr`All groups in “${n.title}”` : tr("All groups everywhere")}</h2><p class="perm-note">What people can do whose main group this is. Bold means that it is set exactly here. Click on an answer to change it.</p>
    ${tabs(tr("What to compare"), parts.map(([title], i) => [partAt(i), title]), partAt(at))}${[parts[at]].map(([title, names]) => html`<h3 class="sr">${title}</h3><div class="panel scroll"><table class="rights matrix"><thead><tr><th>Permission</th>${groups.map(({ g }) => html`<th scope="col"><a href="${permissionsAt(place, g.id)}">${tr(g.name)}</a></th>`)}</tr></thead>
      <tbody>${names.map((r) => html`<tr><th scope="row">${labelOf(r)}</th>${groups.map((x) => html`<td>${answer(x, r)}</td>`)}</tr>`)}</tbody></table></div>`)}
    <p class="hint">Full administrators can always do everything. ${!place && tr("Forums can be set up differently, so choose one to see what counts there.")}</p>` }));
});

/* ---------- Copying ---------- */

interface Change { group: Row; right: AR.Name; before: number | undefined; after: number | undefined; refused: boolean }
/** What would change in one forum. The same list is shown and then carried out. */
function changesFor(c: Ctx, from: number, to: number): Change[] {
  const out: Change[] = [];
  for (const group of db.all("SELECT * FROM groups WHERE is_admin = 0 ORDER BY id")) {
    const a = AR.nobodyIn(group), key = String(group.id);
    for (const r of [...BASE, ...AR.fineNames(to), ...AR.modNames, "minutes" as const]) {
      const x = a.find(key, r, from)?.value, y = a.find(key, r, to)?.value, above = a.find(key, r, to, true)?.value;
      if (x === y || (r !== "minutes" && above !== undefined && above < 0)) continue;
      if (isRight(r)) { const usual = defaultRights(group)[r] ? 1 : 0; if ((x ?? usual) === (y ?? usual)) continue; }
      // Nothing set there means the standard. If something further up would step in here, it has to be said
      const after = x ?? (above === undefined ? undefined : r === "minutes" ? AR.editMinutes() : isMod(r) ? (a.find(key, "moderate", from)?.value ?? (standard(group, r) ? 1 : 0)) : standard(group, r) ? 1 : 0);
      if (after === y) continue;
      out.push({ group, right: r, before: y, after, refused: !c.access.isAdmin && (r === "minutes" ? AR.longer(after ?? AR.editMinutes(), c.access.minutes(to)) : ((after ?? 0) > 0 || (y ?? 0) < 0) && !AR.holds(c.access, r, to)) });
    }
  }
  return out;
}
const shown = (r: Change["right"], v: number | undefined) => v === undefined ? tr("Like everywhere") : r === "minutes" ? time(v) : word(v);
const forumList = (c: Ctx) => [...c.access.nodes.values()].filter((n) => n.type === "forum" && forumOf(c, n.id));
const chosen = (c: Ctx, from: number, to: number[]) => ({ source: forumList(c).find((n) => n.id === from), targets: forumList(c).filter((n) => to.includes(n.id) && n.id !== from) });

get("/admin/permissions/copy", (c) => {
  c.needAdmin();
  const all = forumList(c), { source, targets } = chosen(c, c.num("from"), c.url.searchParams.getAll("to").map(Number)), asked = c.url.searchParams.has("to") || c.q("look") === "1";
  const plans = source ? targets.map((n) => ({ n, list: changesFor(c, source.id, n.id) })) : [], some = plans.some((p) => p.list.some((x) => !x.refused));
  return c.html(permissionsPage(c, { tab: "copy", body: html`<h2>Copy permissions to other forums</h2><p>Takes the whole table of permissions of one forum, including the finer ones, over to others. You see what changes before anything happens.</p>
    ${asked && !plans.length && problem("Choose a forum to copy from and at least one other to copy to.")}
    ${plans.length > 0 && html`<h2>What will change</h2>${plans.map(({ n, list }) => html`<section class="panel form"><h3>${path(c, n)}</h3>${list.length ? html`<div class="scroll"><table><thead><tr><th>Group</th><th>Permission</th><th>Now</th><th>Afterwards</th></tr></thead><tbody>${list.map((x) =>
        html`<tr><td>${tr(x.group.name)}</td><td>${labelOf(x.right)}</td><td>${shown(x.right, x.before)}</td><td>${x.refused ? html`<span class="hint">Stays, because you don't have this permission yourself</span>` : html`<b>${shown(x.right, x.after)}</b>`}</td></tr>`)}</tbody></table></div>` : html`<p>Nothing, the permissions are the same already.</p>`}</section>`)}
      ${some && html`<form method="post" class="row"><input type="hidden" name="from" value="${source!.id}">${targets.map((n) => html`<input type="hidden" name="to" value="${n.id}">`)}<button class="btn">Copy now</button><a class="btn quiet" href="/admin/permissions/copy">Cancel</a></form>`}<h2>Choose differently</h2>`}
    ${all.length > 1 ? html`<form class="panel form" action="/admin/permissions/copy"><input type="hidden" name="look" value="1">${select(tr("Copy from"), "from", all.map((n): [number, string] => [n.id, path(c, n)]), source?.id ?? "")}
      <fieldset><legend>To these forums</legend>${all.map((n) => html`<label class="check"><input type="checkbox" name="to" id="to-${n.id}" value="${n.id}"${targets.includes(n) && raw(" checked")}> ${path(c, n)}</label>`)}</fieldset><button class="btn">Show what changes</button></form>` : html`<p class="empty panel">There is only one forum so far.</p>`}` }));
});
post("/admin/permissions/copy", async (c) => {
  c.needAdmin();
  const f = await c.form(), { source, targets } = chosen(c, f.int("from"), f.ints("to"));
  if (!source || !targets.length) throw new HttpError(422, "Choose a forum to copy from and at least one other to copy to.");
  AR.guarded(c.access, () => {
    for (const n of targets) for (const x of changesFor(c, source.id, n.id)) if (!x.refused) AR.setValue(x.group.id, n.id, x.right, x.after);
    logAction(c.user!.id, "Permissions copied", `${source.title} → ${targets.map((n) => n.title).join(", ")}`.slice(0, 500), `/admin/forums/${source.id}`);
  });
  return c.redirect("/admin/forums", tr`Permissions copied to ${plural(targets.length, "forum", "forums")}.`);
});

/* ---------- Explaining ---------- */

get("/admin/permissions/check", (c) => {
  c.needAdmin();
  const name = c.q("name").slice(0, 60), all = forumList(c), n = all.find((x) => x.id === Number(c.q("forum"))), right = c.q("right"), asked = c.url.searchParams.has("right");
  const u = name ? db.get("SELECT * FROM users WHERE id = ?", lookupUser(name)?.id ?? 0) : undefined, known = Object.hasOwn(LABELS, right), every = asked && right === "", general = isGeneral(right);
  const error = !asked ? "" : name && !u ? tr`No member named ${name}.` : !known && !every ? "Choose a permission." : !n && !general ? "Choose a forum." : "";
  const r = asked && !every && !error ? explain(u ?? null, n?.id ?? 0, right as AnyRight) : undefined, who = u?.username ?? tr("A guest");
  const lists: [string, AnyRight[]][] = [[tr("Reading and writing"), WRITING], [tr("Own posts, polls and files"), AR.fineNames(n?.id ?? 0)], [tr("Moderating"), ["moderate", ...AR.modNames]], [tr("Work of the team"), AR.teamNames]];
  const reasons = (list: Answer["why"]) => html`<ul class="why">${list.map((x) => html`<li${x.yes !== undefined && raw(` class="${x.yes ? "good" : "bad"}"`)}>${x.yes !== undefined && html`<span class="sr">${x.yes ? tr("Yes") : tr("No")}: </span>`}<span>${x.text}</span></li>`)}</ul>`;
  const what = known ? tr(LABELS[right as AnyRight]) : "";
  return c.html(permissionsPage(c, { tab: "check", body: html`<h2>What can this member do, and why?</h2><p>Choose a member and a forum. The answer comes from the same rules that decide in the forum.</p>${problem(error)}
    ${r && html`<section class="panel form answer ${r.yes ? "yes" : "no"}" role="status"><h2>${r.yes ? tr("Yes") : tr("No")}</h2><p><b>${who}</b> · ${what}${!general && html` · ${path(c, n!)}`}</p>
      ${reasons(r.why)}${n && html`<p><a href="${checkOf(u?.username ?? "", n.id)}">See everything that counts</a></p>`}</section>`}
    ${every && !error && html`<h2>${tr`${who} in “${n!.title}”`}</h2><p class="perm-note">Click on a permission to see why.</p>${lists.map(([title, names]) => { const all = names.map((x) => ({ x, r: explain(u ?? null, n!.id, x) })), yes = all.filter((y) => y.r.yes).length;
      return html`<details class="panel fold perms-part"${(names === WRITING || yes > 0) && raw(" open")}><summary><b>${title}</b> <span class="tag">${tr`${yes} of ${all.length}`}</span></summary><div class="perm-list">${all.map(({ x, r }) => html`<details class="perm-why-all"><summary><span class="perm-name">${labelOf(x)}</span>${says(r.yes ? 1 : 0)}</summary>${reasons(r.why)}</details>`)}</div></details>`; })}<h2>Check something else</h2>`}
    <form class="panel form" action="/admin/permissions/check">${field({ label: tr("Name of the member"), name: "name", value: name, hint: tr("Leave it empty for a guest."), attrs: 'maxlength="60" autocomplete="off" data-member' })}
      ${select(tr("Forum"), "forum", all.map((x): [number, string] => [x.id, path(c, x)]), n?.id ?? "")}
      <div class="field"><label for="f-right">Permission</label><select id="f-right" name="right"><option value="">Everything</option>${([[tr("Reading and writing"), RIGHTS], [tr("Own posts"), FINE], [tr("Moderating"), MOD], [tr("Work of the team"), TEAM]] as [string, Record<string, string>][]).map(([title, names]) =>
        html`<optgroup label="${title}">${Object.entries(names).map(([k, l]) => html`<option value="${k}"${k === right && raw(" selected")}>${tr(l)}</option>`)}</optgroup>`)}</select></div>
      <button class="btn">Check</button></form>` }));
});
