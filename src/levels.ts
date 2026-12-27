/** Experience (XP) and levels: what members gain for posts, topics, reactions and solutions. Not the trust levels, see trust.ts. */
import { idList } from "./access.ts";
import { db, type Row } from "./db.ts";
import { settings } from "./settings.ts";

export interface Level { level: number; xp: number; /** Where this level began and the next one begins. */ from: number; next: number }

/** What is given for what, with the largest number the administration accepts. */
export const XP = { xpPost: "A post", xpTopic: "A new topic, on top of its first post", xpReaction: "A reaction from somebody else", xpSolution: "A reply that solves the topic of somebody else" } as const;
export const MAX_XP = 1000;
export const levelsOn = () => settings().levels === "1";

/** Every level takes 100 XP more than the one before: level 2 begins at 100, 3 at 300, 4 at 600. */
const begins = (level: number) => 50 * level * (level - 1);
export function levelAt(xp: number): Level {
  const level = Math.floor((1 + Math.sqrt(1 + (4 * Math.max(0, xp)) / 50)) / 2);
  return { level, xp, from: begins(level), next: begins(level + 1) };
}

interface Counts { topics: number; reactions: number; solutions: number; at: number }
/** Counting goes through all posts of a member, so it is remembered for a while. What changes most forgets it at once. */
const known = new Map<number, Counts>(), KEEP = 5 * 60_000;
export const forgetXp = (userId: number) => { known.delete(userId); };

/** The levels of these members, or none if levels are off. Who may see them is up to the caller, see seesProfile. */
export function levelsOf(users: { id: number; post_count: number }[]): Map<number, Level> {
  if (!levelsOn() || !users.length) return new Map();
  const now = Date.now(), missing = users.map((u) => u.id).filter((id) => !(known.get(id)?.at! > now - KEEP));
  if (missing.length) {
    if (known.size > 5000) known.clear();
    const ids = idList(missing), count = (sql: string) => new Map(db.all(sql).map((r: Row) => [r.id as number, r.n as number]));
    const topics = count(`SELECT t.user_id id, COUNT(*) n FROM topics t WHERE t.forum_id IN (SELECT id FROM nodes) AND t.user_id IN ${ids} AND t.deleted_at IS NULL GROUP BY t.user_id`);
    const reactions = count(`SELECT p.user_id id, COUNT(*) n FROM posts p JOIN reactions r ON r.post_id = p.id WHERE p.user_id IN ${ids} AND p.deleted_at IS NULL AND r.user_id <> p.user_id GROUP BY p.user_id`);
    const solutions = count(`SELECT p.user_id id, COUNT(*) n FROM topics t JOIN posts p ON p.id = t.solution_id WHERE p.user_id IN ${ids} AND t.user_id <> p.user_id AND t.deleted_at IS NULL GROUP BY p.user_id`);
    for (const id of missing) known.set(id, { topics: topics.get(id) ?? 0, reactions: reactions.get(id) ?? 0, solutions: solutions.get(id) ?? 0, at: now });
  }
  const s = settings(), post = Number(s.xpPost), topic = Number(s.xpTopic), reaction = Number(s.xpReaction), solution = Number(s.xpSolution);
  return new Map(users.map((u) => { const n = known.get(u.id) ?? { topics: 0, reactions: 0, solutions: 0 }; return [u.id, levelAt(u.post_count * post + n.topics * topic + n.reactions * reaction + n.solutions * solution)]; }));
}
