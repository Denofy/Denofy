import { html, type Ctx, type Extension } from "../../../src/extension.ts";

export default {
  setup(api) {
    // For administrators, under Admin, Extensions. 1 are guests, 2 members, 3 moderators and 4 administrators
    api.settings([{ name: "who", label: "Who can see the tools?", type: "groups", value: "1,2,3,4" }]);
    // For every member, in their own settings. The forum stores it, exports it and deletes it with the account
    api.memberSettings([
      { name: "tool", label: "Your favourite tool", hint: "Shown beside your posts. Leave it empty to show nothing.", max: 40 },
      { name: "profile", label: "Also show it on my profile", type: "yesno", value: "1" },
    ]);
    const tool = (c: Ctx, userId: number) => {
      const name = api.allowed(c, "who") && api.memberOption(userId, "tool");
      return name && html`<p class="hint">Favourite tool: ${name}</p>`;
    };
    api.block("post.author", (c, { post }) => tool(c, post.user_id));
    api.block("member.top", (c, { member }) => api.memberOption(member.id, "profile") === "1" && tool(c, member.id));
  },
} satisfies Extension;
