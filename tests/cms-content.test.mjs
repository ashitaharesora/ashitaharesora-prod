import test from "node:test";
import assert from "node:assert/strict";
import { parseFragment } from "parse5";
import { renderCmsBody, safeUrl } from "../scripts/cms-content.mjs";

const nodes = node => [node, ...(node.childNodes ?? []).flatMap(nodes)];
const text = node => node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(text).join("");

test("textarea text preserves newlines, empty lines, and literal HTML safely", () => {
  const body = '一行目\r\n二行目\r\n\r\n空行の後 & <script>alert(1)</script>\n$& {{ title }}';
  const html = renderCmsBody(body, "text");
  assert.match(html, /cms-body--text/);
  const tree = parseFragment(html);
  assert.equal(text(tree), body.replaceAll("\r\n", "\n"));
  assert.equal(nodes(tree).filter(node => node.tagName === "script").length, 0);
  assert.match(renderCmsBody("一行目\n\n二行目"), /cms-body--text/);
  assert.equal(renderCmsBody(null), "");
  assert.throws(() => renderCmsBody({ body: "本文" }), TypeError);
});

test("rich text retains paragraphs, empty paragraphs, breaks, and editor formatting", () => {
  const body = '<h2 id="見出し">見出し</h2>\n<p><strong>太字</strong><br>次の行</p><p></p><p><br></p>'
    + '<p style="text-align: center; color: #005183"><em>強調</em><a href="https://example.com/?x=1&amp;y=2" target="_blank">リンク</a></p>'
    + '<ul><li>項目1</li><li>項目2</li></ul><ol start="3"><li>番号</li></ol>'
    + '<figure><img src="https://images.microcms-assets.io/assets/test.jpg" alt="写真" width="600"><figcaption>説明</figcaption></figure>'
    + '<pre><code class="language-js">line1\nline2</code></pre><table><tbody><tr><td colspan="2">表</td></tr></tbody></table>';
  const html = renderCmsBody(body);
  const all = nodes(parseFragment(html));
  assert.match(html, /cms-body--richtext/);
  assert.equal(all.filter(node => node.tagName === "br").length, 2);
  assert.equal(all.filter(node => node.tagName === "p").length, 4);
  for (const tag of ["h2", "strong", "em", "a", "ul", "ol", "li", "img", "figcaption", "pre", "code", "table", "td"]) {
    assert.ok(all.some(node => node.tagName === tag), tag);
  }
  assert.match(html, /line1\nline2/);
  assert.match(html, /text-align: center; color: #005183/);
  assert.match(html, /rel="noopener noreferrer"/);
});

test("rich text rejects injection, obfuscated URLs, foreign markup, and unsafe CSS", () => {
  const body = '<p onclick="alert(1)" style="color: red; background-image: url(javascript:alert(1)); position: fixed">安全な本文</p>'
    + '<script>alert(1)</script><style>body{display:none}</style><iframe src="https://example.com"></iframe>'
    + '<a href="jav&#x61;script:alert(1)" target="_blank">危険なリンク</a>'
    + '<a href="java&#10;script:alert(1)">改行</a>'
    + '<img src="data:image/svg+xml,x" onerror="alert(1)"><svg onload="alert(1)"><foreignObject><p>SVG</p></foreignObject></svg>'
    + '<math><mtext><img src=x onerror=alert(1)></mtext></math><form action="https://example.com"><input></form>'
    + '<span class="site-header" id="bad id">文字</span>';
  const html = renderCmsBody(body);
  assert.doesNotMatch(html, /<script|<style|<iframe|<svg|<math|<form|onerror|onclick|onload|javascript:|data:image|background-image|position:|class="site-header"/i);
  assert.match(html, /安全な本文/);
  assert.match(html, /color: red/);
  // Reparse the serialized result to check the actual resulting HTML tree.
  const all = nodes(parseFragment(html));
  assert.ok(all.every(node => (node.attrs ?? []).every(attr => !attr.name.startsWith("on"))));
  for (const url of ["javascript:alert(1)", "java\tscript:alert(1)", "data:text/html,x", "vbscript:x"]) assert.equal(safeUrl(url), "");
  assert.equal(safeUrl("/contact/"), "/contact/");
  assert.equal(safeUrl("mailto:info@example.com"), "mailto:info@example.com");
  assert.equal(safeUrl("mailto:info@example.com", { image: true }), "");
});
