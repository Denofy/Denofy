import test from "node:test";
import assert from "node:assert/strict";
import { readable, renderMarkdown, withoutSpoilers } from "../src/markdown.ts";

const known = (n: string) => (n.toLowerCase() === "mara" ? { id: 7, username: "Mara" } : undefined);
const md = (s: string) => renderMarkdown(s, known).html.trim();

test("Basic formatting", () => {
  assert.equal(md("**bold** and *italic* and `a<b`"), "<p><strong>bold</strong> and <em>italic</em> and <code>a&lt;b</code></p>");
  assert.equal(md("snake_case_name"), "<p>snake_case_name</p>");
  assert.equal(md(String.raw`\*not italic\*`), "<p>*not italic*</p>");
  assert.equal(md("- a\n- b"), "<ul><li>a</li><li>b</li></ul>");
  assert.equal(md("3. a\n4. b"), '<ol start="3"><li>a</li><li>b</li></ol>');
  assert.equal(md("- a\n  - b"), "<ul><li>a\n<ul><li>b</li></ul></li></ul>");
  assert.equal(md("```js\n<x>\n```"), '<pre><code data-lang="js">&lt;x&gt;</code></pre>');
  assert.match(md("> outer\n> > inner"), /<blockquote><p>outer<\/p>\n<blockquote><p>inner<\/p>/);
});

test("Mentions only for existing members, not inside code", () => {
  const r = renderMarkdown("Hello @mara and @nobody, `@mara`", known);
  assert.deepEqual(r.mentions, [7]);
  assert.equal((r.html.match(/class="mention"/g) ?? []).length, 1);
  assert.deepEqual(renderMarkdown("mail@mara.example", known).mentions, []);
});

test("Injected HTML and script links have no effect", () => {
  const evil = [
    "<script>alert(1)</script>", '<img src=x onerror="alert(1)">', "[x](javascript:alert(1))", "[x](//evil.example)", "[x](/\\evil.example)",
    '![" onerror="alert(1)](https://a.example/x.png)', '[x](https://a.example/"onmouseover="alert(1))', "**<b onclick=x>**", "> <svg onload=x>",
    "```\"><script>x\n</code><script>\n```", '![x](https://a.example/`"onerror=x`)', "https://a.example/<script>",
  ];
  for (const s of evil) {
    const out = md(s);
    // Strip everything the renderer may create itself; no tag may be left over.
    const rest = out.replace(/<\/?(?:p|strong|em|del|code|pre|ul|ol|li|blockquote|h[3-6]|br|hr)>/g, "")
      .replace(/<a href="(?:https?:\/\/|\/(?![\/\\]))[^"<>]*"(?: rel="nofollow ugc noopener" target="_blank")?>|<\/a>/g, "")
      .replace(/<img src="https:\/\/[^"<>]*" alt="[^"<>]*" loading="lazy" referrerpolicy="no-referrer">/g, "");
    assert.doesNotMatch(rest, /[<>]/, `${s} => ${out}`);
  }
});

test("Long, malicious input stays fast", () => {
  for (const s of ["*", "**a", "_a ", "[", "[a](", "`", "> ", "@aaa", "~~a", "- ", "https://", "  - a\n", "![a](https://"]) {
    const t = performance.now();
    renderMarkdown(s.repeat(Math.floor(20_000 / s.length)), known);
    const ms = performance.now() - t;
    assert.ok(ms < 500, `${JSON.stringify(s)}: ${ms.toFixed(0)} ms`);
  }
});

test("Readable text without markup", () => {
  assert.equal(readable("So **both sides** get *air*, ~~no~~ and `**raw**`, 5 * 3 * 2"), "So both sides get air, no and **raw**, 5 * 3 * 2", "code keeps its characters");
  assert.equal(readable("## Plan\n\n- one\n- two\n\n> said **x**\n\n| a | b |\n|---|---|\n| 1 | 2 |"), "Plan one two said x a b 1 2");
  assert.equal(readable("[the plan](https://x.example/a) ![Oak & ash](/file/abcdefghijklmnopqrstuv.png) ![](/file/abcdefghijklmnopqrstuv.png) [plan.pdf](/file/abcdefghijklmnopqrstuv.pdf)"), "the plan Oak & ash plan.pdf");
  assert.equal(readable("https://youtu.be/abcdefghijk"), "https://youtu.be/abcdefghijk"); assert.equal(readable("<b>&lt; it's</b> \\*star\\* @Mara"), "<b>&lt; it's</b> *star* @Mara", "nothing is decoded twice");
});

