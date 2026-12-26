// The drawings, as pixel art whose pixels are typed characters. A sprite is rows of
// letters; each letter names a material below, and a material knows its colours and the
// characters it is typed with. '.' is empty.

// letter: [characters, light [fill, ink], dark [fill, ink]]
const MATERIALS = {
  o: ["o*.+", ["#FFFFFF", "#A3B4D6"], ["#E9F0FF", "#8FA4CF"]], // snow
  O: ["o+.", ["#D3DFF3", "#8398C6"], ["#C3D0EC", "#7388B8"]], // snow in shade
  g: ["^/\\*", ["#2F7D5B", "#79BE97"], ["#2B7A57", "#8AD3AA"]], // fir
  G: ["/\\^", ["#23634A", "#579B7B"], ["#1E5C43", "#5FAE88"]], // fir in shade
  b: ["|H#", ["#7A5136", "#B98A62"], ["#8A5D3E", "#D0A077"]], // wood
  y: ["*+", ["#F2B632", "#FFF1BF"], ["#FFCB4D", "#FFF6D6"]], // gold
  r: ["#=x", ["#D8402F", "#FFB9A6"], ["#E8513D", "#FFD0C2"]], // red
  R: ["#=", ["#A92A20", "#EF8E7B"], ["#B93326", "#FF9F8A"]], // red in shade
  k: ["#%", ["#231F2E", "#5C5573"], ["#15121D", "#6A6284"]], // near black
  h: ["#%", ["#231F2E", "#5C5573"], ["#5B5478", "#8D85B0"]], // hat
  n: ["<v", ["#F0502D", "#FFD0C0"], ["#FF6A44", "#FFE0D5"]], // nose, carrot
  w: ["uo", ["#FFFDF7", "#B3A9CF"], ["#FFFDF7", "#A598C9"]], // paws
  i: ["v", ["#F3B6C2", "#D9899B"], ["#F3B6C2", "#C97389"]], // inner ear
  t: ["*o", ["#E58AA0", "#FFE1E8"], ["#FF9DB3", "#FFEAF0"]], // blossom
  B: ["@&", ["#5B78C9", "#C9D6FA"], ["#6E8DE6", "#DCE5FF"]], // blue
};

const HEAD = `
.f..........f.
.ff........ff.
.fif......fif.
.ffffffffffff.
ffffffffffffff
fflllfffflllff
fffwkfffffwkff
ffffffnnffffff
.ffffffffffff.`;
const EYES_SHUT = [
  [5, "ffffffffffffff"],
  [6, "fflllfffflllff"],
];
const EYES_WIDE = [
  [5, "ffwkffffffwkff"],
  [6, "ffkkffffffkkff"],
];

const YAWN = [
  [7, "ffffffnnffffff"],
  [8, ".fffffkkfffff."],
];

const SPRITES = {
  plum: `
.........t....
........tyt...
.........t....
......t..b....
.t...tytbt....
tyt...tbtyt...
.t....b..t..t.
.b....bt...tyt
..b..btyt.b.t.
...t.b.t..tb..
..tyt....tyt..
...tb..bb.t...
....b.b.......
.....b........
.....b........
.....b........
.....b........
....b.........
....b.........
....b.........
...bbb........`,
  body: `
..ssssssssss..
..fffffffffff.
.wfffwwwwffff.
wwffwwwwwwfff.
.fffwwwwwwffff
.fffwwwwwwffff
.ffffwwwwfffff
..www.ff.www..`,
  sit: `
..ssssssssss..
...fffffffff..
..ffffwwwffff.
..fffwwwwwfff.
.ffffwwwwwffff
.ffffwwwwwffff
.fwwwfwwfwwwff
..www....www..`,
  lie: `
.fffffffffffff..
ffffffffffffffff
ffwwllllllllllff`,
  z: `
llll
..l.
.l..
llll`,
  hat: `
...hhhhh...
...hhhhh...
...rrrrr...
.hhhhhhhhh.`,
  snowhead: `
...ooooo...
..ookokoo..
..ooonnnn..
..OooooooO.
...OoooO...`,
  scarf: `
...rrrrrr..
...R....r..`,
  chest: `
..ooooooo..
.oooooooooO
.ooookooooO
.OooooooooO
..OokooooO.`,
  base: `
..ooooooo..
.ooooooooo.
ooooooooooO
ooooooooooO
OoooooooooO
.OOoooooOO.`,
};

