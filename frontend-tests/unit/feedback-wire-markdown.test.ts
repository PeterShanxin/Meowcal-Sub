import { describe, expect, it } from "vitest";
import { indexReferences } from "../../src/ui/feedback-wire-markdown";

const files = [{ id: 6 }, { id: 9 }];

describe("receiver Markdown destinations", () => {
  it("keeps fence and code-span examples literal when indexing a sparse draft", () => {
    const example = "![example](attachment:0)";
    const literal = "~~~markdown\n" + example + "\n~~~~\n\n`" + example + "\\`";
    const wire = indexReferences(literal + "\n\n[moon](attachment:6)", files);
    expect(wire.description).toBe(literal + "\n\n[moon](attachment:0)");
    expect(wire.occurrences).toEqual([1, 0]);
    expect(wire.imageReferences.size).toBe(0);
  });

  it("counts image and link destinations inside raw HTML blocks", () => {
    const wire = indexReferences(
      "<div>\n![moon](attachment:6)\n[log](attachment:9)\n</div>",
      files,
    );
    expect(wire.description).toBe("<div>\n![moon](attachment:0)\n[log](attachment:1)\n</div>");
    expect(wire.occurrences).toEqual([1, 1]);
    expect([...wire.imageReferences]).toEqual([0]);
  });

  it("rejects out-of-range literal examples and destinations without a label", () => {
    expect(() => indexReferences("`example attachment:7`", files)).toThrow("FEEDBACK_REFERENCE");
    expect(() => indexReferences("](attachment:6)", files)).toThrow("FEEDBACK_REFERENCE");
  });
});
