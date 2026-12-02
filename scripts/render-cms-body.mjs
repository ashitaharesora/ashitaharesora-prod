import { parseFragment, serialize } from "parse5";

const htmlNamespace = "http://www.w3.org/1999/xhtml";
const tags = new Set("p br div span h1 h2 h3 h4 h5 h6 strong b em i u s del mark sub sup small a ul ol li blockquote pre code hr img figure figcaption table caption thead tbody tfoot tr th td dl dt dd".split(" "));
const removeSubtree = new Set("script style iframe object embed template noscript form input button textarea select option link meta base".split(" "));

export function escapeText(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function cleanUrl(value, image) {
  if (!value || /[\x00-\x20\x7f]/.test(value)) return "";
  try {
    const protocol = new URL(value, "https://ashitaharesora.jp/").protocol;
    const protocols = image ? ["https:", "http:"] : ["https:", "http:", "mailto:", "tel:"];
    return protocols.includes(protocol) ? value : "";
  } catch {
    return "";
  }
}

function cleanStyle(value) {
  const rules = {
    "color": /^(?:#[\da-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\))$/i,
    "background-color": /^(?:#[\da-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\))$/i,
    "text-align": /^(?:left|center|right|justify)$/,
    "font-size": /^\d{1,3}(?:\.\d+)?(?:px|em|rem|%)$/,
    "font-weight": /^(?:bold|normal|[1-9]00)$/,
    "text-decoration": /^(?:underline|line-through|none)$/,
  };
  return value.split(";").flatMap(declaration => {
    const parts = declaration.split(":").map(part => part.trim());
    return parts.length === 2 && rules[parts[0]]?.test(parts[1]) ? [`${parts[0]}: ${parts[1]}`] : [];
  }).join("; ");
}

function cleanAttributes(element) {
  const result = [];
  for (const { name, value, namespace } of element.attrs) {
    if (namespace) continue;
    let safeValue;
    if (name === "title" || name === "alt" && element.tagName === "img") safeValue = value;
    if (name === "id" && /^[\p{L}\p{N}_:-]+$/u.test(value)) safeValue = value;
    if (name === "class" && element.tagName === "code" && /^language-[\w-]+$/.test(value)) safeValue = value;
    if (name === "style") safeValue = cleanStyle(value) || undefined;
    if (name === "href" && element.tagName === "a") safeValue = cleanUrl(value, false) || undefined;
    if (name === "src" && element.tagName === "img") safeValue = cleanUrl(value, true) || undefined;
    if (name === "target" && element.tagName === "a" && value === "_blank") safeValue = value;
    if (["width", "height"].includes(name) && element.tagName === "img" && /^\d{1,5}$/.test(value)) safeValue = value;
    if (["colspan", "rowspan"].includes(name) && ["td", "th"].includes(element.tagName) && /^\d{1,3}$/.test(value)) safeValue = value;
    if (name === "start" && element.tagName === "ol" && /^-?\d{1,6}$/.test(value)) safeValue = value;
    if (safeValue !== undefined) result.push({ name, value: safeValue });
  }
  if (element.tagName === "a") result.push({ name: "rel", value: "noopener noreferrer" });
  if (element.tagName === "img") result.push({ name: "loading", value: "lazy" });
  return result;
}

function cleanTree(parent) {
  const children = [];
  for (const child of parent.childNodes ?? []) {
    if (child.nodeName === "#text") {
      children.push(child);
    } else if (child.namespaceURI === htmlNamespace && !removeSubtree.has(child.tagName)) {
      cleanTree(child);
      if (tags.has(child.tagName)) {
        child.attrs = cleanAttributes(child);
        children.push(child);
      } else {
        for (const grandchild of child.childNodes) {
          grandchild.parentNode = parent;
          children.push(grandchild);
        }
      }
    }
  }
  parent.childNodes = children;
}

/**
 * microCMS REST strings do not include their field schema. In auto mode, HTML
 * elements select rich text; otherwise text is escaped and its newlines kept.
 * An optional <field>Format of text/richtext removes ambiguity for literal HTML
 * examples in a textarea. No microCMS API/schema configuration is changed here.
 */
export function renderCmsBody(value, format = "auto") {
  if (value == null || value === "") return "";
  if (typeof value !== "string") throw new TypeError("microCMS本文は文字列である必要があります。");
  const fragment = parseFragment(value);
  const rich = format === "richtext" || format !== "text" && fragment.childNodes.some(node => node.tagName);
  if (!rich) return `<div class="cms-body" data-cms-format="text">${escapeText(value)}</div>`;
  cleanTree(fragment);
  return `<div class="cms-body" data-cms-format="richtext">${serialize(fragment)}</div>`;
}
