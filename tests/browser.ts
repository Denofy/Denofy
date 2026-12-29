/** A browser for tests, see src/testing.ts. Tests of extensions use the same one. */
import { Browser as Real } from "../src/testing.ts";
export { listen, usePort, type Answer } from "../src/testing.ts";

/** In a forum it sets up, new members can sign up and post right away. What a new forum really starts with is in signup-check.test.ts. */
export class Browser extends Real {
  override async post(path: string, body: Record<string, string> = {}, headers = {}) {
    const r = await super.post(path, body, headers);
    if (path === "/setup" && r.status === 303) (await import("../src/settings.ts")).saveSettings({ approval: "0", signupCheck: "" });
    return r;
  }
}
