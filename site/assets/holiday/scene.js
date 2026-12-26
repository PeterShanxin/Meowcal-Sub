// The holiday scene: what falls behind the page, what settles on its elements, and a
// kitten drawn out of characters. Everything is decoration in one aria-hidden layer that
// takes no clicks; removing the layer restores the page.
import { draw, sceneSize } from "./art.js";
import { idle } from "./idle.js";
import { bank, litter, refreshGrain } from "./settle.js";

const DEEP = 26; // The deepest snow, where the page has room for it.
const NAP = 120; // Seconds without anybody after which the scene goes to sleep.
const ROUND = 15000; // How often a sleeping scene looks up.

const FALLING = {
  christmas: {
    light: ["#A9B8D8", "#BFCBE4", "#93A5CC"],
    dark: ["#FFFFFF", "#DCE6FA", "#B9C8E8"],
    every: 11,
    speed: [22, 48],
    sway: 9,
  },
  newyear: {
    light: ["#E2574C", "#E7A92F", "#3F8F6B", "#5B78C9"],
    dark: ["#FF7B6B", "#FFD166", "#6FD3A4", "#8FB0FF"],
    every: 24,
    speed: [26, 46],
    sway: 16,
  },
  lunar: {
    light: ["#E58AA0", "#D9617E", "#EFA9B8"],
    dark: ["#FFB3C4", "#F48BA4", "#FFD0DB"],
    every: 26,
    speed: [16, 32],
    sway: 22,
  },
};
const between = (low, high) => low + Math.random() * (high - low);

// Text and controls that the theme must not cover.
const WORDS =
  "h1,h2,h3,h4,p,li,dt,dd,a,button,input,textarea,label,summary,figcaption,img,video,svg";
// A paragraph's box is wider than its lines, so for text it is the lines that count.
function linesOf(word) {
  if (!word.matches("h1,h2,h3,h4,p")) return [word.getBoundingClientRect()];
  const text = document.createRange();
  text.selectNodeContents(word);
  return [...text.getClientRects()];
}

export function play(theme, site, now) {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  // A site for getting work done asks for the still picture: nothing falls or moves.
  const calm = () => site.still || still.matches;
  let stop = start(theme, site, now, calm());
  const restart = () => {
    stop();
    stop = start(theme, site, now, calm());
  };
  still.addEventListener("change", restart);
  return () => {
    still.removeEventListener("change", restart);
    stop();
  };
}

