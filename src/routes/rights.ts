/** Administration: finer rights, exceptions for members, limited administrators, the overview, copying and explaining permissions. */
import { ADMIN, FINE, GUEST, LABELS, MEMBER, MOD, RIGHTS, TEAM, defaultRights, isMod, isRight, isTeam, standard, type AnyRight, type Right } from "../access.ts";
import { AREAS, isArea, type Area } from "../admin-menu.ts";
import * as AR from "../admin-rights.ts";
import { db, type Row } from "../db.ts";
import { explain } from "../explain.ts";
import { logAction, lookupUser } from "../forum.ts";
import { forbidden, get, HttpError, notFound, post, type Ctx, type Form } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import { tr } from "../i18n.ts";
import { duration } from "../posting.ts";
import { plural } from "../util.ts";
import { adminPage, saveBar } from "../views/admin.ts";
import { field, problem, select, userLink } from "../views/layout.ts";
import { choice, chosenValue, exception, forGuests, labelOf, word } from "../views/rights.ts";
import { forumOf } from "./admin.ts";

const BASE = Object.keys(RIGHTS) as Right[];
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
const fold = (title: string, open: boolean, set: number, body: Raw) => html`<details class="panel fold"${open && raw(" open")}><summary><b>${title}</b>${set > 0 && html` <span class="hint">${tr`${plural(set, "setting", "settings")} of its own`}</span>`}</summary><div class="form">${body}</div></details>`;
const count = (now: AR.Values, names: readonly string[]) => names.filter((x) => now[x as AR.Name] !== undefined).length;

/* ---------- A group ---------- */

