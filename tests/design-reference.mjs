import { parse } from "parse5";
import { createHash } from "node:crypto";

export const digest = value => createHash("sha256").update(value).digest("hex");
export const descendants = node => [node, ...(node.childNodes ?? []).flatMap(descendants)];

// Normalize deployment paths and the CMS-only hook, while retaining design
// attributes, SVG namespaces, text, element order, and all layout classes.
export function bodyFingerprint(html, pathname) {
  const body = descendants(parse(html)).find(node => node.tagName === "body");
  function normalize(node) {
    if (node.nodeName === "#comment") return null;
    if (node.nodeName === "#text") return node.value.replace(/\s+/g, " ").trim() || null;
    const attributes = (node.attrs ?? []).map(({ name, value }) => {
      if (name === "class") value = value.split(/\s+/).filter(name => name !== "cms-article-content").join(" ");
      if (["href", "src"].includes(name)) {
        value = value.replace(/^\/ashitaharesora-dev\//, "/");
        const url = new URL(value, `https://design.invalid/${pathname}`);
        if (url.origin === "https://design.invalid") {
          url.searchParams.delete("v");
          value = url.pathname + url.search + url.hash;
        }
      }
      return [name, value];
    }).sort(([a], [b]) => a.localeCompare(b));
    return [node.tagName, node.namespaceURI, attributes, (node.childNodes ?? []).map(normalize).filter(value => value !== null)];
  }
  return digest(JSON.stringify(normalize(body)));
}
