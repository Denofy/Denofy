/** Experience for one post. The first one already leads to level 1. */
const PER_POST = 7;
/** As in the game, every level takes a little more than the one before: level n is reached with n² + 6n. */
export function levelOf(posts: number): { level: number; part: number } {
  const xp = Math.max(0, posts) * PER_POST, level = Math.floor(Math.sqrt(xp + 9) - 3), from = level * level + 6 * level;
  return { level, part: Math.floor((xp - from) / (2 * level + 7) * 100) };
}
