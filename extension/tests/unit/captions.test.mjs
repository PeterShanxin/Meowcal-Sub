import assert from "node:assert/strict";
import { test } from "node:test";
import "../../content/captions.js";

const { joinRows } = globalThis.meowcalCaptions;

test("joins the rows of one subtitle", () => {
  assert.equal(joinRows(["Did you bring", "  the letter? "]), "Did you bring the letter?");
  assert.equal(joinRows(["お姉さんの手紙は", "持ってきた？"]), "お姉さんの手紙は持ってきた？");
  assert.equal(joinRows(["", " "]), "");
});

test("keeps two speakers on two rows", () => {
  assert.equal(joinRows(["- Yes.", "- No."]), "- Yes.\n- No.");
  assert.equal(joinRows(["- Yes, but", "not today."]), "- Yes, but not today.");
});
