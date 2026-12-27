/**
 * Draws the pictures and the pixel font of extensions/minecraft/ into its folder public/: node tools/minecraft-art.ts
 * Everything is made here from scratch. Nothing comes from the game, so all of it is under the licence of Denofy.
 */
import { writeFileSync } from "node:fs";
import { brotliCompressSync, constants, crc32, deflateSync } from "node:zlib";

const OUT = new URL("../extensions/minecraft/public/", import.meta.url);

/* ---------- Pictures ---------- */

/** The same numbers on every run, so that the files only change when something here does. */
let seed = 7;
const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** A PNG of shades with transparency. Every pixel becomes a square of `scale`, so that it stays sharp on fine screens. */
function png(width: number, height: number, scale: number, at: (x: number, y: number) => [grey: number, alpha: number]): Buffer {
  const cells = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => at(x, y)));
  const rows = cells.flatMap((row) => Array.from({ length: scale }, () => Buffer.from([0, ...row.flatMap((p) => Array.from({ length: scale }, () => p).flat())])));
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width * scale, 0); head.writeUInt32BE(height * scale, 4); head.set([8, 4, 0, 0, 0], 8); // 8 bits, grey with alpha
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(rows), { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
/** Grass in clumps, growing upwards from the lower edge. Two clumps beside each other never have the same height. */
const BLADES: number[] = [];
while (BLADES.length < 32) { const last = BLADES.at(-1), high = [1, 2, 3].filter((n) => n !== last)[Math.floor(chance() * 2)]; BLADES.push(...Array(high === 3 ? 1 : 2 + Math.floor(chance() * 2)).fill(high)); }
writeFileSync(new URL("turf.png", OUT), png(32, 3, 8, (x, y) => [0, 3 - y <= BLADES[x] ? 255 : 0]));
/** Large squares that get rarer and fainter further down. */
writeFileSync(new URL("fade.png", OUT), png(16, 5, 24, (_, y) => [128, chance() < 0.95 - y * 0.2 ? 24 - y * 4 : 0]));

/* ---------- Letters ---------- */

/** Rows from the top of a capital downwards, 7 to the baseline and up to 2 below it. */
const LETTERS: Record<string, string> = {
  A: ".###. #...# #...# ##### #...# #...# #...#", B: "####. #...# #...# ####. #...# #...# ####.", C: ".###. #...# #.... #.... #.... #...# .###.",
  D: "####. #...# #...# #...# #...# #...# ####.", E: "##### #.... #.... ###.. #.... #.... #####", F: "##### #.... #.... ###.. #.... #.... #....",
  G: ".#### #.... #.... #..## #...# #...# .###.", H: "#...# #...# #...# ##### #...# #...# #...#", I: "### .#. .#. .#. .#. .#. ###",
  J: "....# ....# ....# ....# ....# #...# .###.", K: "#...# #..#. #.#.. ##... #.#.. #..#. #...#", L: "#.... #.... #.... #.... #.... #.... #####",
  M: "#...# ##.## #.#.# #.#.# #...# #...# #...#", N: "#...# ##..# ##..# #.#.# #..## #..## #...#", O: ".###. #...# #...# #...# #...# #...# .###.",
  P: "####. #...# #...# ####. #.... #.... #....", Q: ".###. #...# #...# #...# #.#.# #..#. .##.#", R: "####. #...# #...# ####. #.#.. #..#. #...#",
  S: ".#### #.... #.... .###. ....# ....# ####.", T: "##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..", U: "#...# #...# #...# #...# #...# #...# .###.",
  V: "#...# #...# #...# #...# .#.#. .#.#. ..#..", W: "#...# #...# #...# #.#.# #.#.# ##.## #...#", X: "#...# #...# .#.#. ..#.. .#.#. #...# #...#",
  Y: "#...# #...# .#.#. ..#.. ..#.. ..#.. ..#..", Z: "##### ....# ...#. ..#.. .#... #.... #####",
  a: "..... ..... .###. ....# .#### #...# .####", b: "#.... #.... ####. #...# #...# #...# ####.", c: ".... .... .### #... #... #... .###",
  d: "....# ....# .#### #...# #...# #...# .####", e: "..... ..... .###. #...# ##### #.... .####", f: "..## .#.. ###. .#.. .#.. .#.. .#..",
  g: "..... ..... .#### #...# #...# #...# .#### ....# .###.", h: "#.... #.... ####. #...# #...# #...# #...#", i: "# . # # # # #",
  j: "..# ... ..# ..# ..# ..# ..# ..# ##.", k: "#... #... #..# #.#. ##.. #.#. #..#", l: "#. #. #. #. #. #. .#",
  m: "..... ..... ####. #.#.# #.#.# #.#.# #.#.#", n: "..... ..... ####. #...# #...# #...# #...#", o: "..... ..... .###. #...# #...# #...# .###.",
  p: "..... ..... ####. #...# #...# #...# ####. #.... #....", q: "..... ..... .#### #...# #...# #...# .#### ....# ....#", r: ".... .... #.## ##.. #... #... #...",
  s: ".... .... .### #... .##. ...# ###.", t: ".#.. .#.. ###. .#.. .#.. .#.. ..##", u: "..... ..... #...# #...# #...# #...# .####",
  v: "..... ..... #...# #...# #...# .#.#. ..#..", w: "..... ..... #...# #.#.# #.#.# #.#.# .#.#.", x: "..... ..... #...# .#.#. ..#.. .#.#. #...#",
  y: "..... ..... #...# #...# #...# #...# .#### ....# .###.", z: "..... ..... ##### ...#. ..#.. .#... #####",
  0: ".###. #...# #..## #.#.# ##..# #...# .###.", 1: ".#. ##. .#. .#. .#. .#. ###", 2: ".###. #...# ....# ..##. .#... #.... #####",
  3: ".###. #...# ....# ..##. ....# #...# .###.", 4: "...## ..#.# .#..# #...# ##### ....# ....#", 5: "##### #.... ####. ....# ....# #...# .###.",
  6: "..##. .#... #.... ####. #...# #...# .###.", 7: "##### ....# ....# ...#. ..#.. ..#.. ..#..", 8: ".###. #...# #...# .###. #...# #...# .###.",
  9: ".###. #...# #...# .#### ....# ...#. .##..",
  ".": ". . . . . . #", ",": ".. .. .. .. .. .. .# #.", ":": ". . # . . . #", ";": ".. .. .# .. .. .. .# #.", "!": "# # # # # . #", "?": ".###. #...# ....# ..##. ..#.. ..... ..#..",
  "-": "... ... ... ### ... ... ...", "_": "..... ..... ..... ..... ..... ..... ..... #####", "+": "..... ..#.. ..#.. ##### ..#.. ..#.. .....", "=": ".... .... #### .... #### .... ....", "*": "... #.# .#. #.# ... ... ...",
  "/": "....# ....# ...#. ..#.. .#... #.... #....", "\\": "#.... #.... .#... ..#.. ...#. ....# ....#", "|": "# # # # # # # #", "(": ".# #. #. #. #. #. .#", ")": "#. .# .# .# .# .# #.",
  "[": "## #. #. #. #. #. ##", "]": "## .# .# .# .# .# ##", "{": "..# .#. .#. #.. .#. .#. ..#", "}": "#.. .#. .#. ..# .#. .#. #..", "<": "...# ..#. .#.. #... .#.. ..#. ...#", ">": "#... .#.. ..#. ...# ..#. .#.. #...",
  "'": "# # . . . . .", '"': "#.# #.# ... ... ... ... ...", "#": ".#.#. .#.#. ##### .#.#. ##### .#.#. .#.#.", $: "..#.. .#### #.#.. .###. ..#.# ####. ..#..", "%": "#...# #..#. ...#. ..#.. .#... .#..# #...#",
  "&": ".##.. #..#. .##.. .#... #.#.# #..#. .##.#", "@": ".###. #...# #.### #.#.# #.### #.... .####", "^": "..#.. .#.#. #...# ..... ..... ..... .....", "`": "#. .# .. .. .. .. ..", "~": "..... ..... .##.# #..#. ..... ..... .....",
  ß: ".##. #..# #..# #.#. #..# #..# #.#.", "–": ".... .... .... #### .... .... ....", "—": "...... ...... ...... ###### ...... ...... ......", "…": "..... ..... ..... ..... ..... ..... #.#.#", "·": ". . . # . . .", "×": "..... ..... #.#.. .#... #.#.. ..... .....",
  "’": ".# #. .. .. .. .. ..", "‘": "#. .# .. .. .. .. ..", "“": "#..#. .#..# ..... ..... ..... ..... .....", "”": ".#..# #..#. ..... ..... ..... ..... .....", "„": "..... ..... ..... ..... ..... ..... .#..# #..#.", "‚": ".. .. .. .. .. .. .# #.",
  "›": "... ... #.. .#. ..# .#. #..", "‹": "... ... ..# .#. #.. .#. ..#", "»": "..... ..... #.#.. .#.#. ..#.# .#.#. #.#..", "«": "..... ..... ..#.# .#.#. #.#.. .#.#. ..#.#", "€": "..### .#... ####. .#... ####. .#... ..###",
  ı: ". . # # # # #", "¿": "..#.. ..... ..#.. .##.. #.... #...# .###.", "¡": "# . # # # # #",
  æ: "..... ..... ##.#. ..#.# .#### #.#.. .#.##", Æ: ".#### #.#.. #.#.. ####. #.#.. #.#.. #.###", ø: "..... ..... .#### #..## #.#.# ##..# ####.", Ø: ".#### #..## #..## #.#.# ##..# ##..# ####.", ł: ".#. .#. .## .#. ##. .#. .#.", Ł: ".#... .#... .##.. .#... ##... .#... .####",
};
/** Two rows above a letter, or below it. The number is the mark's code when it stands alone. */
const MARKS: Record<string, string> = { "\u0308": "... #.#", "\u0301": ".# #.", "\u0300": "#. .#", "\u0302": ".#. #.#", "\u030c": "#.# .#.", "\u0303": ".#.# #.#.", "\u030a": ".#. #.#", "\u0307": ". #", "\u0304": "... ###", "\u0306": "#.# .#.", "\u0327": ".# #.", "\u0328": "#. .#" };
const BELOW = "\u0327\u0328";
const ACCENTED = "ÄÖÜäöüÁÉÍÓÚÝáéíóúýÀÈÌÒÙàèìòùÂÊÎÔÛâêîôûÃÑÕãñõÅåËÏëïÿÇçĄĘąęĆŃŚŹćńśźŻżČĎĚŇŘŠŽčěňřšžŮůŞşĞğ";

type Cells = Set<string>;
const draw = (cells: Cells, art: string, left: number, top: number) => { art.split(" ").forEach((row, y) => [...row].forEach((c, x) => { if (c === "#") cells.add(`${left + x},${top - y}`); })); return cells; };
const wide = (art: string) => art.indexOf(" ");
/** Which squares a character fills. y counts upwards, 0 is the row on the baseline. */
function glyph(c: string): { cells: Cells; width: number } | undefined {
  if (LETTERS[c]) return { cells: draw(new Set(), LETTERS[c], 0, 6), width: wide(LETTERS[c]) };
  const [base, mark] = c.normalize("NFD");
  if (!mark || !MARKS[mark]) return;
  const art = LETTERS[base === "i" ? "ı" : base], w = wide(art), m = wide(MARKS[mark]), width = Math.max(w, m);
  const cells = draw(new Set(), art, Math.floor((width - w) / 2), 6), at = BELOW.includes(mark) ? Math.floor((width - m) / 2) + 1 : Math.ceil((width - m) / 2);
  return { cells: draw(cells, MARKS[mark], at, BELOW.includes(mark) ? -1 : base >= "a" ? 7 : 9), width };
}
/** The outline of the squares as closed lines, clockwise around what is filled. */
function outline(cells: Cells): [number, number][][] {
  const next = new Map<string, string[]>(), key = (x: number, y: number) => `${x},${y}`;
  const has = (x: number, y: number) => cells.has(key(x, y)), edge = (a: string, b: string) => next.set(a, [...next.get(a) ?? [], b]);
  for (const c of cells) {
    const [x, y] = c.split(",").map(Number);
    if (!has(x, y + 1)) edge(key(x, y + 1), key(x + 1, y + 1));
    if (!has(x + 1, y)) edge(key(x + 1, y + 1), key(x + 1, y));
    if (!has(x, y - 1)) edge(key(x + 1, y), key(x, y));
    if (!has(x - 1, y)) edge(key(x, y), key(x, y + 1));
  }
  const lines: [number, number][][] = [];
  for (const start of next.keys()) while (next.get(start)?.length) {
    const line: [number, number][] = [];
    let at = start;
    do { line.push(at.split(",").map(Number) as [number, number]); at = next.get(at)!.pop()!; } while (at !== start);
    // Points in the middle of a straight line say nothing
    lines.push(line.filter(([x, y], i) => { const [a, b] = line.at(i - 1)!, [c, d] = line[(i + 1) % line.length]; return (x - a) * (d - y) !== (y - b) * (c - x); }));
  }
  return lines;
}

/* ---------- The font file ---------- */

/** One square is a tenth of the font size, so capitals are as high as those of other fonts. */
const UNIT = 100, EM = 1000, ASCENT = 1000, DESCENT = 200;
const u16 = (...n: number[]) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16BE(v & 0xffff, i * 2)); return b; };
const u32 = (...n: number[]) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b; };

