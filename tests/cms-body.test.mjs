import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { parseFragment, parse } from "parse5";
import { renderCmsBody } from "../scripts/render-cms-body.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const samples = JSON.parse(await fs.readFile(new URL("fixtures/cms-samples.json", import.meta.url)));
const design = JSON.parse(await fs.readFile(new URL("fixtures/dev-design.json", import.meta.url)));
const walk = node => [node, ...(node.childNodes ?? []).flatMap(walk)];
const text = node => node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(text).join("");
const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;

test("text preserves LF, CRLF, empty lines, and escaped literal HTML", () => {
  const value = '一行目\r\n二行目\r\n\r\n空行の後\n<script>alert(1)</script> & $&';
  const tree = parseFragment(renderCmsBody(value, "text"));
  assert.equal(text(tree), value.replaceAll("\r\n", "\n"));
  assert.equal(walk(tree).filter(node => node.tagName === "script").length, 0);
  assert.match(renderCmsBody("一行目\n\n二行目"), /data-cms-format="text"/);
  assert.equal(renderCmsBody(null), "");
  assert.throws(() => renderCmsBody({ body: "unsupported" }), TypeError);
});

test("rich HTML retains paragraphs, explicit breaks, formatting, lists, images and code", () => {
  const body = samples.news.contents[1].body;
  const output = renderCmsBody(body);
  const nodes = walk(parseFragment(output));
  assert.equal(nodes.filter(node => node.tagName === "br").length, 1);
  assert.equal(nodes.filter(node => node.tagName === "p").length, 3);
  for (const tag of ["h2", "strong", "em", "a", "ul", "ol", "li", "figure", "img", "figcaption", "pre", "code"]) assert.ok(nodes.some(node => node.tagName === tag), tag);
  assert.match(output, /コードの一行目\nコードの二行目/);
  assert.match(output, /rel="noopener noreferrer"/);
});

test("CMS body cannot insert active HTML, foreign elements, handlers, or unsafe URLs", () => {
  const value = '<p onclick="x()" style="color:#005183;position:fixed;background-image:url(javascript:x())">本文</p>'
    + '<script>x()</script><style>body{display:none}</style><iframe src="/contact/"></iframe>'
    + '<a href="jav&#x61;script:x()">リンク</a><a href="java&#10;script:x()">改行</a>'
    + '<img src="data:image/svg+xml,bad" onerror="x()"><svg onload="x()"><foreignObject><p>悪意あるSVG</p></foreignObject></svg>'
    + '<form action="/contact/"><input></form><math><mtext>数式</mtext></math>';
  const output = renderCmsBody(value);
  assert.doesNotMatch(output, /<script|<style|<iframe|<svg|<math|<form|onerror|onclick|onload|javascript:|data:image|position:|background-image/i);
  assert.match(output, /color: #005183/);
  assert.match(output, /本文/);
});

test("full fetch/build pipeline preserves every CMS field and leaves the shared design untouched", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "seasonal-v2-build-"));
  try {
    await fs.cp(root, temp, { recursive: true, filter: source => ![".git", "node_modules", "tests"].includes(path.basename(source)) && !path.basename(source).startsWith(".env") });
    await fs.symlink(path.join(root, "node_modules"), path.join(temp, "node_modules"), "dir");
    const mock = path.join(temp, "mock-api.mjs");
    await fs.writeFile(mock, `const samples=${JSON.stringify(samples)};
globalThis.fetch=async(url,options)=>{
  if(options.headers['X-MICROCMS-API-KEY']!=='fixture-only')throw new Error('Missing API header');
  const name=new URL(url).pathname.split('/').pop();
  if(!samples[name])throw new Error('Unknown endpoint');
  return new Response(JSON.stringify(samples[name]),{status:200});
};`);
    const run = () => spawnSync("npm", ["run", "build"], { cwd: temp, encoding: "utf8", env: {
      ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(mock).href}`,
      MICROCMS_SERVICE_DOMAIN: "fixture", MICROCMS_API_KEY: "fixture-only",
      MICROCMS_ENDPOINT_NEWS: "news", MICROCMS_ENDPOINT_BLOGS: "column", MICROCMS_ENDPOINT_WORKS: "works", MICROCMS_ENDPOINT_CATEGORIES: "",
    } });
    const first = run();
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.doesNotMatch(first.stdout + first.stderr, /fixture-only/);
    const pages = new Map();
    for (const [endpoint, data] of Object.entries(samples)) {
      const jsonFile = endpoint === "column" ? "blogs" : endpoint;
      assert.deepEqual(JSON.parse(await fs.readFile(path.join(temp, `assets/data/${jsonFile}.json`))), data);
      for (const item of data.contents) {
        const filename = `${endpoint}/${item.id}/index.html`;
        const html = await fs.readFile(path.join(temp, filename), "utf8");
        pages.set(filename, html);
        const nodes = walk(parse(html));
        const bodies = nodes.filter(node => attr(node, "class") === "cms-body");
        assert.equal(bodies.length, endpoint === "works" ? 4 : 1);
        for (const body of bodies) {
          if (item.bodyFormat === "text") assert.equal(text(body), item.body.replaceAll("\r\n", "\n"));
          else {
            assert.equal(walk(body).filter(node => node.tagName === "br").length, 1);
            assert.ok(walk(body).some(node => node.tagName === "strong"));
          }
        }
        assert.match(html, /assets\/css\/cms-content\.css\?v=/);
        assert.match(html, /https:\/\/ashitaharesora\.jp\//);
        assert.doesNotMatch(html, /ashitaharesora-dev|noindex/);
      }
    }
    const second = run();
    assert.equal(second.status, 0, second.stdout + second.stderr);
    for (const [filename, html] of pages) assert.equal(await fs.readFile(path.join(temp, filename), "utf8"), html);
    for (const filename of [...design.headerFiles, "assets/css/style.css", "assets/js/main.js", ".github/workflows/deploy.yml", ".github/workflows/deploy-pages.yml", "CNAME", "robots.txt", "sitemap.xml"]) {
      assert.deepEqual(await fs.readFile(path.join(temp, filename)), await fs.readFile(path.join(root, filename)), filename);
    }
    assert.doesNotMatch(await fs.readFile(path.join(temp, "index.html"), "utf8"), /cms-content\.css|cms-article-content|data-cms-format/);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});
