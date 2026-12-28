/**
 * Statistics and advertising by others, all off at first, see /admin/services. Until a visitor agrees, nothing of it is loaded.
 * It only comes to pages everybody can read, never to the team, because its scripts could do there what the reader may do.
 */
import type { Ctx } from "./http.ts";
import { config } from "./config.ts";
import { tr } from "./i18n.ts";
import { settings } from "./settings.ts";

type Values = ReturnType<typeof settings>;
interface Service {
  name: string; kind: "count" | "ads"; /** Sets cookies, so visitors are always asked. */ cookies?: boolean;
  /** The values it needs, by setting. The first ones have to be there. */ needs: (keyof Values)[];
  /** What pages may load on top: scripts, connections, pictures, frames. */ sources: (s: Values) => { script?: string; connect?: string; img?: string; frame?: string };
}
const TAGS = "https://www.googletagmanager.com", at = (address: string) => URL.canParse(address) ? new URL(address).origin : "";
export const SERVICES = {
  ga: { name: "Google Analytics", kind: "count", cookies: true, needs: ["gaId"], sources: () => ({ script: TAGS, connect: `${TAGS} https://*.google-analytics.com https://*.google.com`, img: `${TAGS} https://*.google-analytics.com` }) },
  matomo: { name: "Matomo", kind: "count", needs: ["matomoUrl", "matomoSite"], sources: (s) => ({ script: at(s.matomoUrl), connect: at(s.matomoUrl), img: at(s.matomoUrl) }) },
  plausible: { name: "Plausible", kind: "count", needs: ["plausibleUrl"], sources: (s) => ({ script: at(s.plausibleUrl), connect: at(s.plausibleUrl) }) },
  umami: { name: "Umami", kind: "count", needs: ["umamiUrl", "umamiSite"], sources: (s) => ({ script: at(s.umamiUrl), connect: at(s.umamiUrl) + (at(s.umamiUrl) === "https://cloud.umami.is" ? " https://gateway.umami.is" : "") }) },
  cloudflare: { name: "Cloudflare Web Analytics", kind: "count", needs: ["cloudflareToken"], sources: () => ({ script: "https://static.cloudflareinsights.com", connect: "https://cloudflareinsights.com" }) },
  // Google also uses the domain of the visitor's country, and those can't be named with a pattern
  ads: { name: "Google Ads", kind: "ads", cookies: true, needs: ["adsId"], sources: () => ({ script: `${TAGS} https://www.googleadservices.com https://googleads.g.doubleclick.net https://www.google.com`, connect: "https:", img: "https:", frame: `${TAGS} https://td.doubleclick.net` }) },
  adsense: { name: "Google AdSense", kind: "ads", cookies: true, needs: ["adsenseId"], sources: () => ({ connect: "https:", img: "https:", frame: "https:" }) },
} satisfies Record<string, Service>;
export type ServiceId = keyof typeof SERVICES;
const IDS = Object.keys(SERVICES) as ServiceId[];
const about = (id: ServiceId): Service => SERVICES[id];
export const nameOf = (id: ServiceId): string => tr(SERVICES[id].name);

/** What is turned on and has everything it needs. */
export function active(): ServiceId[] {
  const s = settings(), on = s.services.split(",");
  return config.safeMode ? [] : IDS.filter((id) => on.includes(id) && about(id).needs.every((k) => s[k]));
}
const inTeam = (c: Ctx) => c.access.areas.size > 0 || c.access.moderatesAny;
/** What this visitor is asked about. */
export const askedFor = (c: Ctx): ServiceId[] => inTeam(c) ? [] : active().filter((id) => about(id).cookies || settings().servicesAsk !== "0");
/** The answer is kept with what it was about, so that a new service means a new question. */
export const answerOf = (yes: boolean, ids: ServiceId[]) => `${yes ? "yes" : "no"}.${ids.join(".")}`;
function answered(c: Ctx): { yes: boolean; ids: string[] } { const [word, ...ids] = c.cookie("cookies").split("."); return { yes: word === "yes", ids }; }
/** Whether the question is still open. */
export function open(c: Ctx): boolean { const { ids } = answered(c); return askedFor(c).some((id) => !ids.includes(id)); }
export const agreed = (c: Ctx): boolean => answered(c).yes && !open(c);

/** What this page loads. `shared` = everybody can read it. */
export function loaded(c: Ctx, shared: boolean): ServiceId[] {
  if (!shared || inTeam(c) || /^\/(contact|report)\b/.test(c.path)) return [];
  const asked = askedFor(c), { yes, ids } = answered(c);
  return active().filter((id) => !asked.includes(id) || (yes && ids.includes(id)));
}
/** What public/services.js needs to know. */
export function forScript(ids: ServiceId[], joined: boolean): string {
  const s = settings(), keys = new Set(ids.flatMap((id) => about(id).needs));
  if (ids.includes("ads")) keys.add("adsLabel");
  return JSON.stringify({ ids, joined, ...Object.fromEntries([...keys].map((k) => [k, s[k]])) });
}
export function policy(csp: string, ids: ServiceId[], nonce: string): string {
  const s = settings(), all = ids.map((id) => about(id).sources(s));
  for (const part of ["script", "connect", "img", "frame"] as const) {
    const more = [...new Set(all.flatMap((x) => x[part]?.split(" ") ?? []))].join(" ");
    if (more) csp = csp.replace(`${part}-src 'self'`, `${part}-src 'self' ${more}`);
  }
  // Google names no hosts for its ads and only supports this, see support.google.com/adsense/answer/16283098
  return !ids.includes("adsense") ? csp : csp.replace(/script-src [^;]*/, `script-src 'nonce-${nonce}' 'strict-dynamic' 'unsafe-eval' https:`).replace("style-src 'self'", "style-src 'self' 'unsafe-inline'").replace("font-src 'self'", "font-src 'self' https: data:").replace("media-src 'self'", "media-src 'self' https: blob:");
}
/** Cookies that the services left behind. */
export const leftovers = (c: Ctx): string[] => [...String(c.req.headers.cookie ?? "").matchAll(/(?:^|;\s*)((?:_ga|_gid|_gat|_gcl|_gac|_pk_|__gads|__gpi|__eoi)[\w.-]*)=/g)].map((m) => m[1]);
