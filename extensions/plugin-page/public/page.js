/* Uploading a plugin or theme: drop it anywhere on the page, see how far it is, and go on by itself. Without this script the form does the same. */
const box = document.querySelector("[data-ad-drop]");
if (box) {
  const input = box.querySelector("input[type=file]"), pick = box.querySelector(".ad-pick"), load = box.querySelector(".ad-load"), bar = load.querySelector("progress"), status = load.querySelector("[role=status]"), wrong = box.querySelector(".ad-error"), words = box.dataset;
  const idle = (error = "") => {
    load.hidden = true; pick.hidden = false; input.value = ""; box.ariaBusy = "false";
    wrong.replaceChildren(...(error ? [Object.assign(document.createElement("p"), { className: "note bad", textContent: error })] : []));
  };
  const send = (file) => {
    if (!file || box.ariaBusy === "true") return;
    if (file.size > Number(words.adDrop) * 1048576) return idle(words.large);
    wrong.replaceChildren(); box.ariaBusy = "true"; pick.hidden = true; load.hidden = false; bar.value = 0; status.textContent = words.sending;
    const to = new URL(box.action), r = new XMLHttpRequest();
    to.searchParams.set("name", file.name);
    r.open("POST", to); r.setRequestHeader("Accept", "application/json"); r.setRequestHeader("Content-Type", "application/octet-stream");
    r.upload.addEventListener("progress", (e) => { if (e.lengthComputable) bar.value = e.loaded / e.total * 100; });
    r.upload.addEventListener("load", () => { bar.removeAttribute("value"); status.textContent = words.checking; });
    r.addEventListener("load", () => {
      let answer = {};
      try { answer = JSON.parse(r.responseText); } catch { /* not from the forum */ }
      if (r.status === 200 && answer.to) location.assign(answer.to); else idle(answer.error || words.failed);
    });
    r.addEventListener("error", () => idle(words.failed));
    r.send(file);
  };
  box.classList.add("ready"); pick.hidden = false;
  pick.querySelector("button").addEventListener("click", () => input.click());
  input.addEventListener("change", () => send(input.files[0]));
  const files = (e) => e.dataTransfer?.types.includes("Files");
  let depth = 0;
  document.addEventListener("dragenter", (e) => { if (files(e)) { depth++; box.classList.add("over"); } });
  document.addEventListener("dragleave", (e) => { if (files(e) && --depth <= 0) { depth = 0; box.classList.remove("over"); } });
  document.addEventListener("dragover", (e) => { if (files(e)) e.preventDefault(); });
  document.addEventListener("drop", (e) => { if (!files(e)) return; e.preventDefault(); depth = 0; box.classList.remove("over"); send(e.dataTransfer.files[0]); });
  // Coming back with the browser's button
  addEventListener("pageshow", (e) => { if (e.persisted) idle(); });
}
