// Starts the statistics and ads that are turned on. The page only brings this file along if the visitor may be counted, see src/services.ts.
const it = JSON.parse(document.currentScript.dataset.services), on = (id) => it.ids.includes(id);
function load(src, data = {}, more = {}) {
  const script = Object.assign(document.createElement("script"), { src, async: true, ...more });
  for (const [k, v] of Object.entries(data)) script.setAttribute(`data-${k}`, v);
  document.head.append(script);
}

if (on("ga") || on("ads")) {
  window.dataLayer = window.dataLayer || [];
  const gtag = window.gtag = function () { dataLayer.push(arguments); }, yes = (x) => x ? "granted" : "denied";
  gtag("consent", "default", { analytics_storage: yes(on("ga")), ad_storage: yes(on("ads")), ad_user_data: yes(on("ads")), ad_personalization: "denied" });
  gtag("js", new Date());
  if (on("ga")) gtag("config", it.gaId, { cookie_domain: "none" });
  if (on("ads")) gtag("config", it.adsId);
  if (it.joined && on("ga")) gtag("event", "sign_up", { send_to: it.gaId });
  if (it.joined && on("ads") && it.adsLabel) gtag("event", "conversion", { send_to: `${it.adsId}/${it.adsLabel}` });
  load(`https://www.googletagmanager.com/gtag/js?id=${on("ga") ? it.gaId : it.adsId}`);
}
if (on("matomo")) {
  window._paq = [["disableCookies"], ["trackPageView"], ["enableLinkTracking"], ["setTrackerUrl", `${it.matomoUrl}matomo.php`], ["setSiteId", it.matomoSite]];
  load(`${it.matomoUrl}matomo.js`);
}
if (on("plausible")) {
  // Newer addresses (pa-….js) wait for init(), older ones read the domain
  const p = window.plausible = window.plausible || function () { (p.q = p.q || []).push(arguments); };
  p.init = p.init || ((o) => { p.o = o || {}; }); p.init();
  load(it.plausibleUrl, { domain: location.hostname });
}
if (on("umami")) load(it.umamiUrl, { "website-id": it.umamiSite });
if (on("cloudflare")) load("https://static.cloudflareinsights.com/beacon.min.js", { "cf-beacon": JSON.stringify({ token: it.cloudflareToken }) });
if (on("adsense")) {
  const ads = window.adsbygoogle = window.adsbygoogle || [];
  ads.requestNonPersonalizedAds = 1;
  for (const _ of document.querySelectorAll("ins.adsbygoogle")) ads.push({});
  load(`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${it.adsenseId}`, {}, { crossOrigin: "anonymous" });
}
