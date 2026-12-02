import { parseFragment, serialize } from "parse5";

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

// Parse URLs after HTML entity decoding. Reject executable schemes and controls.
export function safeUrl(value, { image = false } = {}) {
  const url = String(value ?? "").trim();
  if (!url || /[\u0000-\u0020\u007f]/.test(url)) return "";
  try {
    const protocol = new URL(url, "https://ashitaharesora.jp/").protocol;
    return (image ? ["http:", "https:"] : ["http:", "https:", "mailto:", "tel:"])
      .includes(protocol) ? url : "";
  } catch {
    return "";
  }
}

const allowedTags = new Set([
  "p", "br", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i",
  "u", "s", "del", "sub", "sup", "mark", "small", "span", "div", "a", "ul", "ol", "li",
  "blockquote", "pre", "code", "hr", "img", "figure", "figcaption", "table", "caption",
  "thead", "tbody", "tfoot", "tr", "th", "td", "dl", "dt", "dd",
]);
const droppedTags = new Set([
  "script", "style", "iframe", "object", "embed", "template", "noscript", "form", "input",
  "button", "textarea", "select", "option", "link", "meta", "base",
]);
const color = /^(?:#[\da-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%+-]+\)|[a-z]+)$/i;
const styleValues = {
  "text-align": /^(left|center|right|justify)$/,
  "color": color,
  "background-color": color,
  "font-size": /^\d{1,3}(?:\.\d+)?(?:px|em|rem|%)$/,
  "font-weight": /^(normal|bold|[1-9]00)$/,
  "text-decoration": /^(none|underline|line-through)$/,
};

function safeStyle(style) {
  return style.split(";").flatMap(declaration => {
    const [name, value, ...rest] = declaration.split(":").map(part => part.trim());
    return !rest.length && styleValues[name]?.test(value) ? [`${name}: ${value}`] : [];
  }).join("; ");
}

function cleanAttributes(node) {
  return node.attrs.flatMap(attribute => {
    const { name, value, namespace } = attribute;
    if (namespace) return [];
    if (name === "style") {
      const style = safeStyle(value);
      return style ? [{ name, value: style }] : [];
    }
    if (name === "title" || name === "alt" && node.tagName === "img") return [attribute];
    if (name === "id" && /^[\p{L}\p{N}_:-]+$/u.test(value)) return [attribute];
    if (name === "class" && node.tagName === "code" && /^language-[\w-]+$/.test(value)) return [attribute];
    if (name === "href" && node.tagName === "a" || name === "src" && node.tagName === "img") {
      const url = safeUrl(value, { image: name === "src" });
      return url ? [{ name, value: url }] : [];
    }
    if (name === "target" && node.tagName === "a" && value === "_blank") return [attribute];
    if (["width", "height"].includes(name) && node.tagName === "img" && /^\d{1,5}$/.test(value)) return [attribute];
    if (["colspan", "rowspan"].includes(name) && ["td", "th"].includes(node.tagName) && /^\d{1,3}$/.test(value)) return [attribute];
    if (name === "start" && node.tagName === "ol" && /^-?\d{1,6}$/.test(value)) return [attribute];
    return [];
  });
}

function sanitizeChildren(parent) {
  parent.childNodes = (parent.childNodes ?? []).flatMap(node => {
    if (node.nodeName === "#text") return [node];
    if (!node.tagName || node.namespaceURI !== "http://www.w3.org/1999/xhtml" || droppedTags.has(node.tagName)) return [];
    sanitizeChildren(node);
    if (!allowedTags.has(node.tagName)) {
      for (const child of node.childNodes) child.parentNode = parent;
      return node.childNodes;
    }
    node.attrs = cleanAttributes(node);
    if (node.tagName === "a") node.attrs.push({ name: "rel", value: "noopener noreferrer" });
    if (node.tagName === "img") node.attrs.push({ name: "loading", value: "lazy" });
    return [node];
  });
}

/**
 * REST responses contain strings without field-type metadata. Existing HTML is
 * detected with an HTML parser; bare text keeps its newlines. If a textarea
 * intentionally contains HTML examples, set the optional <field>Format to text.
 * Supported overrides: text / richtext (otherwise auto).
 */
export function renderCmsBody(value, format = "auto") {
  if (value == null || value === "") return "";
  if (typeof value !== "string") throw new TypeError("CMS本文は文字列で指定してください。");
  const fragment = parseFragment(value);
  const isRichText = format === "richtext" || format !== "text" && fragment.childNodes.some(node => node.tagName);
  if (!isRichText) return `<div class="cms-body cms-body--text">${escapeHtml(value)}</div>`;
  sanitizeChildren(fragment);
  return `<div class="cms-body cms-body--richtext">${serialize(fragment)}</div>`;
}
