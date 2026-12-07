import assert from "node:assert/strict";
import test from "node:test";
import { markdownIssue } from "./markdown.mjs";

function rewrite(description) {
  const file = { name: "example.png", type: "image/png", size: 12 };
  return markdownIssue({ title: "Example", description, files: [file] }, "https://feedback.test", [
    "1".repeat(32),
  ]).markdown;
}

test("URL-like text grants no mention exemption and ASCII email addresses survive", () => {
  const text = "xhttps://x.com/@owner foohttp://@owner https://a_b.com/@owner a@b.com 2@b @@ @";
  assert.ok(
    rewrite(text).startsWith(
      "xhttps://x.com/＠owner foohttp://＠owner https://a_b.com/＠owner a@b.com 2@b ＠＠ ＠\n",
    ),
  );
});

test("a backslash inside a CommonMark code span cannot escape its closing backtick", () => {
  const text = "Run `C:\\logs\\` then see ![s](attachment:0) and `x`";
  const url = "https://feedback.test/v1/files/" + "1".repeat(32) + "/example.png";
  assert.equal(rewrite(text), text.replace("attachment:0", url));
  // Outside code a backslash consumes exactly the first backtick in a run.
  const escaped = "\\``sample ![s](attachment:0)` then ![s](attachment:0)";
  assert.equal(rewrite(escaped), escaped.slice(0, escaped.lastIndexOf("attachment:0")) + url + ")");
});
