import { describe, expect, it } from "vitest";
import { findPropTarget, getJsxTagAtCursor, getJsxTags, hasCodeShownAsText } from "./jsxTags.js";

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

describe("code shown as text", () => {
  it.each([
    'import { Button } from "./Button";\n<Button />',
    'import Button from "./Button";\n<Button />',
    'import type { Meta } from "@storybook/react-vite";\n<Button />',
    'import Button, { Icon } from "./Button";\n<Button />',
    'import "./button.css";\n<Button />',
    "<Button />;",
    "<Button>A</Button>\n  ;",
    "const x = 1;\n<Button>{x}</Button>",
    "const { x } = props;\n<Button />",
    "export const Primary = () => <Button />",
    "export default <Button />",
    "() => <Button />",
    "() => (\n  <Button />\n)",
    "return <Button />",
    "render(<Button />)",
    "// note\n<Button />",
  ])("recognizes %j", (draft) => {
    expect(hasCodeShownAsText(draft)).toBe(true);
  });

  it.each([
    "",
    "<Button />\n<Card />",
    "Import duties are due; return the form. Let us know = soon",
    '<p>import x from "y";</p>',
    "<Button onClick={() => <Card />} />",
    '{["a"].map((value) => <Button key={value}>{value}</Button>)}',
    "{/* note */}\n<Button />",
    'See <a href="https://example.com">https://example.com</a> &nbsp; <b>now</b>',
    "constant <Button /> exported",
    "Read the <a>docs</a>; then start",
    "<Badge />; <Badge />",
    "import data from the menu <Button />",
    "Next => <Button />",
  ])("leaves %j alone", (draft) => {
    expect(hasCodeShownAsText(draft)).toBe(false);
  });
});