const rows = (sprite) => sprite.trim().split("\n");
const KITTEN = { columns: 14, rows: 17 };
const SIZES = {
  christmas: { columns: 42, rows: 27 },
  newyear: { columns: 42, rows: 30 },
  lunar: { columns: 42, rows: 27 },
};
// The narrow drawing leaves out what stands beside the kitten's own piece.
const NARROW = 28;
// A site whose greeting is subtitled gets room for the subtitle above the drawing.
const SUBTITLE = 5;
export const sceneSize = (theme, site, small) => ({
  columns: small ? NARROW : SIZES[theme].columns,
  rows: SIZES[theme].rows - (small && theme === "newyear" ? 7 : 0) + (site.greeting ? SUBTITLE : 0),
});

const noise = (x, y, salt = 0) => {
  const value = Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453;
  return value - Math.floor(value);
};

function brush(pen, { tone, site, time }) {
  const side = tone === "light" ? 1 : 2;
  const beat = time === Infinity ? 0 : Math.floor(time * 2.2);
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.font = '700 1.12px ui-monospace, Consolas, Menlo, "DejaVu Sans Mono", monospace';
  const materials = {
    ...MATERIALS,
    f: ["#%", site.fur, site.fur],
    l: ["=", [site.fur[1], site.fur[0]], [site.fur[1], site.fur[0]]],
    s: ["=#", site.scarf ?? ["#D8402F", "#FFB9A6"], site.scarf ?? ["#E8513D", "#FFD0C2"]],
  };
  function pixel(x, y, letter, glyph) {
    const material = materials[letter];
    if (!material) return;
    const [fill, ink] = material[side];
    pen.fillStyle = fill;
    pen.fillRect(x, y, 1.02, 1.02);
    pen.fillStyle = ink;
    // A few characters retype themselves on every beat, so the picture is never quite still.
    const salt = noise(x, y, 5) < 0.12 ? beat : 0;
    pen.fillText(
      glyph ?? material[0][Math.floor(noise(x, y, salt) * material[0].length)],
      x + 0.5,
      y + 0.56,
    );
  }
  function sprite(source, left, top) {
    rows(source).forEach((row, y) =>
      Array.from(row).forEach((letter, x) => pixel(left + x, top + y, letter)),
    );
  }
  return { pixel, sprite };
}

// How far the head has come down as the kitten falls asleep, in rows.
const NOD = [0, 0, 1, 2, 3, 5];

function kitten(
  { pixel, sprite },
  left,
  top,
  { time, eyes, startled, pose = "sit", tail = 1, sleep = 0, hold },
) {
  const live = time !== Infinity;
  const blink = live && time % 4.3 > 4.1;
  const swing = live && Math.sin(time * 2.2) > 0;
  const side = tail > 0 ? 13 : 0;
  const step = NOD[Math.min(5, Math.floor(sleep * 7))];
  const lies = step === 5;
  // Its chin comes to rest on what it holds.
  const down = lies && hold ? 4 : step;
  if (lies) sprite(SPRITES.lie, left - (tail > 0 ? 0 : 2), top + 14);
  else {
    for (const [out, y] of [
      [0, 15],
      [1, 15],
      [2, 14],
      [2, 13],
      [swing ? 2 : 1, 12],
    ]) {
      pixel(left + side + out * tail, top + y, "f");
    }
    sprite(SPRITES[down ? "sit" : pose], left, top + 9);
  }
  if (down) sprite(rows(SPRITES.sit)[0], left, top + 9 + down);
  hold?.();
  sprite(HEAD, left, top + down);
  const shut = blink || eyes === "shut" || sleep > 0.05;
  const mood = startled || (eyes === "wide" && !sleep) ? EYES_WIDE : shut ? EYES_SHUT : [];
  const mouth = !startled && sleep > 0.05 && sleep < 0.28 ? YAWN : [];
  for (const [y, row] of [...mood, ...mouth])
    Array.from(row).forEach((letter, x) => pixel(left + x, top + down + y, letter));
}

/** What rises from a sleeper: two letters, the second when it is fast asleep. */
function snore({ sprite }, sleep, ...spots) {
  spots.forEach(([x, y], index) => sleep > 0.8 + index * 0.15 && sprite(SPRITES.z, x, y));
}

