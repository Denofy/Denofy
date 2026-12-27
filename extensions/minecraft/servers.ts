/** The servers of the settings, what is known about them, and the box that shows it. */
import { html, tr, type Api } from "../../src/extension.ts";
import { fmt } from "../../src/util.ts";
import { parseAddress, ping, type Status } from "./ping.ts";

const HOUR = 3_600_000, SHOWN = 24, MOST = 5;
interface Known { status?: Status; checked: boolean; failed: number }
/** Most players at once, per address and hour. */
type Hours = Record<string, Record<string, number>>;

/** One server per line: "Name | address", or only the address. */
export const parseServers = (text: string) => text.split("\n").flatMap((line) => {
  const at = line.lastIndexOf("|"), address = line.slice(at + 1).trim(), name = at < 0 ? "" : line.slice(0, at).trim().slice(0, 40);
  return parseAddress(address) ? [{ name: name || address, address }] : [];
}).filter((s, i, all) => all.findIndex((x) => x.address === s.address) === i).slice(0, MOST);

export function watchServers(api: Api) {
  const known = new Map<string, Known>(), busy = new Map<string, Promise<void>>();
  let hours: Hours = {};
  try { hours = JSON.parse(api.load("hours") || "{}"); } catch { /* Starts again */ }
  const servers = () => parseServers(api.option("servers"));

  function remember(address: string, players: number) {
    const now = Math.floor(Date.now() / HOUR), old = hours[address] ?? {};
    if (old[now] >= players) return;
    // Only servers that are still there, and only hours that are still shown
    const next: Hours = {};
    for (const s of servers()) {
      const list: Record<string, number> = { ...hours[s.address], ...(s.address === address ? { [now]: players } : {}) };
      next[s.address] = Object.fromEntries(Object.entries(list).filter(([h]) => Number(h) > now - SHOWN));
    }
    hours = next;
    api.save("hours", JSON.stringify(hours));
  }
  const check = (address: string): Promise<void> => {
    const running = busy.get(address);
    if (running) return running;
    const work = ping(address).then((status) => {
      known.set(address, { status, checked: true, failed: 0 });
      remember(address, status.players);
    }, () => {
      // A single lost answer doesn't mean that the server is gone
      const k = known.get(address), failed = (k?.failed ?? 0) + 1;
      known.set(address, { status: failed < 2 ? k?.status : undefined, checked: true, failed });
    }).finally(() => busy.delete(address));
    busy.set(address, work);
    return work;
  };
  const checkAll = async () => {
    const all = servers();
    for (const a of known.keys()) if (!all.some((s) => s.address === a)) known.delete(a);
    await Promise.all(all.map((s) => check(s.address)));
  };

  /** The last 24 hours as bars. */
  function chart(address: string) {
    const now = Math.floor(Date.now() / HOUR), list = Array.from({ length: SHOWN }, (_, i) => hours[address]?.[now - SHOWN + 1 + i] ?? 0), most = Math.max(...list);
    if (!most) return;
    const label = tr`Most players in the last 24 hours: ${fmt(most)}`;
    return html`<svg class="mc-hours" viewBox="0 0 96 20" preserveAspectRatio="none" role="img" aria-label="${label}"><title>${label}</title>${list.map((n, i) => { const h = n ? Math.max(2, Math.round(n / most * 20)) : 1; return html`<rect x="${i * 4}" y="${20 - h}" width="3" height="${h}"${!n && html` class="none"`}/>`; })}</svg>`;
  }
  function box() {
    const list = servers();
    if (!list.length) return;
    return html`<ul class="mc-servers">${list.map(({ name, address }) => {
      const k = known.get(address), s = k?.status;
      if (!k) void check(address);
      return html`<li><p class="mc-name"><b>${name}</b> ${s ? html`<span class="tag mc-on">Online</span>` : k?.checked ? html`<span class="tag bad">Offline</span>` : html`<span class="tag">Checking …</span>`}</p>
        ${s && html`<p class="mc-count"><b>${fmt(s.players)}</b> ${tr`of ${fmt(s.max)} players`}</p>${s.max > 0 && html`<progress max="${s.max}" value="${Math.min(s.players, s.max)}" aria-label="${tr("Players online")}"></progress>`}
          ${s.text && html`<p class="hint">${s.text}</p>`}${api.option("names") === "1" && s.names.length > 0 && html`<p class="hint">${tr`Playing: ${s.names.join(", ")}`}</p>`}`}
        ${chart(address)}
        <p class="mc-join"><code>${address}</code><button type="button" class="btn quiet small" data-mc-copy="${address}" data-done="${tr("Copied")}" hidden>Copy</button></p>${s?.version && html`<p class="hint">${tr`Version ${s.version}`}</p>`}</li>`;
    })}</ul>`;
  }
  return { box, checkAll };
}
