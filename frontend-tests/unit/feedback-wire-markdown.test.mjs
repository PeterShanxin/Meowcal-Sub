import { describe, expect, it } from "vitest";
import { markdownIssue } from "../../services/feedback/markdown.mjs";
import { indexReferences } from "../../src/ui/feedback-wire-markdown";

const files = [{ id: 6 }, { id: 9 }];

describe("receiver Markdown destinations", () => {
  it("keeps an unfinished fence in the submitted description", () => {
    const draft = "~~~log\n![example](attachment:0)";
    expect(indexReferences(draft, files)).toBe(draft);
  });

  it("keeps fence and code-span examples literal when indexing a sparse draft", () => {
    const example = "![example](attachment:0)";
    const literal = "~~~markdown\n" + example + "\n~~~~\n\n`" + example + "\\`";
    const wire = indexReferences(literal + "\n\n[moon](attachment:6)", files);
    expect(wire).toBe(literal + "\n\n[moon](attachment:0)");
  });

  it("indexes image and link destinations inside raw HTML blocks", () => {
    const wire = indexReferences(
      "<div>\n![moon](attachment:6)\n[log](attachment:9)\n</div>",
      files,
    );
    expect(wire).toBe("<div>\n![moon](attachment:0)\n[log](attachment:1)\n</div>");
  });

  it("rejects out-of-range literal examples and destinations without a label", () => {
    expect(() => indexReferences("`example attachment:7`", files)).toThrow("FEEDBACK_REFERENCE");
    expect(() => indexReferences("](attachment:6)", files)).toThrow("FEEDBACK_REFERENCE");
  });
});

const origin = "https://feedback.test";
const ids = ["1".repeat(32), "2".repeat(32)];
const publicFiles = [
  { name: "画 (1).png", type: "image/png", size: 8 },
  { name: "log.txt", type: "application/octet-stream", size: 3 },
];
const imageUrl = origin + "/v1/files/" + ids[0] + "/%E7%94%BB%20%281%29.png";
const fileUrl = origin + "/v1/files/" + ids[1] + "/log.txt";
const list = "- [log\\.txt](" + fileUrl + ") (3 bytes)";
const literal = "![example](attachment:0)";
const drafts = [
  ["backtick fence", ["```md", literal, "````"].join("\n") + "\n\n"],
  ["tilde fence", ["~~~md", literal, "~~~~"].join("\n") + "\n\n"],
  ["list fence", "- ~~~md\n  " + literal + "\n  ~~~~\n\n"],
  ["nested list fence", "- one\n  - ~~~md\n    " + literal + "\n    ~~~\n\n"],
  ["quoted fence", "> ~~~md\n> " + literal + "\n> ~~~~\n\n"],
  ["inline code", "``" + literal + "`` "],
  ["escaped backtick", "\\` escaped opener "],
  ["backslash inside code", "`" + literal + "\\` "],
];

it.each(drafts)("indexes and expands the same destinations after %s", (_name, prefix) => {
  const source = prefix + "![screen](attachment:6) [again](attachment:6) [notes](attachment:9)";
  const wire = indexReferences(source, files);
  expect(wire).toBe(prefix + "![screen](attachment:0) [again](attachment:0) [notes](attachment:1)");

  const issue = markdownIssue(
    { title: "Draft", description: wire, files: publicFiles },
    origin,
    ids,
  );
  expect(issue.markdown).toBe(
    prefix +
      "![screen](" +
      imageUrl +
      ") [again](" +
      imageUrl +
      ") [notes](" +
      fileUrl +
      ")\n\n" +
      list,
  );
});
