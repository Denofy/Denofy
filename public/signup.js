// At sign-up, instead of the question: a calculation beside the page, or the box by Google or Cloudflare. If neither works, the question comes back.
export function start(form, box, tr) {
  const question = box.querySelector("[data-question]"), input = question.querySelector("input"), kind = box.dataset.check;
  const line = document.createElement("p"), proof = Object.assign(document.createElement("input"), { type: "hidden", name: "calc" });
  line.className = "hint"; line.setAttribute("role", "status");
  const ask = (yes) => { question.hidden = !yes; if (input) { input.required = yes; input.disabled = !yes; } };
  function giveUp() { ask(true); line.remove(); form.ready = undefined; }
  function link() { if (!input) return ""; const b = Object.assign(document.createElement("button"), { type: "button", className: "plain link", textContent: tr("Answer a question instead") }); b.addEventListener("click", () => { giveUp(); clearTimeout(late); worker?.terminate(); instead?.(); frame?.remove(); input.focus(); }); return b; }
  let frame, worker, late, instead;

  if (kind === "calc") {
    box.append(proof, line);
    const go = (task) => {
      proof.value = ""; line.replaceChildren(tr("Your browser is doing a small calculation. It keeps out automated sign-ups."), " ", link()); ask(false);
      worker?.terminate(); worker = new Worker(new URL("calc.js", import.meta.url), { type: "module" });
      form.ready = new Promise((ok) => {
        // Some browsers never start it and don't say so. The question must not wait for that.
        clearTimeout(late); late = setTimeout(() => { worker.terminate(); giveUp(); ok(); }, 20000); instead = ok;
        worker.onmessage = (e) => { clearTimeout(late); proof.value = e.data; line.textContent = tr("The calculation for sign-up is done."); ok(); };
        worker.onerror = () => { clearTimeout(late); giveUp(); ok(); };
        worker.postMessage(task);
      });
    };
    go(box.dataset.task);
    // After an answer with a mistake in it, the page brings a new task along
    form.again = (page) => { const task = page.querySelector?.("[data-check]")?.dataset.task; if (task && question.hidden) go(task); };
    return;
  }
  frame = document.createElement("div"); frame.className = "captcha";
  box.append(frame, line);
  const cloudflare = kind === "turnstile";
  window.denofyCaptcha = () => {
    try { const api = cloudflare ? turnstile : grecaptcha, id = api.render(frame, { sitekey: box.dataset.task, theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light" }); form.again = () => { if (question.hidden) api.reset(id); }; ask(false); line.replaceChildren(link()); } catch { giveUp(); }
  };
  const script = Object.assign(document.createElement("script"), { src: cloudflare ? "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=denofyCaptcha&render=explicit" : `https://www.google.com/recaptcha/api.js?onload=denofyCaptcha&render=explicit&hl=${document.documentElement.lang}`, async: true });
  script.onerror = giveUp;
  document.head.append(script);
}
