import { jsxLanguage } from "@codemirror/lang-javascript";

/** An opening or self-closing JSX tag, with offsets into the source it was read from. */
export type JsxTag = {
  attributeNames: string[];
  from: number;
  /** Where another attribute can be added: after the last one, before `>` or `/>`. */
  insertionOffset: number;
  name: string;
  to: number;
};

const WRAPPER_LENGTH = "<>".length;

/** Parses source the way the preview evaluates it: as the children of one fragment. */
export const parseJsxSource = (code: string) => jsxLanguage.parser.parse(`<>${code}</>`);

/**
 * Lists the complete opening tags in source order. It reads the syntax tree
 * rather than searching for `>`, which also appears in arrow functions and
 * comparisons inside a tag.
 */
export const getJsxTags = (code: string): JsxTag[] => {
  const tags: JsxTag[] = [];
  const read = (from: number, to: number) => code.slice(from - WRAPPER_LENGTH, to - WRAPPER_LENGTH);
  parseJsxSource(code).iterate({
    enter: ({ from, name: nodeName, node, to }) => {
      if (nodeName !== "JSXOpenTag" && nodeName !== "JSXSelfClosingTag") return;
      const end = node.lastChild;
      if (end?.name !== "JSXEndTag" && end?.name !== "JSXSelfCloseEndTag") return;
      const nameNode = node.firstChild?.nextSibling;
      if (!nameNode) return;
      let lastContentEnd = nameNode.to;
      const attributeNames: string[] = [];
      for (let child = nameNode.nextSibling; child && child.from < end.from; child = child.nextSibling) {
        if (child.name.endsWith("Comment")) continue;
        lastContentEnd = child.to;
        const attributeName = child.name === "JSXAttribute" ? child.firstChild : null;
        if (attributeName) attributeNames.push(read(attributeName.from, attributeName.to));
      }
      tags.push({
        attributeNames,
        from: from - WRAPPER_LENGTH,
        insertionOffset: lastContentEnd - WRAPPER_LENGTH,
        name: read(nameNode.from, nameNode.to),
        to: to - WRAPPER_LENGTH,
      });
    },
  });
  return tags;
};

/** The innermost opening tag around the cursor. Its two outer edges do not count as inside. */
export const getJsxTagAtCursor = (tags: JsxTag[], cursor: number): JsxTag | null =>
  tags.filter((tag) => tag.from < cursor && cursor < tag.to).at(-1) ?? null;

/**
 * Chooses the tag that a prop of `componentName` belongs to: the tag around the
 * cursor, or else the closest tag of that component, preferring one before the
 * cursor. Returns null when the source has no such tag.
 */
export const findPropTarget = (tags: JsxTag[], cursor: number, componentName: string): JsxTag | null => {
  const current = getJsxTagAtCursor(tags, cursor);
  if (current?.name === componentName) return current;
  const matches = tags.filter((tag) => tag.name === componentName);
  return matches.filter((tag) => tag.from <= cursor).at(-1) ?? matches[0] ?? null;
};
