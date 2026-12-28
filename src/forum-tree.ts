/** Forums inside forums: how deep they are, and everything above and below one. */
import { db, type Row } from "./db.ts";

/** Forums on the way from the top to the lowest one, without the category. More would be hard to find one's way in, above all on phones. */
export const LEVELS = 5;
type Nodes = Map<number, Row>;
/** This forum and all above it, the closest first. The category at the top belongs to it. */
export function upwards(nodes: Nodes, id: number | null): Row[] {
  const out: Row[] = [];
  for (let n = nodes.get(id!); n && !out.includes(n); n = nodes.get(n.parent_id)) out.push(n);
  return out;
}
/** 1 for a forum at the top or in a category, 0 for a category. */
export const levelOf = (nodes: Nodes, id: number | null) => upwards(nodes, id).filter((n) => n.type === "forum").length;
/** Everything below, without itself. */
export function below(nodes: Nodes, id: number): Row[] {
  const out: Row[] = [], seen = new Set([id]);
  for (let next = [id]; next.length;) {
    const kids = [...nodes.values()].filter((n) => next.includes(n.parent_id) && !seen.has(n.id));
    for (const k of kids) { seen.add(k.id); out.push(k); }
    next = kids.map((k) => k.id);
  }
  return out;
}
/** How many levels a forum takes with what is in it. */
export const heightOf = (nodes: Nodes, id: number) => 1 + Math.max(0, ...below(nodes, id).map((n) => levelOf(nodes, n.id) - levelOf(nodes, id)));
export const fits = (nodes: Nodes, parent: number, id?: number) => levelOf(nodes, parent) + (id ? heightOf(nodes, id) : 1) <= LEVELS;
/** For where nobody's permissions are at hand. */
export const allNodes = (): Nodes => new Map(db.all("SELECT id, parent_id, type FROM nodes").map((n) => [n.id, n]));
