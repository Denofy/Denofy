/**
 * Tells open pages that something changed. Only "something": the page then asks for the details, and every
 * question goes through the usual permission checks.
 */
import type { ServerResponse } from "node:http";

/** Guests have the number 0. They are told apart by their network. */
interface Client { userId: number; net: string; topicId: number; res: ServerResponse; end: NodeJS.Timeout }
const clients = new Set<Client>();
const MAX = 5000, PER_PERSON = 8, GUESTS = 2000, PER_NETWORK = 20, HOUR = 3600_000;

let waiting = new Map<Client, Set<string>>();
function tell(who: (c: Client) => boolean, event: string) {
  if (!clients.size) return;
  if (!waiting.size) setImmediate(() => {
    const now = waiting;
    waiting = new Map();
    for (const [c, events] of now) for (const e of events) c.res.write(`event: ${e}\ndata: 1\n\n`);
  });
  for (const c of clients) if (who(c)) waiting.set(c, (waiting.get(c) ?? new Set()).add(event));
}
export const tellTopic = (topicId: number) => tell((c) => c.topicId === topicId, "posts");

/** Members who got something new, for push messages. */
export const news = new Map<number, number>();
export function tellUser(userId: number, push = true) {
  tell((c) => c.userId === userId, "status");
  if (push && !news.has(userId)) news.set(userId, Date.now());
}

/** From here on nobody writes to it any more. The connection itself can stay open for a while, if the other side is slow. */
function forget(c: Client) { clients.delete(c); waiting.delete(c); clearTimeout(c.end); }
function finish(c: Client) { forget(c); c.res.end(); }

/** Is there no more room for guests? Members keep theirs. */
export function guestsFull(net: string): boolean {
  let all = 0, here = 0;
  for (const c of clients) if (!c.userId) { all++; if (c.net === net) here++; }
  return all >= GUESTS || here >= PER_NETWORK;
}
export function connect(res: ServerResponse, userId: number, topicId: number, net = "") {
  const mine = userId ? [...clients].filter((c) => c.userId === userId) : [];
  if (clients.size >= MAX) return void res.end();
  if (mine.length >= PER_PERSON) finish(mine[0]);
  const client: Client = { userId, net, topicId, res, end: setTimeout(() => finish(client), HOUR) };
  client.end.unref();
  clients.add(client);
  res.on("close", () => forget(client));
  // Without this, a broken connection would stop the whole forum.
  res.on("error", () => { forget(client); res.destroy(); });
  res.write("retry: 10000\n\n");
}
// Without a sign of life, proxies close quiet connections.
setInterval(() => { for (const c of clients) c.res.write(": \n\n"); }, 25_000).unref();
export const closeAll = () => { for (const c of clients) finish(c); };
