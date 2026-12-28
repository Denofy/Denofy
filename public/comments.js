// For other websites: shows the comments of the forum below an article. Put it beside <div data-denofy-comments></div>.
(() => {
  const forum = new URL(document.currentScript.src).origin;
  for (const box of document.querySelectorAll("[data-denofy-comments]")) {
    if (box.firstElementChild) continue;
    const main = document.querySelector('link[rel="canonical"]'), frame = document.createElement("iframe");
    const look = box.dataset.look ? `&look=${encodeURIComponent(box.dataset.look)}` : "";
    frame.src = `${forum}/comments/below?url=${encodeURIComponent(box.dataset.url || (main && main.href) || location.href)}${look}`;
    frame.title = box.dataset.title || "Comments"; frame.loading = "lazy";
    frame.style.cssText = "display:block;width:100%;height:240px;border:0;color-scheme:normal";
    addEventListener("message", (e) => { if (e.origin === forum && e.source === frame.contentWindow && e.data && Number.isFinite(e.data.denofyHeight)) frame.style.height = `${Math.min(Math.max(80, e.data.denofyHeight), 60000)}px`; });
    box.append(frame);
  }
})();