test("An escaped sign doesn't end italic, bold or deleted text", () => {
  assert.equal(md(String.raw`*a \* b*`), "<p><em>a * b</em></p>");
  assert.equal(md(String.raw`*\*grins\**`), "<p><em>*grins*</em></p>");
  assert.equal(md(String.raw`_a \_ b_ and ~~c \~ d~~`), "<p><em>a _ b</em> and <del>c ~ d</del></p>");
  assert.equal(md(String.raw`*a \\* b`), String.raw`<p><em>a \</em> b</p>`, "the backslash itself is escaped");
});

test("Addresses keep brackets that come in pairs", () => {
  const href = (s: string) => [...md(s).matchAll(/href="([^"]*)"/g)].map((m) => m[1]).join(" "), wiki = "https://en.wikipedia.org/wiki/Python_(programming_language)";
  for (const s of [wiki, `See ${wiki}.`, `(${wiki})`, `(see ${wiki}).`, `[Python](${wiki})`, `([Python](${wiki}))`, `**[Python](${wiki})**`]) assert.equal(href(s), wiki, s);
  assert.equal(href("(https://a.example/x)"), "https://a.example/x");
  assert.equal(href("[a](/topic/1)(b)"), "/topic/1");
  assert.equal(href("[a](/x_(y)_z) [b](/z)"), "/x_(y)_z /z");
  assert.equal(href("[a](/x(y)"), "", "one that is never closed is no address");
  assert.equal(href("![x](https://a.example/b_(c).png)"), ""); assert.match(md("![x](https://a.example/b_(c).png)"), /src="https:\/\/a\.example\/b_\(c\)\.png"/);
  for (const s of ["[a](/(", "[a](/(b)", "https://a(", "(a)", "[a](/x(y)z", "\\", "*\\", "*a\\"]) { const t = performance.now(); md(s.repeat(20_000 / s.length)); assert.ok(performance.now() - t < 500, s); }
});

test("The search sees no more than a reader who opens nothing", () => {
  const hidden = [
    "::: spoiler Outer\n::: spoiler Inner\none\n:::\nzebra\n:::", "- The end\n    ::: spoiler x\n    zebra\n    :::", "1. a\n2. ::: spoiler\n   zebra\n   :::", "> ::: spoiler\n> zebra\n> :::", "> - a\n>     ::: spoiler x\n>     zebra",
    "::: spoiler\n    :::\nzebra\n:::", "::: spoiler\n> :::\nzebra\n:::", "- a | b\n- | -\n   ::: spoiler\nzebra\n:::", "::: spoiler\r\nzebra\r\n:::", "::: spoiler\nzebra",
  ];
  for (const s of hidden) {
    const seen = withoutSpoilers(`before\n\n${s}\n\nafter`);
    assert.doesNotMatch(seen, /zebra/, s); assert.match(seen, /before/, s);
    if (!/zebra$/.test(s) || s.startsWith(">")) assert.match(seen, /after/, s);
  }
  for (const s of ["```\n::: spoiler\nzebra\n:::\n```", "- a\n- b\n\n::: spoiler\nx\n:::\nzebra", "    ::: spoiler\nzebra"]) assert.match(withoutSpoilers(s), /zebra/, s);
  assert.equal(readable(withoutSpoilers("- a\n    - b\n\n> c\n\n::: spoiler\nx\n:::\n3. d")), "a b c d");
});

test("A short text never becomes a very long page, and asks for no more than it needs", () => {
  const wide = `${"a|".repeat(20)}\n${"-|".repeat(20)}\n`, long = md(wide + "|\n".repeat(9900));
  assert.ok(long.length < 1_000_000, `${long.length} characters`);
  assert.match(md("a|b|c\n-|-|-:\n1|2|3\n1|2\n1|"), /<tr><td>1<\/td><td>2<\/td><td class="end">3<\/td><\/tr><tr><td>1<\/td><td>2<\/td><td><\/td><\/tr><tr><td>1<\/td><td colspan="2"><\/td><\/tr>/);
  const asked: string[] = [], names = Array.from({ length: 3000 }, (_, i) => `@n${i}`).join(" ");
  const r = renderMarkdown(`@mara @mara ${names} @mara`, (n) => { asked.push(n); return known(n); });
  assert.equal(asked.length, 100); assert.equal(asked.filter((n) => n === "mara").length, 1);
  assert.equal(r.html.match(/class="mention"/g)!.length, 3);
});
