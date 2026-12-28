/** The reactions below posts and private messages, and the page that says who gave them. */
import { icon } from "../icons.ts";
import { tr } from "../i18n.ts";
import { html, type Raw } from "../html.ts";
import { type Row } from "../db.ts";
import { reactions } from "../forum.ts";
import { avatar, userLink } from "./layout.ts";

/** `list` has type, user_id and username. `at` is the address everything about this text starts with. */
export function reactionButtons(x: { at: string; id: string; list: Row[]; me?: number; can: boolean }): Raw {
  const mine = x.list.find((r) => r.user_id === x.me)?.type, all = reactions(), used = all.filter((r) => x.list.some((l) => l.type === r.key)), offered = all.filter((r) => r.on);
  const pill = (type: string, inner: Raw, names: string) => (x.can && offered.some((r) => r.key === type)) || mine === type // one's own can always be taken back
    ? html`<button name="type" value="${type}" class="pill${mine === type ? " mine" : ""}" aria-pressed="${String(mine === type)}" title="${names}">${inner}</button>`
    : html`<span class="pill" title="${names}">${inner}</span>`;
  const body = html`${used.map((r) => {
    const who = x.list.filter((l) => l.type === r.key);
    return pill(r.key, html`<span aria-hidden="true">${r.icon}</span> ${tr(r.label)} <b>${who.length}</b>`, who.slice(0, 12).map((l) => l.username).join(", "));
  })}${x.list.length > 0 && html`<a class="act" href="${x.at}/reactions" rel="nofollow">Who?<span class="sr"> See who reacted</span></a>`}${x.can && offered.length > 0 && html`<details class="menu react"><summary class="act">${icon("react")}<span>React</span></summary><div>${offered.map((r) =>
    html`<button name="type" value="${r.key}" class="plain"><span aria-hidden="true">${r.icon}</span> ${tr(r.label)}</button>`)}</div></details>`}`;
  return x.can || mine ? html`<form method="post" action="${x.at}/react" class="reactions" data-live="#${x.id} .reactions">${body}</form>` : html`<div class="reactions">${body}</div>`;
}
/** Everybody who reacted, by kind. `list` has avatar_at, too. */
export const whoReacted = (list: Row[]): Raw => list.length ? html`${reactions().filter((r) => list.some((l) => l.type === r.key)).map((r) => {
  const who = list.filter((l) => l.type === r.key);
  return html`<section class="panel form"><h2><span aria-hidden="true">${r.icon}</span> ${tr(r.label)} (${who.length})</h2><ul class="who">${who.map((l) => html`<li>${avatar({ id: l.user_id, username: l.username, avatar_at: l.avatar_at }, "s")}${userLink(l.user_id, l.username)}</li>`)}</ul></section>`;
})}` : html`<p class="empty panel">Nobody has reacted yet.</p>`;
