import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { parse } from "parse5";

const root = fileURLToPath(new URL("../", import.meta.url));
const designReference = JSON.parse(await fs.readFile(new URL("./fixtures/design-reference.json", import.meta.url)));
const nodes = node => [node, ...(node.childNodes ?? []).flatMap(nodes)];
const text = node => node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(text).join("");
const hasClass = (node, name) => node.attrs?.some(attr => attr.name === "class" && attr.value.split(/\s+/).includes(name));

test("production build fetches unchanged CMS data and regenerates all detail fields safely", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "seasonal-build-"));
  try {
    await fs.cp(root, temp, { recursive: true, filter: src => ![".git", "node_modules", "tests", "docs"].includes(path.basename(src)) });
    await fs.symlink(path.join(root, "node_modules"), path.join(temp, "node_modules"), "dir");
    const plain = "一行目\n二行目\n\n空行の後 & <文字>\n$& {{ title }}";
    const rich = '<h2>見出し</h2>\n<p><strong>太字</strong><br>次の行</p><p></p><p><br></p><p><a href="/contact/">相談する</a></p><ul><li>項目</li></ul><img src="/assets/img/representative.jpg" alt="代表"><script>alert(1)</script>';
    const title = '記事の見出し " & <img src=x onerror=alert(1)> $& {{ date }}';
    const common = { title, seoTitle: title, seoDescription: title, publishedAt: "2026-12-02T00:00:00Z" };
    const fixture = {
      news: { contents: [{ ...common, id: "plain-news", body: plain, bodyFormat: "text", eyecatch: { url: 'https://example.com/x.jpg?x=" onerror="bad' } }, { ...common, id: "rich-news", body: rich }] },
      column: { contents: [{ ...common, id: "plain-column", body: plain, bodyFormat: "text" }, { ...common, id: "rich-column", body: rich, category: { name: '<b>カテゴリ</b>' } }] },
      works: { contents: [{ ...common, id: "mixed-works", consultation: plain, consultationFormat: "text", support: rich, result: "成果の一行目\r\n\r\n成果の次の行", body: rich, category: '<img src=x onerror=alert(1)>' }] },
    };
    const mock = path.join(temp, "mock-cms.mjs");
    await fs.writeFile(mock, `const data = ${JSON.stringify(fixture)};
globalThis.fetch = async (url, options) => {
  if (options.headers['X-MICROCMS-API-KEY'] !== 'fixture-only') throw new Error('Missing request header');
  const endpoint = new URL(url).pathname.split('/').pop();
  if (!data[endpoint]) throw new Error('Unexpected endpoint');
  return new Response(JSON.stringify(data[endpoint]), {status: 200});
};`);
    const runBuild = () => spawnSync("npm", ["run", "build"], {
      cwd: temp, encoding: "utf8", env: { ...process.env,
        NODE_OPTIONS: `--import=${pathToFileURL(mock).href}`,
        MICROCMS_SERVICE_DOMAIN: "fixture", MICROCMS_API_KEY: "fixture-only",
        MICROCMS_ENDPOINT_NEWS: "news", MICROCMS_ENDPOINT_BLOGS: "column", MICROCMS_ENDPOINT_WORKS: "works", MICROCMS_ENDPOINT_CATEGORIES: "",
      },
    });
    const first = runBuild();
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.doesNotMatch(first.stdout + first.stderr, /fixture-only/);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(temp, "assets/data/news.json"))), fixture.news);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(temp, "assets/data/works.json"))), fixture.works);
    const paths = ["news/plain-news", "news/rich-news", "column/plain-column", "column/rich-column", "works/mixed-works"];
    const generated = new Map();
    for (const pathname of paths) {
      const html = await fs.readFile(path.join(temp, pathname, "index.html"), "utf8");
      generated.set(pathname, html);
      const all = nodes(parse(html));
      assert.equal(text(all.find(node => node.tagName === "h2")), title);
      assert.ok(all.some(node => node.tagName === "link" && node.attrs.some(attr => attr.name === "href" && attr.value === `https://ashitaharesora.jp/${pathname}/`)));
      assert.match(html, /G-DSMJ6X1SP5/);
      assert.match(html, /x0om9ckns4/);
      assert.doesNotMatch(html, /ashitaharesora-dev|noindex/);
      assert.ok(all.every(node => (node.attrs ?? []).every(attr => !attr.name.startsWith("on"))));
      const bodies = all.filter(node => hasClass(node, "cms-body"));
      assert.equal(bodies.length, pathname.startsWith("works/") ? 4 : 1);
      for (const body of bodies) {
        assert.ok(!nodes(body).some(node => node.tagName === "script"));
        if (hasClass(body, "cms-body--richtext")) {
          assert.equal(nodes(body).filter(node => node.tagName === "br").length, 2);
          assert.ok(nodes(body).some(node => node.tagName === "strong"));
        }
      }
      if (pathname.includes("plain-")) assert.equal(text(bodies[0]), plain);
      if (pathname.startsWith("works/")) {
        assert.equal(text(bodies[0]), plain);
        assert.equal(text(bodies[2]), "成果の一行目\n\n成果の次の行");
        for (const label of ["ご相談の経緯", "弊所でサポートした内容", "サポートの成果"]) assert.match(html, new RegExp(label));
      }
    }
    const second = runBuild();
    assert.equal(second.status, 0, second.stdout + second.stderr);
    for (const [pathname, html] of generated) assert.equal(await fs.readFile(path.join(temp, pathname, "index.html"), "utf8"), html);
    for (const file of [".github/workflows/deploy-pages.yml", ".github/workflows/deploy.yml", "CNAME", "robots.txt", "sitemap.xml", "contact/index.html"]) {
      assert.equal(await fs.readFile(path.join(temp, file), "utf8"), await fs.readFile(path.join(root, file), "utf8"), file);
    }
    // The CMS build must not rewrite any existing page or its SVG markup.
    for (const file of designReference.versionedHtmlFiles) {
      assert.equal(await fs.readFile(path.join(temp, file), "utf8"), await fs.readFile(path.join(root, file), "utf8"), `${file}: changed during build`);
    }
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});
