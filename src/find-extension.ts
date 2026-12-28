/**
 * Finds the extension that breaks something: all off, then always half of those that are left, and after every step somebody says whether the
 * problem is still there. What was switched on before is remembered, so that it comes back at the end, also after a restart.
 */
import { config } from "./config.ts";
import { enabledIds, exists, manifest, setEnabled } from "./extension.ts";
import { saveSettings, settings } from "./settings.ts";

/** `all`: switched on before, those others need first. `suspects`: could still be it. `on`: those of them that are on right now. */
export interface Search { all: string[]; suspects: string[]; on: string[] }
export const search = (): Search | undefined => { try { const x = JSON.parse(settings().extensionSearch); return Array.isArray(x.all) ? x : undefined; } catch { return undefined; } };
/** About how many answers are still needed. */
export const left = (s: Search) => s.on.length || s.suspects.length < s.all.length ? Math.ceil(Math.log2(Math.max(2, s.suspects.length))) : 1 + Math.ceil(Math.log2(Math.max(1, s.suspects.length)));

const needs = (id: string): string[] => { try { return manifest(id).needs; } catch { return []; } };
function sorted(ids: string[]): string[] {
  const open = new Set(ids), out: string[] = [];
  while (open.size) { const next = [...open].find((id) => !needs(id).some((x) => open.has(x))) ?? [...open][0]; open.delete(next); out.push(next); }
  return out;
}
/** Exactly these are on afterwards, as far as they start. What needs one that stays off stays off as well, or it would keep that one on. */
async function only(all: string[], wanted: string[]) {
  const on: string[] = [];
  for (const id of all) if (wanted.includes(id) && !needs(id).some((x) => all.includes(x) && !on.includes(x))) on.push(id);
  for (const id of [...all].reverse()) if (!on.includes(id) && enabledIds().includes(id)) await setEnabled(id, false);
  for (const id of all) if (on.includes(id) && !enabledIds().includes(id) && exists(id)) await setEnabled(id, true);
}
const keep = (s?: Search) => saveSettings({ extensionSearch: s ? JSON.stringify(s) : "" });

export async function begin(): Promise<Search | undefined> {
  const all = sorted(enabledIds().filter(exists));
  if (search() || config.safeMode || !all.length) return search();
  const s: Search = { all, suspects: all, on: [] };
  keep(s); await only(all, []);
  return s;
}
/** Returns who it was, or an empty string if it wasn't an extension, or nothing while the search goes on. */
export async function answer(still: boolean): Promise<string | undefined> {
  const s = search();
  if (!s) return "";
  // Everything is off, and the problem is still there
  if (still && !s.on.length && s.suspects.length === s.all.length) { await end(); return ""; }
  // Those off are innocent if it is still there. Those that are on are if it is gone
  const suspects = s.on.length ? s.suspects.filter((id) => s.on.includes(id) === still) : s.suspects;
  if (suspects.length === 1) { await end(suspects[0]); return suspects[0]; }
  // The needed ones come first, so the first half never needs something of the second. What is innocent stays on for them
  const on = suspects.slice(0, Math.ceil(suspects.length / 2)), next: Search = { all: s.all, suspects, on };
  keep(next); await only(s.all, s.all.filter((id) => on.includes(id) || !suspects.includes(id)));
  return undefined;
}
/** Switches everything on again, apart from `guilty` and what needs it. */
export async function end(guilty = "") {
  const s = search();
  if (!s) return;
  await only(s.all, s.all.filter((id) => id !== guilty));
  keep();
}