function start(theme, site, now, still) {
  const root = document.documentElement;
  const abort = new AbortController();
  const on = (target, type, run) =>
    target.addEventListener(type, run, { passive: true, signal: abort.signal });

  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.dataset.holiday = theme;
  const style = document.createElement("style");
  style.textContent =
    "[data-holiday]{position:absolute;inset:0 0 auto;height:0;pointer-events:none}" +
    "[data-holiday] canvas{position:absolute;left:0;top:0;transform-origin:0 0}" +
    "[data-holiday] .sky{position:fixed;z-index:-1}" +
    "@keyframes holiday-in{from{opacity:0}}" +
    "[data-holiday] .in{animation:holiday-in .8s ease-out}" +
    "[data-holiday] .sky{animation:holiday-in 2s ease-out}" +
    `[data-holiday] .on{z-index:${site.layer ?? 1}}` +
    `[data-holiday] .spray{position:fixed;z-index:${(site.layer ?? 1) + 1};display:none}` +
    "@media print{[data-holiday]{display:none}}@media (forced-colors:active){[data-holiday]{display:none}}";
  const sky = document.createElement("canvas");
  sky.className = "sky";
  // The kitten comes before what settles, so it stands in the snow and not on it.
  const scene = document.createElement("canvas");
  scene.className = "on scene";
  scene.style.display = "none";
  // Snow off a shovel flies in front of the page, unlike what falls.
  const spray = document.createElement("canvas");
  spray.className = "spray";
  layer.append(style, sky, scene, spray);
  document.body.append(layer);

  // In a page that is already on the screen the theme fades in.
  let arriving = performance.getEntriesByType("paint").length > 0;
  const appear = (canvas) => {
    canvas.classList.remove("in");
    if (!arriving) return;
    void canvas.offsetWidth; // Starts the fade again on a canvas that has had one.
    canvas.classList.add("in");
  };
  let tone = pageTone();
  let dead = false;
  let dozing = false; // Nobody has been here for a while, and the scene comes to rest.
  let asleep = false; // It has, and its clock stands still.
  let sleep = 0; // How deep the pet sleeps, from 0 to 1.
  let woken = -1e4;
  const ratio = Math.min(2, Math.max(1, devicePixelRatio || 1));

  // ---------- what falls ----------
  const air = sky.getContext("2d");
  const kind = FALLING[theme];
  const snowy = theme === "christmas";
  let width = 0;
  let height = 0;
  let flakes = [];
  let sparks = [];
  function fit() {
    width = root.clientWidth;
    height = innerHeight;
    sky.width = width;
    sky.height = height;
    spray.width = spray.height = 0; // Made ready for the first shovel.
    const count = still ? 0 : Math.min(90, Math.round((width * height) / (kind.every * 1300)));
    flakes = Array.from(
      { length: count },
      (_, index) => flakes[index] ?? { ...flake(Math.random() * height), shown: 1, delay: 0 },
    );
  }
  function flake(y) {
    return {
      x: Math.random() * width,
      y,
      speed: between(...kind.speed),
      phase: Math.random() * 7,
      big: Math.random() < 0.3,
      tint: (Math.random() * 12) | 0,
    };
  }

  function renew(drop) {
    Object.assign(drop, flake(-6));
    if (dozing) drop.shown = 0;
  }

  // ---------- what settles ----------
  let ledges = [];
  // In a panel that scrolls by itself things leave the view, and their snow would not.
  function scrollsAway(element) {
    for (
      let each = element.parentElement;
      each && each !== document.body;
      each = each.parentElement
    )
      if (/auto|scroll/.test(getComputedStyle(each).overflowY)) return true;
    return false;
  }
  function findLedges() {
    const found = [...document.querySelectorAll(site.ledges)];
    let more = false;
    ledges = ledges.filter((ledge) => found.includes(ledge.element) || ledge.canvas.remove());
    for (const element of found) {
      if (ledges.some((ledge) => ledge.element === element) || scrollsAway(element)) continue;
      const canvas = document.createElement("canvas");
      canvas.className = "on";
      layer.append(canvas);
      appear(canvas);
      more = true;
      ledges.push({ element, canvas, pen: canvas.getContext("2d") });
    }
    return more;
  }
  function place(ledge) {
    const box = ledge.element.getBoundingClientRect();
    ledge.box = box;
    const shown = box.width > 40 && box.height > 0;
    if (ledge.shown !== shown) {
      ledge.shown = shown;
      ledge.canvas.style.display = shown ? "" : "none";
    }
    if (!shown) return;
    const { turn = tilt(ledge.element) } = ledge;
    ledge.turn = turn;
    const wide = turn ? ledge.element.offsetWidth : box.width;
    if (ledge.width !== wide) cover(ledge, wide);
    // The top left corner, also of an element that sits at a slight angle.
    const across = wide / 2;
    const down = turn ? ledge.element.offsetHeight / 2 : box.height / 2;
    const x = box.left + box.width / 2 - across * Math.cos(turn) + down * Math.sin(turn) + scrollX;
    const y = box.top + box.height / 2 - across * Math.sin(turn) - down * Math.cos(turn) + scrollY;
    const spot = `translate(${Math.round(x)}px,${Math.round(y)}px) rotate(${turn}rad) translateY(${-ledge.pile.base}px)`;
    if (spot !== ledge.spot) ledge.canvas.style.transform = ledge.spot = spot;
  }
  // The angle an element sits at, its own and its parents' together.
  function tilt(element) {
    let turn = 0;
    for (let each = element; each; each = each.parentElement) {
      const { transform } = getComputedStyle(each);
      if (transform === "none") continue;
      const { a, b } = new DOMMatrix(transform);
      turn += Math.atan2(b, a);
    }
    return turn;
  }
  function cover(ledge, wide) {
    const { box, element, canvas } = ledge;
    ledge.width = wide;
    const radius = Math.min(parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0, 24);
    const standing = (site.bare ? [...document.querySelectorAll(site.bare)] : [])
      .map((other) => other.getBoundingClientRect())
      .filter((other) => other.top < box.top && other.bottom > box.top - DEEP);
    // How far a point is from the nearest thing that already stands on the edge.
    const clear = (x) =>
      Math.min(
        ...standing.map((other) =>
          Math.max(0, other.left - box.left - x, box.left + x - other.right),
        ),
        wide,
      );
    const room = snowy ? headroom(ledge) - 3 : 0;
    ledge.pile = snowy
      ? bank({
          width: wide,
          radius,
          clear,
          room,
          depth: Math.max(4, Math.min(DEEP, 9 + wide * 0.045, room)),
        })
      : litter({ width: wide, radius, clear, colours: kind });
    canvas.width = Math.ceil(wide * ratio);
    canvas.height = Math.ceil(ledge.pile.tall * ratio);
    canvas.style.width = `${wide}px`;
    canvas.style.height = `${ledge.pile.tall}px`;
    ledge.stale = true;
    ledge.due = 0;
  }
  // How far above an element the next text or control ends.
  function headroom({ element, box }) {
    let gap = box.top + scrollY;
    const near = (other) => other.left < box.right && other.right > box.left && other.top < box.top;
    for (const word of document.querySelectorAll(WORDS)) {
      if (element.contains(word) || word.contains(element)) continue;
      if (site.bare && word.closest(site.bare)) continue;
      const other = word.getBoundingClientRect();
      if (!other.width || !near(other) || box.top - other.bottom >= gap) continue;
      for (const line of linesOf(word)) if (near(line)) gap = Math.min(gap, box.top - line.bottom);
    }
    return gap;
  }
  function paint(ledge) {
    ledge.stale = false;
    const { pen, pile, canvas } = ledge;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.scale(ratio, ratio);
    pile.paint(pen, tone, ratio);
  }

  // ---------- shovelling ----------
  let last = null;
  let swept = -1e4; // When something was last pushed, which the kitten notices.
  let powder = [];
  function sweep(x, y) {
    const time = performance.now();
    const from = last && time - last.time < 120 ? last : { x, y, speed: 0 };
    const gone = Math.max(8, time - (from.time ?? time - 16)) / 1000;
    // Pointers report unevenly, so the speed is taken over the last few reports.
    const speed = from.speed + ((x - from.x) / gone - from.speed) * 0.4;
    last = { x, y, time, speed };
    for (const ledge of ledges) {
      if (!ledge.shown) continue;
      const { box, pile } = ledge;
      if (Math.max(y, from.y) < box.top - DEEP - 8 || Math.min(y, from.y) > box.top + 12) continue;
      if (Math.max(x, from.x) < box.left - 10 || Math.min(x, from.x) > box.right + 10) continue;
      const bits = pile.push(from.x - box.left, x - box.left, box.top - y, speed);
      ledge.stale = true;
      if (still) {
        pile.rest();
        paint(ledge);
        continue;
      }
      if (bits.length) swept = time;
      for (const bit of bits) {
        const flung = { ...bit, x: box.left + bit.x, y: box.top - bit.y };
        if (snowy) throwSnow(flung);
        else if (sparks.length < 260)
          sparks.push({
            ...flung,
            vx: Math.max(-1, Math.min(1, speed / 700)) * between(30, 190) + between(-30, 30),
            vy: between(-150, -30),
            life: between(0.5, 1.2),
            size: 3,
          });
      }
    }
  }

  const mist = spray.getContext("2d");
  let wet = null; // The part of the spray canvas that was last drawn on.
  function throwSnow(bit) {
    if (powder.length > 320) return;
    if (!spray.width) {
      spray.width = width * ratio;
      spray.height = height * ratio;
      spray.style.width = `${width}px`;
      spray.style.height = `${height}px`;
    }
    powder.push({ ...bit, age: 0, life: between(0.6, 1.1), thick: 1 });
    // Fine powder hangs in the air behind the lumps.
    if (Math.random() < 0.3)
      powder.push({
        ...bit,
        vx: bit.vx * 0.5,
        vy: bit.vy * 0.4,
        size: between(9, 17),
        age: 0,
        life: between(0.35, 0.7),
        thick: 0.45,
      });
  }
  function drift(step) {
    if (wet) mist.clearRect(...wet);
    wet = null;
    if (!powder.length) return;
    const { lump, wisp } = spraySprites(tone);
    const edge = [Infinity, Infinity, -Infinity, -Infinity];
    const slow = Math.exp(-1.5 * step);
    powder = powder.filter((bit) => {
      const above = bit.y;
      bit.age += step;
      bit.vy = bit.vy * slow + (bit.thick === 1 ? 820 : 160) * step;
      bit.vx *= slow;
      bit.x += bit.vx * step;
      bit.y += bit.vy * step;
      if (bit.age > bit.life || bit.y > height + 20) return false;
      if (bit.thick < 1 || bit.vy < 0 || bit.age < 0.12) return true;
      // Lumps that come down on snow become part of it.
      return !ledges.some((ledge) => {
        const along = bit.x - ledge.box?.left;
        if (!ledge.shown || !(along >= 0 && along < ledge.width)) return false;
        const surface = ledge.box.top - ledge.pile.top(along);
        if (above > surface || bit.y <= surface) return false;
        if (ledge.pile.land(along, 0, bit.size)) ledge.stale = true;
        return true;
      });
    });
    for (const { x, y, size, age, life, thick } of powder) {
      mist.globalAlpha = thick * Math.min(1, ((life - age) / life) * 2.2);
      mist.drawImage(
        thick < 1 ? wisp : lump,
        (x - size / 2) * ratio,
        (y - size / 2) * ratio,
        size * ratio,
        size * ratio,
      );
      edge[0] = Math.min(edge[0], x - size);
      edge[1] = Math.min(edge[1], y - size);
      edge[2] = Math.max(edge[2], x + size);
      edge[3] = Math.max(edge[3], y + size);
    }
    const [left, top, right, bottom] = edge.map((side) => side * ratio);
    if (powder.length) wet = [left, top, right - left, bottom - top];
    spray.style.display = powder.length ? "block" : "none";
  }

  // ---------- fireworks ----------
  let nextRocket = 0.6;
  const rockets = [];
  function fireworks(step) {
    if (!dozing) nextRocket -= step;
    if (nextRocket < 0) {
      nextRocket = between(1.1, 2.6);
      rockets.push({
        x: between(0.08, 0.92) * width,
        y: height,
        top: between(0.08, 0.42) * height,
        tint: (Math.random() * 12) | 0,
      });
    }
    for (const rocket of [...rockets]) {
      rocket.y -= height * 0.75 * step;
      if (rocket.y > rocket.top) {
        dot(rocket.x, rocket.y, 3, rocket.tint, 0.8);
        dot(rocket.x, rocket.y + 7, 2, rocket.tint, 0.35);
        continue;
      }
      rockets.splice(rockets.indexOf(rocket), 1);
      const petals = 26;
      const force = between(80, 150);
      for (let index = 0; index < petals; index += 1) {
        const angle = (index / petals) * Math.PI * 2;
        const reach = force * (index % 2 ? 1 : 0.6);
        sparks.push({
          x: rocket.x,
          y: rocket.y,
          vx: Math.cos(angle) * reach,
          vy: Math.sin(angle) * reach - 20,
          life: between(1.3, 2),
          tint: rocket.tint + (index % 2),
          light: true,
          size: 2,
        });
      }
    }
  }

  function dot(x, y, size, tint, alpha = 1) {
    const colours = kind[tone];
    air.globalAlpha = alpha;
    air.fillStyle = colours[tint % colours.length];
    air.fillRect(Math.round(x), Math.round(y), size, size);
  }

  function fall(step, time) {
    air.globalAlpha = 1;
    air.clearRect(0, 0, sky.width, sky.height);
    const inView = ledges.filter(
      (ledge) => ledge.shown && ledge.box.top > 0 && ledge.box.top < height,
    );
    for (const drop of flakes) {
      // When the scene dozes off they go one by one, and come back the same way.
      if ((drop.delay -= step) < 0)
        drop.shown = Math.max(0, Math.min(1, drop.shown + (dozing ? -step : step)));
      if (!drop.shown) continue;
      const before = drop.y;
      drop.y += drop.speed * (drop.big ? 1.25 : 1) * step;
      const x = drop.x + Math.sin(time * 0.8 + drop.phase) * kind.sway;
      for (const ledge of inView) {
        const along = x - ledge.box.left;
        if (along < 0 || along >= ledge.width) continue;
        const surface = ledge.box.top - ledge.pile.top(along);
        if (before <= surface && drop.y > surface && ledge.pile.land(along, drop.tint)) {
          ledge.stale = true;
          renew(drop);
          break;
        }
      }
      if (drop.y > height) renew(drop);
      const px = Math.round(x);
      const py = Math.round(drop.y);
      const colours = kind[tone];
      air.globalAlpha = (drop.big ? 0.95 : 0.7) * drop.shown;
      air.fillStyle = colours[drop.tint % colours.length];
      if (snowy) {
        air.fillRect(px, py, drop.big ? 4 : 2, 2);
        if (drop.big) air.fillRect(px + 1, py - 1, 2, 4);
      } else {
        // Confetti and petals turn over as they come down.
        const flat = Math.sin(time * 2.4 + drop.phase) > 0;
        const [long, short] = drop.big ? [6, 4] : [4, 2];
        air.fillRect(px, py, flat ? long : short, flat ? short : long);
      }
    }
    if (theme === "newyear") fireworks(step);
    sparks = sparks.filter((spark) => (spark.life -= step) > 0);
    for (const spark of sparks) {
      spark.vy += (spark.light ? 46 : 420) * step;
      if (spark.light) spark.vx *= 1 - 0.9 * step;
      spark.x += spark.vx * step;
      spark.y += spark.vy * step;
      dot(
        spark.x,
        spark.y,
        spark.light && spark.life > 0.9 ? 4 : spark.size,
        spark.tint,
        Math.min(1, spark.life * 1.6),
      );
    }
  }

  // ---------- the kitten ----------
  const pen = scene.getContext("2d");
  const sizeOf = ({ small }) => sceneSize(theme, site, small);
  let perch = null;
  let opened = null;
  function choosePerch(afresh) {
    // The scene stays where it is for as long as it can.
    let next = afresh || !perch ? null : standOn(perch.spot);
    for (const spot of site.perches) next ??= standOn(spot);
    const same = next && next.spot === perch?.spot && next.element === perch.element;
    if (!same) {
      if (perch && perch.element !== next?.element) closeRoom(perch.element);
      const moving = Boolean(perch?.element.isConnected);
      perch = next;
      scene.style.display = next ? "" : "none";
      if (!next) return;
      arriving ||= moving;
      appear(scene);
      const size = sizeOf(next);
      scene.width = size.columns * next.cell * ratio;
      scene.height = size.rows * next.cell * ratio;
      scene.style.width = `${size.columns * next.cell}px`;
      scene.style.height = `${size.rows * next.cell}px`;
    }
    follow();
  }
  function standOn(spot) {
    const { on: selector, cell, x = 0.5, room = false, small = false } = spot;
    const size = sizeOf(spot);
    const element = document.querySelector(selector);
    if (!element) return null;
    const box = element.getBoundingClientRect();
    const wide = size.columns * cell;
    const tall = size.rows * cell;
    if (!box.height || box.width < wide) return null;
    if (room && !element.dataset.holidayRoom) {
      // Making room moves only what is still below the fold.
      if (box.top < innerHeight) return null;
      element.dataset.holidayRoom = "1";
      element.style.marginTop = `${parseFloat(getComputedStyle(element).marginTop) + tall}px`;
      const stood = standOn(spot);
      if (!stood) closeRoom(element);
      return stood;
    }
    const left = box.left + (box.width - wide) * x;
    const space = {
      left: left + 4,
      right: left + wide - 4,
      top: box.top - tall + cell,
      bottom: box.top - 2,
    };
    if (space.top + scrollY < 0) return null;
    const covers = (other) =>
      other.width &&
      other.left < space.right &&
      other.right > space.left &&
      other.top < space.bottom &&
      other.bottom > space.top;
    // A drawing that reaches past the scene on every side is a backdrop, not something in it.
    const surrounds = (other) =>
      other.left < space.left &&
      other.right > space.right &&
      other.top < space.top &&
      other.bottom > space.bottom;
    for (const word of document.querySelectorAll(WORDS)) {
      if (element.contains(word) || word.contains(element)) continue;
      if (word.matches("svg") && surrounds(word.getBoundingClientRect())) continue;
      if (covers(word.getBoundingClientRect()) && linesOf(word).some(covers)) return null;
    }
    return { spot, element, cell, x, small };
  }
  function closeRoom(element) {
    if (!element.dataset.holidayRoom) return;
    delete element.dataset.holidayRoom;
    element.style.removeProperty("margin-top");
  }
  function follow() {
    if (!perch?.element.isConnected) return;
    const size = sizeOf(perch);
    const box = perch.element.getBoundingClientRect();
    const left = Math.round(box.left + (box.width - size.columns * perch.cell) * perch.x + scrollX);
    const top = Math.round(box.top - size.rows * perch.cell - (snowy ? 2 : 0) + scrollY);
    perch.seen = box.top > -10 && box.top - size.rows * perch.cell < innerHeight;
    const moved = `translate(${left}px,${top}px)`;
    if (perch.moved !== moved) scene.style.transform = perch.moved = moved;
  }
  function show(time) {
    if (!perch) return;
    opened ??= time;
    const size = sizeOf(perch);
    pen.setTransform(ratio * perch.cell, 0, 0, ratio * perch.cell, 0, 0);
    pen.clearRect(0, 0, size.columns, size.rows);
    draw(pen, {
      theme,
      small: perch.small,
      tone,
      site,
      date: now(),
      time: still ? Infinity : time - opened,
      startled: performance.now() - Math.max(swept, woken) < 1400,
      sleep,
      lang: root.lang,
    });
  }

  // ---------- the clock ----------
  // What settles is painted only when it changes, so this has it painted once more.
  function repaint() {
    for (const ledge of ledges) {
      ledge.stale = true;
      ledge.due = 0;
    }
  }
  // A browser may wipe every canvas, as phones do while the page is in the background.
  let mending = 0;
  function mend() {
    refreshGrain();
    for (const kept of Object.keys(flying)) delete flying[kept];
    repaint();
    clearTimeout(mending);
    // They come back one after another. A clock that runs paints them by itself.
    mending = setTimeout(
      safely(() => (still || asleep) && look()),
      50,
    );
  }
  function look(afresh) {
    const seen = pageTone();
    if (seen !== tone) {
      tone = seen;
      repaint();
    }
    findLedges();
    ledges.forEach(place);
    choosePerch(afresh);
    // Without a clock that runs, this is what brings the picture up to date. Shovelled snow
    // stays away in a still one: nothing changes there unless the reader does something.
    if (still || asleep) {
      for (const ledge of ledges) if (ledge.shown && ledge.stale) paint(ledge);
      show(performance.now() / 1000);
    }
    arriving = false;
  }
  // What the page adds later has its snow in the same picture.
  const watch = new MutationObserver(
    safely(() => {
      if (findLedges() || (perch && !perch.element.isConnected)) look();
    }),
  );
  watch.observe(document.body, { childList: true, subtree: true });
  let frame = 0;
  let pause = 0;
  let busy = false; // While snow is on the move every frame counts.
  let before = 0;
  let drawn = 0;
  const tick = safely((stamp) => {
    if (!busy && stamp - before < 30) {
      frame = requestAnimationFrame(tick);
      return;
    }
    const step = Math.min(0.1, (stamp - before) / 1000);
    before = stamp;
    busy = powder.length > 0 || stamp - swept < 1500;
    sleep = Math.max(0, Math.min(1, sleep + (dozing ? step / 5 : -step)));
    let moving = busy || sleep < 1 || sparks.length > 0 || rockets.length > 0;
    for (const ledge of ledges) {
      const near = ledge.box && ledge.box.top > -400 && ledge.box.top < height + 400;
      if (ledge.shown && ledge.pile.step(step)) moving = ledge.stale = true;
      if (near) place(ledge);
      else if (ledge.shown) ledge.box = ledge.element.getBoundingClientRect();
      // Snow that gathers by itself is too slow for the eye to need every picture of it.
      if (near && ledge.shown && ledge.stale && (busy || stamp >= ledge.due)) {
        ledge.due = stamp + 90;
        paint(ledge);
      }
    }
    fall(step, stamp / 1000);
    drift(step);
    follow();
    if (perch?.seen && stamp - drawn > 110) {
      drawn = stamp;
      show(stamp / 1000);
    }
    if (dozing && turned()) here();
    else if (dozing && !moving && !flakes.some((drop) => drop.shown)) nap();
    else next();
  });
  // Between two pictures the browser is left alone, and not asked for frames that stay empty.
  function next() {
    if (busy) frame = requestAnimationFrame(tick);
    else pause = setTimeout(() => (frame = requestAnimationFrame(tick)), 18);
  }
  function halt() {
    cancelAnimationFrame(frame);
    clearTimeout(pause);
    clearTimeout(timer);
  }

  // ---------- sleep ----------
  let timer = 0;
  // While somebody is there the scene follows what the page does, once a second.
  function mind() {
    clearTimeout(timer);
    timer = setTimeout(
      safely(() => {
        look();
        mind();
      }),
      1000,
    );
  }
  // The turn of the year is not slept through.
  let year = 0;
  const turned = () => now().getFullYear() !== year;
  function doze() {
    year = now().getFullYear();
    if (still) return nap();
    dozing = true;
    for (const drop of flakes) drop.delay = between(0, 11);
  }
  // Now nothing is drawn or counted any more, until somebody comes or the year changes.
  function nap() {
    halt();
    asleep = true;
    sky.style.visibility = "hidden";
    look();
    (function round() {
      const midnight = new Date(now()).setHours(24, 0, 0, 50) - now();
      timer = setTimeout(
        safely(() => {
          if (turned()) return here();
          if (!document.hidden) look();
          round();
        }),
        Math.min(ROUND, midnight),
      );
    })();
  }
  function stir() {
    dozing = asleep = false;
    if (sleep) woken = performance.now();
    for (const drop of flakes) {
      drop.delay = between(0, 1.5);
      if (!drop.shown) Object.assign(drop, flake(Math.random() * height));
    }
    sky.style.visibility = "";
    look();
    run();
  }
  function run() {
    halt();
    if (document.hidden || dead || asleep) return;
    repaint();
    mind();
    if (!still) frame = requestAnimationFrame(tick);
  }

  function end() {
    dead = true;
    halt();
    clearTimeout(mending);
    watch.disconnect();
    abort.abort();
    if (perch) closeRoom(perch.element);
    layer.remove();
  }
  // Whatever goes wrong, the page is left as it was without the theme.
  function safely(run) {
    return (...details) => {
      if (dead) return;
      try {
        run(...details);
      } catch {
        end();
      }
    };
  }
  const resize = () => {
    fit();
    look(true);
  };
  const wanted = Number(new URLSearchParams(location.search).get("nap"));
  const here = idle({
    after: (wanted || (site.nap ?? NAP)) * 1000,
    doze: safely(doze),
    stir: safely(stir),
    signal: abort.signal,
  });
  on(
    window,
    "pointermove",
    safely((event) => sweep(event.clientX, event.clientY)),
  );
  on(
    window,
    "pointerdown",
    safely((event) => sweep(event.clientX, event.clientY)),
  );
  on(
    window,
    "touchmove",
    safely(({ touches: [touch] }) => sweep(touch.clientX, touch.clientY)),
  );
  on(window, "resize", safely(resize));
  on(
    window,
    "load",
    safely(() => look(true)),
  );
  on(document, "visibilitychange", safely(run));
  layer.addEventListener("contextrestored", safely(mend), { capture: true, signal: abort.signal });
  safely(resize)();
  run();
  return end;
}

