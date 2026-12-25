import { describe, expect, it } from "vitest";
import { findPropTarget, getJsxTagAtCursor, getJsxTags } from "./jsxTags.js";

const code = '<Card title="a > b"><Menu.Item onSelect={() => 1} {...rest} aria-label="x" /></Card><Button />';

describe("JSX tags", () => {
  it("reads names, attributes, and insertion offsets from the syntax tree", () => {
    expect(getJsxTags(code).map((tag) => [tag.name, tag.attributeNames, code.slice(tag.insertionOffset, tag.to)])).toEqual([
      ["Card", ["title"], ">"],
      ["Menu.Item", ["onSelect", "aria-label"], " />"],
      ["Button", [], " />"],
    ]);
  });

  it("ignores a tag that is still being typed", () => {
    expect(getJsxTags("<Card tit")).toEqual([]);
  });

  it("never offers an insertion point inside a comment", () => {
    const commented = "<Button\n  // note\n  disabled /* why */\n>x</Button>";
    expect(getJsxTags(commented)[0]?.insertionOffset).toBe(commented.indexOf(" /* why"));
    expect(getJsxTags("<Button // note\n>x</Button>")[0]?.insertionOffset).toBe("<Button".length);
  });

  it("does not count the outer edges of a tag as inside it", () => {
    const tags = getJsxTags("<A /><B />");
    expect(getJsxTagAtCursor(tags, 5)).toBeNull();
    expect(getJsxTagAtCursor(tags, 6)?.name).toBe("B");
  });

  it("targets the tag at the cursor, then the closest tag of the component", () => {
    const buttons = "<Button /><Card /><Button />";
    const tags = getJsxTags(buttons);
    expect(findPropTarget(tags, 3, "Button")?.from).toBe(0);
    expect(findPropTarget(tags, 12, "Button")?.from).toBe(0);
    expect(findPropTarget(tags, buttons.length, "Button")?.from).toBe(18);
    expect(findPropTarget(tags, 0, "Card")?.from).toBe(10);
    expect(findPropTarget(tags, 0, "Missing")).toBeNull();
  });
});