function tree({ pixel }, left, top, time) {
  const middle = left + 7;
  const lights = "ryBr";
  let y = top + 3;
  for (const [from, to] of [
    [0, 3],
    [1, 5],
    [2, 7],
  ]) {
    for (let step = 0; step < 6; step += 1) {
      const half = Math.round(from + ((to - from) * step) / 5);
      for (let x = -half; x <= half; x += 1) {
        const bauble = noise(x, y, 9) < 0.1 && Math.abs(x) < half;
        const lit = time === Infinity || noise(x, y, Math.floor(time * 1.4)) > 0.3;
        if (bauble)
          pixel(
            middle + x,
            y,
            lit ? lights[Math.floor(noise(x, y, 3) * 4)] : "g",
            lit ? "o" : undefined,
          );
        else if (step === 0 && noise(x, y, 2) < 0.7) pixel(middle + x, y, "o");
        else pixel(middle + x, y, x > half * 0.35 ? "G" : "g");
      }
      y += 1;
    }
  }
  for (let row = 0; row < 3; row += 1)
    for (let x = -1; x <= 1; x += 1) pixel(middle + x, y + row, "b");
  for (const [x, dy] of [
    [0, 0],
    [-1, 1],
    [0, 1],
    [1, 1],
    [0, 2],
  ])
    pixel(middle + x, top + dy, "y");
}

/** The kitten builds a snowman beside the tree, then sits back to look at it. */
function christmas(brushes, { time, startled, small, sleep }) {
  const floor = SIZES.christmas.rows;
  if (!small) tree(brushes, 0, floor - 24, time);
  const { sprite } = brushes;
  const x = small ? 0 : 15;
  if (time > 1) sprite(SPRITES.base, x, floor - 6);
  if (time > 3.5) sprite(SPRITES.chest, x, floor - 10);
  if (time > 6) sprite(SPRITES.snowhead, x, floor - 14);
  if (time > 8) sprite(SPRITES.scarf, x, floor - 10);
  if (time > 9.5) sprite(SPRITES.hat, x, floor - 18);
  const working = time < 10.5;
  const hop = working && !sleep && Math.floor(time * 3) % 2 ? 1 : 0;
  kitten(brushes, x + 11, floor - KITTEN.rows - hop, {
    time,
    startled,
    pose: working ? "body" : "sit",
    eyes: working ? "wide" : "flat",
    sleep,
  });
  snore(brushes, sleep, [x + 20, floor - 17], [x + 23, floor - 22]);
}

const DIGITS = {
  0: "XXXX X..X X..X X..X X..X X..X XXXX",
  1: ".XX. ..X. ..X. ..X. ..X. ..X. .XXX",
  2: "XXXX ...X ...X XXXX X... X... XXXX",
  3: "XXXX ...X ...X .XXX ...X ...X XXXX",
  4: "X..X X..X X..X XXXX ...X ...X ...X",
  5: "XXXX X... X... XXXX ...X ...X XXXX",
  6: "XXXX X... X... XXXX X..X X..X XXXX",
  7: "XXXX ...X ...X ..X. ..X. .X.. .X..",
  8: "XXXX X..X X..X XXXX X..X X..X XXXX",
  9: "XXXX X..X X..X XXXX ...X ...X XXXX",
};

/** The year, typed with its own digits. The kitten dozes on it until midnight. */
function newYear(brushes, { time, date, startled, small, sleep }) {
  const scale = small ? 1 : 2;
  const floor = SIZES.newyear.rows - (small ? 7 : 0);
  const { pixel } = brushes;
  const waiting = date.getMonth() === 11;
  const colours = "rByr";
  Array.from(String(date.getFullYear())).forEach((digit, index) => {
    DIGITS[digit].split(" ").forEach((row, y) =>
      Array.from(row).forEach((mark, x) => {
        if (mark !== "X") return;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const left = (small ? 4 : 1) + (index * 5 + x) * scale;
            pixel(left + dx, floor + (y - 7) * scale + dy, colours[index], digit);
          }
        }
      }),
    );
  });
  const jumps = !waiting && !sleep && time !== Infinity;
  const hop = jumps && time % 3 < 0.6 && Math.floor(time * 5) % 2 ? 1 : 0;
  kitten(brushes, small ? 7 : 13, floor - 7 * scale + 1 - KITTEN.rows - hop, {
    time,
    startled,
    eyes: waiting ? "shut" : "wide",
    pose: waiting ? "sit" : "body",
    sleep,
  });
  if (small) snore(brushes, sleep, [23, 5], [24, 0]);
  else snore(brushes, sleep, [30, 6], [34, 1]);
}