// What flies off a shovel, drawn once for light pages and once for dark ones: a lump with
// some shade to it, and a wisp of powder without an outline.
const flying = {};
function spraySprites(tone) {
  const light = tone === "light";
  flying[tone] ??= {
    lump: ball(light ? ["#F6F9FE", "#C3D0E8"] : ["#FFFFFF", "#E4E8EF"], [0.1, 0.7]),
    wisp: ball(light ? ["#DDE6F5", "#E6EDF9"] : ["#FFFFFF", "#F0F2F6"], [0, 0.25]),
  };
  return flying[tone];
}
function ball([lit, shade], [near, far]) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 48;
  const pen = canvas.getContext("2d");
  const glow = pen.createRadialGradient(20, 18, 0, 24, 24, 24);
  glow.addColorStop(near, lit);
  glow.addColorStop(far, shade);
  glow.addColorStop(1, `${shade}00`);
  pen.fillStyle = glow;
  pen.fillRect(0, 0, 48, 48);
  return canvas;
}

/** Whether the page is light or dark right now, read off its own background. */
function pageTone() {
  for (const element of [document.body, document.documentElement]) {
    const [red, green, blue, alpha = 1] =
      getComputedStyle(element)
        .backgroundColor.match(/[\d.]+/g)
        ?.map(Number) ?? [];
    if (alpha && red !== undefined)
      return red * 0.3 + green * 0.59 + blue * 0.11 > 128 ? "light" : "dark";
  }
  return "light";
}
