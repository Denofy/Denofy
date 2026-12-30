import { html, raw } from "../html.ts";
import { tr } from "../i18n.ts";

/** The way from an empty server to a forum. The first two are in installer.ts, which has no database yet. */
const STEPS = ["Check", "Database", "Your account", "First steps"];
export const installSteps = (now: number) => html`<ol class="steps install" aria-label="Steps">${STEPS.map((s, i) => html`<li${i + 1 === now && raw(' aria-current="step"')}><b>${i + 1}</b><span>${tr(s)}</span></li>`)}</ol>`;
