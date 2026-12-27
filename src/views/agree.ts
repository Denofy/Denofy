/** What new members agree to, and what everybody agrees to again after a change. The same boxes in both places. */
import type { Form } from "../http.ts";
import { html, type Raw } from "../html.ts";
import { toAgree } from "../pages.ts";

/** Terms and rules are agreed to. The privacy policy only informs, so members confirm that they have read it. */
export function agreeBoxes(pages = toAgree()): Raw {
  const terms = pages.includes("terms"), rules = pages.includes("rules");
  const box = (name: string, label: Raw) => html`<label class="check"><input type="checkbox" name="${name}" required> <span>${label}</span></label>`;
  return html`${terms && rules ? box("rules", html`I agree to the <a href="/terms" target="_blank">terms of use</a> and the <a href="/rules" target="_blank">rules</a>`)
    : terms ? box("rules", html`I agree to the <a href="/terms" target="_blank">terms of use</a>`)
    : rules && box("rules", html`I agree to the <a href="/rules" target="_blank">rules</a>`)}
    ${pages.includes("privacy") && box("privacy", html`I have read the <a href="/privacy" target="_blank">privacy policy</a>`)}`;
}
/** Returns an error message or an empty string. */
export function notAgreed(f: Form, pages = toAgree()): string {
  return (pages.includes("terms") || pages.includes("rules")) && !f.has("rules") ? "Please agree to the terms and rules to continue."
    : pages.includes("privacy") && !f.has("privacy") ? "Please confirm that you have read the privacy policy." : "";
}
