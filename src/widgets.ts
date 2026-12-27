/** Which widgets the forum shows, where and to whom. What they show is in views/widgets.ts, or comes from extensions. */
import type { Access } from "./access.ts";
import { settings, saveSettings } from "./settings.ts";

export const PLACES = { side: "Beside the content", below: "Below the content" } as const;
export type Place = keyof typeof PLACES;
export const PAGES = { home: "Overview of the forums", forums: "In forums", topics: "In topics" } as const;
export type PageKind = keyof typeof PAGES;
export const MAX_WIDGETS = 40;
/** `groups` empty = everyone. `values` are the answers to the questions of the type. */
export interface Widget { id: number; type: string; title: string; place: Place; pages: PageKind[]; groups: number[]; on: boolean; values: Record<string, string> }

const words = (x: unknown): string[] => Array.isArray(x) ? x.map(String) : [];
/** Makes a complete widget out of anything. */
export const widget = (x: Record<string, any>): Widget => ({
  id: Math.max(0, Math.trunc(Number(x.id)) || 0), type: String(x.type ?? ""), title: String(x.title ?? "").trim().slice(0, 80), place: x.place === "below" ? "below" : "side",
  pages: (Object.keys(PAGES) as PageKind[]).filter((k) => words(x.pages).includes(k)), groups: words(x.groups).map(Number).filter((n) => Number.isInteger(n) && n > 0), on: x.on !== false,
  values: Object.fromEntries(Object.entries(x.values ?? {}).map(([k, v]) => [k, String(v)])),
});
/** All widgets in their order. Until somebody changes them, they are the parts that older versions had beside the forums, and similar topics below a topic. */
export function all(): Widget[] {
  const s = settings();
  if (!s.widgets) return [...s.homeSide.split(",").filter(Boolean).map((type) => ({ type, pages: ["home"] })), { type: "similar", place: "below", pages: ["topics"] }].map((w, i) => widget({ id: i + 1, ...w }));
  try { return (JSON.parse(s.widgets) as Record<string, any>[]).map(widget); } catch { return []; }
}
const store = (list: Widget[]) => saveSettings({ widgets: JSON.stringify(list) });
export const byId = (id: number) => all().find((w) => w.id === id);
/** Adds a widget at the end, or changes the one with this number. */
export function save(w: Widget): number {
  const list = all(), at = list.findIndex((x) => x.id === w.id), id = at < 0 ? Math.max(0, ...list.map((x) => x.id)) + 1 : w.id;
  if (at < 0) list.push({ ...w, id }); else list[at] = w;
  store(list);
  return id;
}
export const remove = (id: number) => store(all().filter((w) => w.id !== id));
/** Moves a widget among those of its place, or to another place. */
export function move(id: number, to: (at: number) => number, place?: Place) {
  const list = all(), w = list.find((x) => x.id === id);
  if (!w) return;
  const at = list.filter((x) => x.place === w.place).indexOf(w), goal = place ?? w.place, near = list.filter((x) => x.place === goal && x !== w);
  near.splice(Math.min(Math.max(0, to(at)), near.length), 0, { ...w, place: goal });
  store([...near, ...list.filter((x) => x.place !== goal && x !== w)]);
}
export const isPlace = (s: string): s is Place => Object.hasOwn(PLACES, s);
export const sees = (a: Access, w: Widget) => !w.groups.length || a.groups.some((g) => w.groups.includes(g.id));