function font(): Buffer {
  const chars = [...new Set([" ", "\u00a0", ...Object.keys(LETTERS), ...ACCENTED])].sort((a, b) => a.codePointAt(0)! - b.codePointAt(0)!);
  const empty = { cells: new Set<string>(), width: 3 };
  const box = draw(new Set(), "##### #...# #...# #...# #...# #...# #####", 0, 6);
  const all = [{ cells: box, width: 5 }, ...chars.map((c) => {
    const g = /\s/.test(c) ? empty : glyph(c);
    if (!g) throw new Error(`There is no drawing for ${c}.`);
    return g;
  })];
  const lines = all.map((g) => outline(g.cells)), glyphs = lines.map((ls) => {
    if (!ls.length) return Buffer.alloc(0);
    const points = ls.flat().map(([x, y]) => [x * UNIT, y * UNIT]), xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    let end = -1;
    const steps = (v: number[]) => u16(...v.map((n, i) => n - (i ? v[i - 1] : 0)));
    const data = Buffer.concat([u16(ls.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)), u16(...ls.map((l) => end += l.length)), u16(0), Buffer.alloc(points.length, 1), steps(xs), steps(ys)]);
    return Buffer.concat([data, Buffer.alloc(-data.length & 3)]);
  });
  let offset = 0;
  const loca = u32(0, ...glyphs.map((g) => offset += g.length)), n = all.length, widths = all.map((g) => (g.width + 1) * UNIT);
  const codes = chars.map((c) => c.codePointAt(0)!);
  // cmap format 4 with a segment for every character: simple, and compressed it is small
  const seg = codes.length + 1, pow = 2 ** Math.floor(Math.log2(seg)), sub = u16(...codes, 0xffff, 0, ...codes, 0xffff, ...codes.map((c, i) => i + 1 - c), 1, ...Array(seg).fill(0));
  const cmap = Buffer.concat([u16(0, 1, 3, 1), u32(12), u16(4, 14 + sub.length, 0, seg * 2, pow * 2, Math.log2(pow), (seg - pow) * 2), sub]);
  const names: [number, string][] = [[1, "Denofy Pixel"], [2, "Regular"], [3, "Denofy Pixel 1"], [4, "Denofy Pixel"], [5, "Version 1.0"], [6, "DenofyPixel-Regular"]];
  let place = 0;
  const texts = names.map(([, s]) => Buffer.from(s, "utf16le").swap16());
  const name = Buffer.concat([u16(0, names.length, 6 + names.length * 12), ...names.map(([id], i) => { const r = u16(3, 1, 0x409, id, texts[i].length, place); place += texts[i].length; return r; }), ...texts]);
  const right = Math.max(...all.map((g) => g.width)) * UNIT, points = lines.map((l) => l.flat().length);
  /** In the order of the file: the number is that of the name in WOFF2. */
  const tables: [number, Buffer][] = [
    [0, cmap],
    [1, Buffer.concat([u32(0x10000, 0x10000, 0, 0x5f0f3cf5), u16(0x080b, EM), Buffer.alloc(16), u16(0, -DESCENT, right, ASCENT, 0, 8, 2, 1, 0)])],
    [2, Buffer.concat([u32(0x10000), u16(ASCENT, -DESCENT, 0, Math.max(...widths), 0, 0, right, 1, 0, 0, 0, 0, 0, 0, 0, n)])],
    [3, u16(...widths.flatMap((w, i) => [w, Math.min(0, ...lines[i].flat().map((p) => p[0] * UNIT))]))],
    [4, Buffer.concat([u32(0x10000), u16(n, Math.max(...points), Math.max(...lines.map((l) => l.length)), 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)])],
    [5, name],
    [6, Buffer.concat([u16(4, 600, 400, 5, 0, 650, 700, 0, 140, 650, 700, 0, 480, 50, 300, 0), Buffer.alloc(10), u32(3, 0, 0, 0), Buffer.from("DNFY"), u16(0x40, codes[0], codes.at(-1)!, ASCENT, -DESCENT, 0, ASCENT, DESCENT), u32(1, 0), u16(500, 700, 0, 32, 1)])],
    [7, Buffer.concat([u32(0x30000, 0), u16(-100, 100), u32(0, 0, 0, 0, 0)])],
    [10, Buffer.concat(glyphs)],
    [11, loca],
  ];
  const length = (v: number): number[] => { const out = [v & 127]; while (v >>>= 7) out.unshift((v & 127) | 128); return out; };
  // glyf and loca as they are, without the special packing of WOFF2: that is version 3
  const list = Buffer.from(tables.flatMap(([id, t]) => [id >= 10 ? id | 0xc0 : id, ...length(t.length)]));
  const plain = Buffer.concat(tables.map(([, t]) => t)), packed = brotliCompressSync(plain, { params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT, [constants.BROTLI_PARAM_SIZE_HINT]: plain.length } });
  const body = Buffer.concat([list, packed]), full = 48 + body.length, size = 12 + tables.length * 16 + tables.reduce((sum, [, t]) => sum + (t.length + 3 & ~3), 0);
  return Buffer.concat([Buffer.from("wOF2"), u32(0x10000, full + (-full & 3)), u16(tables.length, 0), u32(size, packed.length), u16(1, 0), u32(0, 0, 0, 0, 0), body, Buffer.alloc(-full & 3)]);
}
writeFileSync(new URL("pixel.woff2", OUT), font());
