/** The main menu as the administration put it together. Without that, every entry stands in its usual place. */
import type { Access } from "./access.ts";
import { settings } from "./settings.ts";

export interface Item {
  href: string; label: string; icon: string; on: boolean; text?: string; sign?: string;
  /** Tells entries of the forum itself apart, for example members or area:3. */
  key?: string;
  /** What stands below it. */
  subs?: Item[];
  /** For the team: a symbol of its own at the right. */
  tool?: number;
}
export type Who = "all" | "guests" | "members" | "groups";
export interface Entry {
  /** The key of an entry that comes with the forum, or own:1. */
  key: string;
  /** Empty = the usual name. */
  label: string; sign: string;
  /** Only own entries have an address. Without one, they only open what stands below them. */
  href: string;
  show: boolean;
  /** The key of the entry it stands below. */
  under: string;
  who: Who; groups: number[];
}
export const MOST = 60;
export const isOwn = (key: string) => key.startsWith("own:");
export const isMenuAddress = (href: string) => /^(https?:\/\/[^\s"<>]+|\/(?!\/)[^\s"<>\\]*)$/.test(href);

let from = "", known: Entry[] = [];
/** Empty = the usual menu. */
export function entries(): Entry[] {
  const text = settings().mainMenu;
  if (text !== from) { known = text ? JSON.parse(text) : []; from = text; }
  return known;
}
/** Only the entry is hidden. The page behind it decides on its own who may see it. */
export const maySee = (e: Entry, a: Access): boolean => e.show && (e.who === "all" || (e.who === "guests" ? !a.user : e.who === "members" ? !!a.user : !!a.user && a.groups.some((g) => e.groups.includes(Number(g.id)))));

/** The usual entries in the order, with the names and at the places that were chosen. What is new since then comes last. */
export function arranged(usual: Item[], list: Entry[], a: Access, path = ""): Item[] {
  if (!list.length) return usual;
  const all = new Map(usual.map((x) => [x.key, x])), top: Item[] = [], placed = new Map<string, Item>(), chosen = new Map(list.map((e) => [e.key, e]));
  const made = (e: Entry): Item | undefined => {
    const x = isOwn(e.key) ? { key: e.key, href: e.href, label: e.label, icon: !e.href || e.href.startsWith("/") ? "dot" : "out", on: !!e.href && path === e.href } : all.get(e.key);
    return x && { ...x, ...(e.label ? { label: e.label } : {}), ...(e.sign ? { sign: e.sign } : {}) };
  };
  for (const e of list) if (!e.under && maySee(e, a)) { const x = made(e); if (x) { top.push(x); placed.set(e.key, x); } }
  for (const e of list) if (e.under && maySee(e, a)) {
    const x = made(e), parent = placed.get(e.under), above = chosen.get(e.under);
    if (!x || (above && !maySee(above, a))) continue; // hidden together with the entry above
    if (parent) (parent.subs ??= []).push(x); else top.push(x); // the entry above is gone, for example because the calendar is off
  }
  return [...top.filter((x) => x.href || x.subs), ...usual.filter((x) => !chosen.has(x.key!))];
}
/** What stops a menu from being saved, or an empty string. */
export function problemWith(list: Entry[]): string {
  const at = new Map(list.map((e) => [e.key, e]));
  for (const e of list) {
    if (isOwn(e.key) && !e.label) return "Every entry of your own needs a name.";
    if (isOwn(e.key) && e.href && !isMenuAddress(e.href)) return "An address starts with https:// or, on this forum, with a slash.";
    if (isOwn(e.key) && !e.href && e.under) return "An entry that stands below another needs an address.";
    if (e.under && (e.under === e.key || !at.has(e.under) || at.get(e.under)!.under)) return "An entry can only stand below one that isn't below another itself.";
    if (e.who === "groups" && !e.groups.length) return "Choose at least one group, or show the entry to everyone.";
  }
  return list.length > MOST ? "There can't be more than 60 entries." : "";
}
/** Every entry with those below it right after it. */
export const inOrder = (list: Entry[]): Entry[] => {
  const top = list.filter((e) => !e.under || !list.some((x) => x.key === e.under && !x.under));
  return top.flatMap((e) => [e, ...list.filter((x) => x.under === e.key && !top.includes(x))]);
};
