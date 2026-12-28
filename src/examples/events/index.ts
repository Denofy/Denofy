import { tr, type Extension } from "../../../src/extension.ts";

export default {
  setup(api) {
    api.settings([{ name: "every", label: "Say thank you after this many solutions", type: "number", value: "5", min: 1, max: 1000 }]);
    api.tables(["CREATE TABLE thanks (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, solved INTEGER NOT NULL)"]);
    api.personal({
      export: (id) => api.db.get("SELECT solved FROM thanks WHERE user_id = ?", id),
      erase: (id) => { api.db.run("DELETE FROM thanks WHERE user_id = ?", id); },
    });

    // Events come after saving. They only name numbers, and api.about knows the rest
    api.on("topic.solved", ({ postId }) => {
      const post = api.about("post", postId), topic = post && api.about("topic", post.topic_id);
      if (!post || !topic || post.author.id === topic.author.id) return;
      api.db.run("INSERT INTO thanks (user_id, solved) VALUES (?, 1) ON CONFLICT (user_id) DO UPDATE SET solved = thanks.solved + 1", post.author.id);
      const solved = Number(api.db.value("SELECT solved FROM thanks WHERE user_id = ?", post.author.id));
      // The text is a function, because it is called in the language of the member
      if (solved % Number(api.option("every")) === 0) api.alert(post.author.id, () => tr`You have solved ${solved} topics. Thank you!`, `/post/${postId}`);
    });
  },
} satisfies Extension;
