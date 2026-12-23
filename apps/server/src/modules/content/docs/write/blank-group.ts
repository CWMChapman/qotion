import * as Y from "yjs";

/** True when the group is just the one empty paragraph of a page nobody has written on (the seed). */
export function isBlankGroup(group: Y.XmlElement): boolean {
  const [container, ...others] = group.toArray();
  if (others.length > 0 || !(container instanceof Y.XmlElement)) return false;
  const [body, ...children] = container.toArray();
  if (children.length > 0 || !(body instanceof Y.XmlElement) || body.nodeName !== "paragraph") return false;
  return body.toArray().every((node) => node instanceof Y.XmlText && node.length === 0);
}
