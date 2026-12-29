import assert from "node:assert/strict";
import { test } from "node:test";
import "../../content/picture.js";
import "../../content/area.js";

const { LineWatch, changed, pictureRect } = globalThis.meowcalPicture;
const { boxBetween } = globalThis.meowcalArea;

test("a small change has to be read twice", () => {
  for (const [before, after] of [
    ["The train leaves at 9 tonight.", "The train leaves at 8 tonight."],
    ["I now believe that you were right.", "I not believe that you were right."],
    ["He is at home now.", "She is at home now."],
  ]) {
    const watch = new LineWatch();
    assert.equal(watch.read(before), true);
    assert.equal(watch.read(after), null);
    assert.equal(watch.read(after), true, after);
    assert.equal(watch.read(after), false);
  }
});

test("a letter misread once changes nothing", () => {
  const watch = new LineWatch();
  const line = "I will wait for you at the next station.";
  watch.read(line);
  assert.equal(watch.read("I wiII wait for you at the next station."), null);
  assert.equal(watch.read(line), false);
  assert.equal(watch.read("I wiII wait for you at the next station."), null);
});

test("marks around the words do not make a new line", () => {
  const watch = new LineWatch();
  assert.equal(watch.read("- I left it there.\n- Then go back."), true);
  assert.equal(watch.read("I left it there. - Then go back"), false);
  assert.equal(new LineWatch().read("..."), false);
});

test("another line counts at once, and no text only the second time", () => {
  const watch = new LineWatch();
  assert.equal(watch.read(""), false);
  assert.equal(watch.read("Where are you?"), true);
  assert.equal(watch.read("The doors are closing."), true);
  assert.equal(watch.read(""), null);
  assert.equal(watch.read(""), true);
});

function video(style, box = { left: 0, top: 0, width: 400, height: 800 }) {
  globalThis.getComputedStyle = () => ({ objectPosition: "50% 50%", ...style });
  return { videoWidth: 1600, videoHeight: 900, getBoundingClientRect: () => box };
}

test("finds the picture inside its element", () => {
  const rect = (style) => pictureRect(video(style));
  assert.deepEqual(rect({ objectFit: "contain" }), {
    left: 0,
    top: 287.5,
    width: 400,
    height: 225,
  });
  const cover = rect({ objectFit: "cover" });
  assert.equal(cover.height, 800);
  assert.ok(Math.abs(cover.left + (cover.width - 400) / 2) < 1e-9);
  assert.equal(rect({ objectFit: "contain", objectPosition: "0px 10px" }).top, 10);
  assert.deepEqual(rect({ objectFit: "fill" }), { left: 0, top: 0, width: 400, height: 800 });
});

test("ignores noise and sees new text", () => {
  const before = new Uint8ClampedArray(64_000).fill(30);
  assert.equal(changed(undefined, before), true);
  assert.equal(
    changed(
      before,
      before.map((value) => value + 10),
    ),
    false,
  );
  const after = before.slice();
  after.fill(250, 0, 640);
  assert.equal(changed(before, after), true);
});

test("a box can be drawn from any corner and stays inside the picture", () => {
  const size = { width: 200, height: 100 };
  const area = boxBetween({ x: 150, y: 120 }, { x: 50, y: 80 }, size);
  assert.deepEqual(area, { left: 0.25, top: 0.8, width: 0.5, height: 1 - 0.8 });
});