const GREETINGS = {
  christmas: [
    "Merry Christmas",
    "圣诞快乐",
    "メリークリスマス",
    "메리 크리스마스",
    "Joyeux Noël",
    "Feliz Navidad",
  ],
  newyear: [
    "Happy New Year",
    "新年快乐",
    "明けましておめでとう",
    "새해 복 많이 받으세요",
    "Bonne année",
    "Feliz Año Nuevo",
  ],
  lunar: [
    "Happy Lunar New Year",
    "春节快乐",
    "새해 복 많이 받으세요",
    "Chúc mừng năm mới",
    "恭喜发财",
  ],
};

/** The greeting as a subtitle that moves on to the next language. */
function subtitle(pen, { theme, time, lang, tone, small }) {
  const middle = (small ? NARROW : SIZES[theme].columns) / 2;
  const lines = GREETINGS[theme];
  const first = /^zh/i.test(lang) ? 1 : 0;
  const line = lines[(first + (time === Infinity ? 0 : Math.floor(time / 3.2))) % lines.length];
  pen.save();
  pen.font =
    '600 2.3px "Segoe UI", system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  const width = pen.measureText(line).width + 3;
  const left = middle - width / 2;
  pen.beginPath();
  pen.roundRect(left, 0.2, width, 4, 0.7);
  pen.fillStyle = tone === "light" ? "#231F2E" : "#141418";
  pen.fill();
  pen.lineWidth = 0.16;
  pen.strokeStyle = "#77787F";
  pen.stroke();
  pen.fillStyle = "#FFFFFF";
  pen.fillText(line, middle, 2.3);
  pen.restore();
}

const ZODIAC = "鼠牛虎兔龙蛇马羊猴鸡狗猪";

function lantern({ pixel }, pen, left, top, letter, sway) {
  const x0 = left + sway;
  for (let x = 3; x <= 7; x += 1) pixel(x0 + x, top, "y");
  for (let y = 1; y <= 9; y += 1) {
    const inset = y === 1 || y === 9 ? 2 : y === 2 || y === 8 ? 1 : 0;
    for (let x = inset; x <= 10 - inset; x += 1) pixel(x0 + x, top + y, x % 5 === 0 ? "R" : "r");
  }
  for (let x = 3; x <= 7; x += 1) pixel(x0 + x, top + 10, "y");
  for (let y = 11; y <= 13; y += 1) for (const x of [4, 5, 6]) pixel(x0 + x, top + y, "r", "|");
  pen.save();
  pen.fillStyle = "#FFE08A";
  pen.font = '900 6.4px "Noto Serif SC", "Songti SC", "STSong", SimSun, serif';
  pen.fillText(letter, x0 + 5.5, top + 5.6);
  pen.restore();
}

/** Plum blossom, a lantern with the sign of the year, and the kitten with a red packet. */
function lunar(brushes, { time, date, pen, startled, small, sleep }) {
  const floor = SIZES.lunar.rows;
  const { pixel, sprite } = brushes;
  // Days before Lunar New Year already belong to the year it opens.
  const sign = ZODIAC[(date.getFullYear() - 4) % 12];
  if (small) pen.translate(-14, 0);
  else sprite(SPRITES.plum, 0, floor - 21);
  const sway = time === Infinity ? 0 : Math.round(Math.sin(time * 1.1) * 0.6);
  for (let y = 1; y <= 26; y += 1) pixel(41, floor - y, "b");
  for (let x = 35; x <= 41; x += 1) pixel(x, floor - 27, "b");
  pixel(35, floor - 26, "y", "|");
  lantern(brushes, pen, 30, floor - 25, sign, sway);
  kitten(brushes, 15, floor - KITTEN.rows, {
    time,
    startled,
    eyes: "flat",
    tail: small ? 1 : -1,
    sleep,
    // The red packet stays under its chin.
    hold() {
      for (let y = 0; y < 5; y += 1)
        for (let x = 0; x < 6; x += 1)
          pixel(19 + x, floor - 6 + y, x === 2 || x === 3 ? (y === 2 ? "y" : "r") : "r");
    },
  });
  snore(brushes, sleep, [22, floor - 17], [25, floor - 22]);
}

export function draw(pen, scene) {
  const brushes = brush(pen, scene);
  if (scene.site.greeting) {
    subtitle(pen, scene);
    pen.translate(0, SUBTITLE);
  }
  if (scene.theme === "christmas") christmas(brushes, scene);
  else if (scene.theme === "newyear") newYear(brushes, scene);
  else lunar(brushes, { ...scene, pen });
}
