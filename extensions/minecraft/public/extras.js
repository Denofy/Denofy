// The button only appears where copying is possible
if (navigator.clipboard) for (const b of document.querySelectorAll("[data-mc-copy]")) {
  const text = b.textContent;
  b.hidden = false;
  b.addEventListener("click", async () => {
    await navigator.clipboard.writeText(b.dataset.mcCopy);
    b.textContent = b.dataset.done;
    setTimeout(() => { b.textContent = text; }, 2000);
  });
}