const groupOr404 = (c: Ctx): Row => { c.needAdmin(); const g = db.get("SELECT * FROM groups WHERE id = ?", c.id); if (!g || g.id === GUEST || g.id === ADMIN) throw notFound("The permissions of this group can't be changed."); return g; };
function groupPage(c: Ctx, g: Row, error = ""): Raw {
  const now = AR.valuesOf(g.id), limited = g.id !== MEMBER, mine = AR.areasOf(g), list = (names: AnyRight[]) => html`<div class="pairs">${names.map((r) => choice(c, g, r, undefined, now[r], r))}</div>`;
  const loose = g.joining === "open" || g.joining === "auto";
  return adminPage(c, tr`Permissions of ${tr(g.name)}`, html`<p class="up-link"><a href="/admin/groups">All groups</a></p>${problem(error)}
    <form method="post"><section class="panel form"><h2>What members of this group can do</h2>
      <p>This counts everywhere, except in forums that are set up differently. “Standard” is what counts for people whose main group this is. For people who are in it additionally, only a “Yes” counts: it is added to what they already have.</p>
      <p>“Never” beats every “Yes” of other groups, forums and exceptions. Only full administrators aren't held back by it.${!g.is_staff && html` People can leave further groups on their own, so for a single person an exception on their account is safer.`}</p>
      <h3>In all forums</h3>${list(BASE)}<h3>With their own posts</h3><div class="pairs">${AR.fineNames(0).map((r) => choice(c, g, r, undefined, now[r], r))}
      ${minutesSelect("minutes", now.minutes, tr`As in the settings (${time(AR.editMinutes())})`)}</div></section>
    ${loose && html`<p class="note">People can join this group on their own, so a “Yes” for moderating or for the team doesn't count here.</p>`}
    ${fold(tr("Moderating forums"), !!g.is_staff, count(now, AR.modNames), html`<p>The single parts of “Moderate”. Without a setting they follow it. Deleting for good has to be allowed by name.</p>${list(AR.modNames)}`)}
    ${fold(tr("Work of the team"), !!g.is_staff, count(now, AR.teamNames), html`<p>These don't belong to a forum. Team groups have them as long as nothing else is set.</p>${list(AR.teamNames)}`)}
    ${limited && c.access.isAdmin && html`<section class="panel form"><h2>Administration</h2>
      <p>People whose main group this is become limited administrators: they can open the chosen areas and nothing else. They can't give anybody more than they have themselves, and can't touch full administrators.</p>
      <fieldset><legend>Areas</legend>${(Object.keys(AREAS) as Area[]).map((k) => html`<label class="check"><input type="checkbox" name="area" id="area-${k}" value="${k}"${mine.includes(k) && raw(" checked")}> <span><b>${tr(AREAS[k][0])}</b><br><small>${tr(AREAS[k][1])}</small></span></label>`)}</fieldset><input type="hidden" name="areas" value="1">
      <p class="hint">Logins, webhooks, extensions, backups and maintenance stay with full administrators, because they lead to everything else.</p></section>`}
    ${saveBar(tr("Save permissions"))}</form>`);
}
const minutesSelect = (name: string, now: number | undefined, nothing: string) => select(tr("Own posts can be changed and deleted"), name, [["", nothing], ...[...new Set([...TIMES, ...(now === undefined ? [] : [now])])].sort((a, b) => a - b).map((n): [number, string] => [n, n ? tr`For ${time(n)}` : tr("Always")])], now ?? "");
get("/admin/groups/:id/rights", (c) => c.html(groupPage(c, groupOr404(c))));
post("/admin/groups/:id/rights", async (c) => {
  const g = groupOr404(c), f = await c.form();
  AR.mustMayGive(c.access, g);
  const changes = readRights(f, g.id, 0), notes = changes.map(describe);
  let areas: string | undefined;
  if (f.has("areas") && g.id !== MEMBER) {
    if (!c.access.isAdmin) throw forbidden("Only full administrators decide who administers what.");
    areas = [...new Set(f.all("area").filter(isArea))].join(",");
    if (areas && !g.areas && !g.is_staff && (g.joining !== "closed" || db.get("SELECT 1 FROM user_groups WHERE group_id = ? LIMIT 1", g.id))) {
      return c.html(groupPage(c, g, "People can join this group or are in it additionally. Limited administrators need a group of their own that is only given as a main group."), 422);
    }
    if (areas !== g.areas) notes.push(`administration: ${areas || "none"}`); else areas = undefined;
  }
  AR.guarded(c.access, () => {
    for (const [name, value] of changes) AR.setValue(g.id, 0, name, value);
    if (areas !== undefined) db.run("UPDATE groups SET areas = ? WHERE id = ?", areas, g.id);
  });
  if (notes.length) logAction(c.user!.id, "Permissions of a group changed", `${g.name}: ${notes.join(", ")}`.slice(0, 500), `/admin/groups/${g.id}/rights`);
  return c.redirect(`/admin/groups/${g.id}/rights`, "Permissions saved.");
});

/* ---------- A forum or category ---------- */

const nodeOr404 = (c: Ctx, id = c.id): Row => { const n = forumOf(c, id); if (!n) throw notFound(); return n; };
/** Members with exceptions in one place, with what is set for them. */
const exceptionsAt = (place: number) => {
  const all = new Map<number, { id: number; username: string; list: [AnyRight, number][] }>();
  for (const r of db.all("SELECT r.name, r.value, u.id, u.username FROM member_rights r JOIN users u ON u.id = r.user_id WHERE COALESCE(r.node_id, 0) = ? ORDER BY u.username_key, r.rowid", place)) {
    if (!all.has(r.id)) all.set(r.id, { id: r.id, username: r.username, list: [] });
    all.get(r.id)!.list.push([r.name, r.value]);
  }
  return [...all.values()];
};
const said = (list: [AnyRight, number][]) => list.sort(([a], [b]) => AR.ALL.indexOf(a) - AR.ALL.indexOf(b)).map(([r, v]) => `${labelOf(r)}: ${word(v)}`).join(" · ");
get("/admin/forums/:id/rights", (c) => {
  c.needAdmin();
  const n = nodeOr404(c), forum = n.type === "forum", up = n.parent_id ? c.access.nodes.get(n.parent_id) : undefined, people = exceptionsAt(n.id);
  return c.html(adminPage(c, tr`Finer permissions: ${n.title}`, html`<p class="up-link"><a href="/admin/forums/${n.id}">${forum ? tr("Settings of this forum") : tr("Settings of this category")}</a></p>
    <p>Only what should be different here. ${!forum ? tr("It counts in all forums of this category that take over permissions from above.") : n.inherit && up ? tr`Everything else follows “${up.title}”, and then the permissions of the group.` : tr("Everything else follows the permissions of the group.")}</p>
    <p><a href="/admin/permissions/overview?place=${n.id}">All permissions at a glance</a></p>
    <form method="post">${AR.fineGroups().map((g, i) => {
      const now = AR.valuesOf(g.id, n.id), names = [...AR.fineNames(n.id), ...AR.modNames, "minutes"], set = count(now, names), all = AR.nobodyIn(g).find(String(g.id), "minutes", n.id, true)?.value ?? AR.editMinutes();
      const list = (some: AnyRight[]) => some.map((r) => choice(c, g, r, n, now[r], `${g.id}-${r}`));
      return html`<details class="panel fold"${(i === 0 || set > 0) && raw(" open")}><summary><b>${tr(g.name)}</b> <span class="hint">${set ? tr`${plural(set, "setting", "settings")} of its own` : tr("like everywhere")}</span></summary><div class="form"><div class="pairs">${list(AR.fineNames(n.id))}
        ${minutesSelect(`${g.id}-minutes`, now.minutes, tr`Like everywhere: ${time(all)}`)}</div><h3>Moderating</h3><div class="pairs">${list(AR.modNames)}</div></div></details>`;
    })}<button class="btn">Save permissions</button></form>
    <h2>Moderators and other exceptions</h2><p>What single members can do here beyond their groups, or never. ${c.access.isAdmin || c.access.areas.has("members") ? tr("Everything about it is on the page of the member.") : ""}</p>
    ${people.length > 0 && html`<ul class="people one panel">${people.map((p) => html`<li><p>${userLink(p.id, p.username)}<span>${said(p.list)}</span></p><div class="row push">${c.access.mayAdmin(["members"]) && html`<a class="btn quiet small" href="/admin/members/${p.id}/rights?place=${n.id}">Change<span class="sr"> ${p.username}</span></a>`}<form method="post" action="/admin/forums/${n.id}/members"><input type="hidden" name="user" value="${p.id}"><button class="btn quiet small" name="do" value="remove">Remove<span class="sr"> ${p.username}</span></button></form></div></li>`)}</ul>`}
    <form method="post" action="/admin/forums/${n.id}/members" class="panel form">${field({ label: tr("Name of a member"), name: "name", id: "f-member", attrs: 'required maxlength="60" autocomplete="off"' })}
      ${select(tr("What this member gets here"), "do", [["moderate", tr("Moderate")], ["write", tr("Read and write")], ["silent", tr("Never write")], ["out", tr("Never read")]], "moderate")}<button class="btn">Add</button></form>
    ${(!n.inherit || db.get("SELECT 1 FROM permissions WHERE node_id = ? UNION ALL SELECT 1 FROM fine_rights WHERE node_id = ?", n.id, n.id)) && html`<form method="post" action="/admin/forums/${n.id}/plain" data-confirm="Remove all permissions of groups that are set here?"><button class="btn quiet">${up ? tr`Take everything over from “${up.title}”` : tr("Remove all settings of groups here")}</button> <span class="hint">Nothing of its own is left then. Exceptions for members stay.</span></form>`}`));
});
post("/admin/forums/:id/rights", async (c) => {
  c.needAdmin();
  const n = nodeOr404(c), f = await c.form(), all = AR.fineGroups().map((g) => ({ g, changes: readRights(f, g.id, n.id, `${g.id}-`) })).filter((x) => x.changes.length);
  AR.guarded(c.access, () => { for (const { g, changes } of all) for (const [name, value] of changes) AR.setValue(g.id, n.id, name, value); });
  if (all.length) logAction(c.user!.id, "Permissions in a forum changed", `${n.title}: ${all.map((x) => `${x.g.name} (${x.changes.map(describe).join(", ")})`).join("; ")}`.slice(0, 500), `/admin/forums/${n.id}/rights`);
  return c.redirect(`/admin/forums/${n.id}/rights`, "Permissions saved.");
});
post("/admin/forums/:id/plain", (c) => {
  c.needAdmin();
  const n = nodeOr404(c);
  AR.guarded(c.access, () => AR.takeOver(n.id));
  logAction(c.user!.id, "Permissions in a forum changed", `${n.title}: everything taken over from above`, `/admin/forums/${n.id}/rights`);
  return c.redirect(`/admin/forums/${n.id}/rights`, "Permissions saved.");
});

/* ---------- Exceptions for a member ---------- */

/** Checks everything about whose exceptions somebody may change. */
function mayExcept(c: Ctx, u: Row | undefined): Row {
  if (!u) throw new HttpError(422, "There is no member with this name.");
  if (u.id === c.user!.id && !c.access.isAdmin) throw forbidden("You can't change your own permissions.");
  AR.mustMayChange(c.access, u);
  if (db.get("SELECT 1 FROM groups WHERE id = ? AND is_admin = 1", u.group_id)) throw new HttpError(422, "Full administrators can always do everything.");
  return u;
}
function storeExceptions(c: Ctx, u: Row, place: number, changes: [AnyRight, number | undefined][]) {
  if (!changes.length) return;
  AR.guarded(c.access, () => { for (const [name, value] of changes) AR.setException(u.id, place, name, value); });
  logAction(c.user!.id, "Exceptions of a member changed", `${u.username}, ${place ? c.access.nodes.get(place)!.title : "everywhere"}: ${changes.map(describe).join(", ")}`.slice(0, 500), `/admin/members/${u.id}/rights`);
}
const PRESETS: Record<string, [AnyRight, number][]> = { moderate: [["view", 1], ["topic", 1], ["reply", 1], ["moderate", 1]], write: [["view", 1], ["topic", 1], ["reply", 1]], silent: [["topic", -1], ["reply", -1]], out: [["view", -1]] };
post("/admin/forums/:id/members", async (c) => {
  c.needAdmin();
  const n = nodeOr404(c), f = await c.form(), what = f.str("do"), u = mayExcept(c, db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", f.has("user") ? f.int("user") : lookupUser(f.str("name", 60))?.id ?? 0));
  const now = AR.exceptionsOf(u.id, n.id), next: AR.Values = what === "remove" ? {} : Object.hasOwn(PRESETS, what) ? { ...now, ...Object.fromEntries(PRESETS[what]) } : now;
  storeExceptions(c, u, n.id, AR.namesFor(n.id).filter((r) => now[r] !== next[r]).map((r) => [r, next[r]]));
  return c.redirect(`/admin/forums/${n.id}/rights`, "Permissions saved.");
});

const places = (c: Ctx): Row[] => [...c.access.nodes.values()].filter((n) => forumOf(c, n.id));
const memberOr404 = (c: Ctx): Row => { c.needAdmin(); const u = db.get("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL", c.id); if (!u) throw notFound(); return u; };
/** 0 = everywhere. Unknown places and those a limited administrator can't see count as not there. */
const placeOf = (c: Ctx, s: string): number => { const id = Number(s) || 0; return id ? nodeOr404(c, id).id : 0; };
get("/admin/members/:id/rights", (c) => {
  const u = memberOr404(c), place = placeOf(c, c.q("place")), now = AR.exceptionsOf(u.id, place), full = !!db.get("SELECT 1 FROM groups WHERE id = ? AND is_admin = 1", u.group_id);
  const may = AR.mayChangeMember(c.access, u) && !full && (u.id !== c.user!.id || c.access.isAdmin), list = (names: AnyRight[]) => html`<div class="pairs">${names.map((r) => exception(c, r, place, now[r]))}</div>`;
  const set = db.all("SELECT DISTINCT COALESCE(node_id, 0) place FROM member_rights WHERE user_id = ? ORDER BY 1", u.id).map((r) => r.place as number).filter((id) => !id || forumOf(c, id));
  const name = (id: number) => id ? path(c, c.access.nodes.get(id)!) : tr("Everywhere");
  return c.html(adminPage(c, tr`Exceptions for ${u.username}`, html`<p class="up-link"><a href="/admin/members/${u.id}">${u.username}</a></p>
    <p>What this member can do beyond the groups, or never. Rights for a whole group of people are easier to keep in order on the page of the group.</p>
    ${full ? html`<p class="note">Full administrators can always do everything.</p>` : !may && html`<p class="note">You can't change the permissions of this account.</p>`}
    ${set.length > 0 && html`<h2>What is set</h2><ul class="people one panel">${set.map((id) => html`<li><p><a href="/admin/members/${u.id}/rights?place=${id}">${name(id)}</a><span>${said(Object.entries(AR.exceptionsOf(u.id, id)) as [AnyRight, number][])}</span></p></li>`)}</ul>`}
    ${may && html`<form class="panel form inline" action="/admin/members/${u.id}/rights">${select(tr("Where"), "place", [["0", tr("Everywhere")], ...places(c).map((n): [number, string] => [n.id, path(c, n)])], place)}<button class="btn quiet">Choose</button></form>
    <form method="post"><input type="hidden" name="place" value="${place}"><section class="panel form"><h2>${name(place)}</h2>
      ${place ? c.access.nodes.get(place)!.type === "category" && html`<p>This counts in all forums of this category that take over permissions from above.</p>` : html`<p>This counts in all forums, unless something else is set for a single one.</p>`}${list(BASE)}</section>
    ${fold(tr("Own posts"), count(now, AR.fineNames(place)) > 0, count(now, AR.fineNames(place)), list(AR.fineNames(place)))}
    ${fold(tr("Moderating"), count(now, AR.modNames) > 0, count(now, AR.modNames), html`<p>The single parts of “Moderate”. Without a setting they follow it.</p>${list(AR.modNames)}`)}
    ${!place && fold(tr("Work of the team"), count(now, AR.teamNames) > 0, count(now, AR.teamNames), list(AR.teamNames))}
    ${saveBar(tr("Save permissions"))}</form>`}`));
});
post("/admin/members/:id/rights", async (c) => {
  const u = mayExcept(c, memberOr404(c)), f = await c.form(), place = placeOf(c, f.str("place")), now = AR.exceptionsOf(u.id, place);
  // A plain no would say nothing, because the groups still say yes
  const changes = AR.namesFor(place).filter((r) => f.has(r)).map((r): [AnyRight, number | undefined] => [r, chosenValue(f.str(r)) || undefined]).filter(([r, v]) => v !== now[r]);
  storeExceptions(c, u, place, changes);
  return c.redirect(`/admin/members/${u.id}/rights${place ? `?place=${place}` : ""}`, "Permissions saved.");
});

/* ---------- Everything at a glance ---------- */

get("/admin/permissions/overview", (c) => {
  c.needAdmin();
  const place = placeOf(c, c.q("place")), n = place ? c.access.nodes.get(place) : undefined, forum = n?.type === "forum";
  const groups = db.all("SELECT * FROM groups WHERE is_admin = 0 ORDER BY id").map((g) => ({ g, a: AR.nobodyIn(g), own: AR.valuesOf(g.id, place) }));
  const parts: [string, AnyRight[]][] = [[tr("Reading and writing"), BASE], [tr("Own posts"), AR.fineNames(place)], [tr("Moderating"), AR.modNames], ...(place ? [] : [[tr("Work of the team"), AR.teamNames] as [string, AnyRight[]]])];
  const answer = ({ g, a, own }: (typeof groups)[number], r: AnyRight): Raw => {
    if (g.id === GUEST && !forGuests(r)) return html`–`;
    const d = isTeam(r) || !forum ? a.weigh(r, place) : isRight(r) || isMod(r) ? a.decide(r, place) : a.decideFine(r, place);
    const v = d.yes ? 1 : d.reasons.some((x) => x.code === "group" && x.never) ? -1 : 0;
    return html`<span class="says ${v > 0 ? "yes" : v < 0 ? "never" : "no"}">${own[r] !== undefined ? html`<b>${word(v)}</b><span class="sr"> (${tr("set here")})</span>` : word(v)}</span>`;
  };
  const here = place ? [place, ...c.access.way(place).filter((x) => x && x !== place && forumOf(c, x)), 0] : [0], people = here.flatMap((id) => exceptionsAt(id).map((p) => ({ ...p, at: id })));
  return c.html(adminPage(c, tr("All permissions"), html`<p>What people can do whose main group this is. Bold means that it is set exactly here, everything else follows from further up or is the standard.</p>
    <form class="panel form inline" action="/admin/permissions/overview">${select(tr("Where"), "place", [["0", tr("Everywhere")], ...places(c).map((x): [number, string] => [x.id, path(c, x)])], place)}<button class="btn quiet">Show</button></form>
    ${parts.map(([title, names]) => html`<h2>${title}</h2><div class="panel scroll"><table class="rights matrix"><thead><tr><th>Permission</th>${groups.map(({ g }) => html`<th scope="col">${g.id !== GUEST && c.access.mayAdmin(["members"]) ? html`<a href="/admin/groups/${g.id}/rights">${tr(g.name)}</a>` : tr(g.name)}</th>`)}</tr></thead>
      <tbody>${names.map((r) => html`<tr><th scope="row">${labelOf(r)}</th>${groups.map((x) => html`<td>${answer(x, r)}</td>`)}</tr>`)}</tbody></table></div>`)}
    <p class="hint">Full administrators can always do everything. ${place ? c.access.mayAdmin(["forums"]) && html`<a href="/admin/forums/${place}">Change the permissions here</a> · <a href="/admin/forums/${place}/rights">Finer permissions</a>` : tr("Forums can be set up differently, so choose one to see what counts there.")}</p>
    ${people.length > 0 && html`<h2>Exceptions for single members</h2><ul class="people one panel">${people.map((p) => html`<li><p>${userLink(p.id, p.username)}<span>${p.at ? c.access.nodes.get(p.at)!.title : tr("Everywhere")} · ${said(p.list)}</span></p>${c.access.mayAdmin(["members"]) && html`<div class="push"><a class="btn quiet small" href="/admin/members/${p.id}/rights?place=${p.at}">Change<span class="sr"> ${p.username}</span></a></div>`}</li>`)}</ul>`}`));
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
const path = (c: Ctx, n: Row): string => { const up = n.parent_id && c.access.nodes.get(n.parent_id); return up ? `${path(c, up)} / ${n.title}` : n.title; };
const chosen = (c: Ctx, from: number, to: number[]) => ({ source: forumList(c).find((n) => n.id === from), targets: forumList(c).filter((n) => to.includes(n.id) && n.id !== from) });

get("/admin/permissions/copy", (c) => {
  c.needAdmin();
  const all = forumList(c), { source, targets } = chosen(c, Number(c.q("from")) || 0, c.url.searchParams.getAll("to").map(Number)), asked = c.url.searchParams.has("to") || c.q("look") === "1";
  const plans = source ? targets.map((n) => ({ n, list: changesFor(c, source.id, n.id) })) : [], some = plans.some((p) => p.list.some((x) => !x.refused));
  return c.html(adminPage(c, tr("Copy permissions"), html`<p>Takes the whole table of permissions of one forum, including the finer ones, over to others. You see what changes before anything happens.</p>
    ${asked && !plans.length && problem("Choose a forum to copy from and at least one other to copy to.")}
    ${plans.length > 0 && html`<h2>What will change</h2>${plans.map(({ n, list }) => html`<section class="panel form"><h3>${path(c, n)}</h3>${list.length ? html`<div class="scroll"><table><thead><tr><th>Group</th><th>Permission</th><th>Now</th><th>Afterwards</th></tr></thead><tbody>${list.map((x) =>
        html`<tr><td>${tr(x.group.name)}</td><td>${labelOf(x.right)}</td><td>${shown(x.right, x.before)}</td><td>${x.refused ? html`<span class="hint">Stays, because you don't have this permission yourself</span>` : html`<b>${shown(x.right, x.after)}</b>`}</td></tr>`)}</tbody></table></div>` : html`<p>Nothing, the permissions are the same already.</p>`}</section>`)}
      ${some && html`<form method="post" class="row"><input type="hidden" name="from" value="${source!.id}">${targets.map((n) => html`<input type="hidden" name="to" value="${n.id}">`)}<button class="btn">Copy now</button><a class="btn quiet" href="/admin/permissions/copy">Cancel</a></form>`}<h2>Choose differently</h2>`}
    ${all.length > 1 ? html`<form class="panel form" action="/admin/permissions/copy"><input type="hidden" name="look" value="1">${select(tr("Copy from"), "from", all.map((n): [number, string] => [n.id, path(c, n)]), source?.id ?? "")}
      <fieldset><legend>To these forums</legend>${all.map((n) => html`<label class="check"><input type="checkbox" name="to" id="to-${n.id}" value="${n.id}"${targets.includes(n) && raw(" checked")}> ${path(c, n)}</label>`)}</fieldset><button class="btn">Show what changes</button></form>` : html`<p class="empty panel">There is only one forum so far.</p>`}`));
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

get("/admin/permissions", (c) => {
  c.needAdmin();
  const name = c.q("name").slice(0, 60), all = forumList(c), n = all.find((x) => x.id === Number(c.q("forum"))), right = c.q("right"), asked = c.url.searchParams.has("right");
  const u = name ? db.get("SELECT * FROM users WHERE id = ?", lookupUser(name)?.id ?? 0) : undefined, known = Object.hasOwn(LABELS, right), general = right === "message" || isTeam(right);
  const error = !asked ? "" : name && !u ? tr`No member named ${name}.` : !known ? "Choose a permission." : !n && !general ? "Choose a forum." : "";
  const r = asked && !error ? explain(u ?? null, n?.id ?? 0, right as AnyRight) : undefined, who = u?.username ?? tr("A guest");
  const what = known ? tr(LABELS[right as AnyRight]) : "";
  return c.html(adminPage(c, tr("Explain a permission"), html`<p>Choose a member, a forum and a permission. The answer comes from the same rules that decide in the forum.</p>${problem(error)}
    ${r && html`<section class="panel form answer ${r.yes ? "yes" : "no"}" role="status"><h2>${r.yes ? tr("Yes") : tr("No")}</h2><p><b>${who}</b> · ${what}${!general && html` · ${path(c, n!)}`}</p>
      <ul class="why">${r.why.map((x) => html`<li${x.yes !== undefined && raw(` class="${x.yes ? "good" : "bad"}"`)}>${x.yes !== undefined && html`<span class="sr">${x.yes ? tr("Yes") : tr("No")}: </span>`}<span>${x.text}</span></li>`)}</ul></section>`}
    <form class="panel form" action="/admin/permissions">${field({ label: tr("Name of the member"), name: "name", value: name, hint: tr("Leave it empty for a guest."), attrs: 'maxlength="60" autocomplete="off"' })}
      ${select(tr("Forum"), "forum", all.map((x): [number, string] => [x.id, path(c, x)]), n?.id ?? "")}
      <div class="field"><label for="f-right">Permission</label><select id="f-right" name="right">${([[tr("Reading and writing"), RIGHTS], [tr("Own posts"), FINE], [tr("Moderating"), MOD], [tr("Work of the team"), TEAM]] as [string, Record<string, string>][]).map(([title, names]) =>
        html`<optgroup label="${title}">${Object.entries(names).map(([k, l]) => html`<option value="${k}"${k === (right || "topic") && raw(" selected")}>${tr(l)}</option>`)}</optgroup>`)}</select></div>
      <button class="btn">Explain</button></form>`));
});
