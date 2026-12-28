import test from "node:test";
import assert from "node:assert/strict";
import { forum } from "../../../src/testing.ts";

const f = await forum(), wood = f.area("Wood"), anna = await f.member("Anna"), ben = await f.member("Ben");
const topic = await f.topic(anna, wood, "Which saw?");
const choose = (tool: string, more = {}) => anna.post(`/account/extensions/${process.env.EXTENSION}`, { "s-tool": tool, "s-profile": "1", ...more });

test("The tool stands beside posts, and is escaped", async () => {
  assert.doesNotMatch((await ben.get(`/topic/${topic}`)).text, /Favourite tool/);
  assert.equal((await choose("<b>Hammer</b>")).status, 303);
  assert.match((await ben.get(`/topic/${topic}`)).text, /Favourite tool: &lt;b&gt;Hammer/);
});

test("Members decide about their profile, administrators about who sees it at all", async () => {
  await choose("Saw", { "s-profile": "0" });
  assert.doesNotMatch((await ben.get(`/member/${anna.id}`)).text, /Favourite tool/);
  await choose("Saw");
  assert.match((await f.guest.get(`/member/${anna.id}`)).text, /Favourite tool: Saw/);
  f.set({ who: "2" });
  assert.doesNotMatch((await f.guest.get(`/member/${anna.id}`)).text, /Favourite tool/);
  assert.match((await ben.get(`/member/${anna.id}`)).text, /Favourite tool: Saw/);
});
