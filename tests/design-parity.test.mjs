import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "parse5";
import { bodyFingerprint, descendants, digest } from "./design-reference.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const reference = JSON.parse(await fs.readFile(new URL("./fixtures/design-reference.json", import.meta.url)));
const read = name => fs.readFile(path.join(root, name));

test("page bodies match the pinned development design, including SVG and responsive classes", async () => {
  for (const [name, expected] of Object.entries(reference.pageBodyHashes)) {
    assert.equal(bodyFingerprint((await read(name)).toString(), name), expected, name);
  }
  const css = (await read("assets/css/style.css")).toString();
  const designCss = css.slice(0, css.indexOf("\n/* CMS詳細本文だけに適用。"));
  assert.equal(digest(designCss), reference.designCssHash);
  assert.ok(css.slice(designCss.length).split("\n").filter(line => line.includes("{")).every(line => line.startsWith(".cms-article-content ")));
  for (const [name, expected] of Object.entries(reference.assetHashes)) assert.equal(digest(await read(name)), expected, name);
  const mainJs = (await read("assets/js/main.js")).toString();
  assert.equal(digest(mainJs.slice(mainJs.indexOf("document.addEventListener('DOMContentLoaded'"))), reference.developmentMainJsHash);
});

test("bell path is an SVG attribute and never visible page text", async () => {
  const all = descendants(parse((await read("index.html")).toString()));
  const svg = all.find(node => node.tagName === "svg" && node.attrs.some(attr => attr.name === "class" && attr.value === "seasonal-notice-icon"));
  assert.ok(svg);
  assert.equal(svg.namespaceURI, "http://www.w3.org/2000/svg");
  const paths = descendants(svg).filter(node => node.tagName === "path");
  assert.equal(paths.length, 1);
  assert.equal(paths[0].attrs.find(attr => attr.name === "d")?.value, reference.bellPath);
  assert.ok(all.filter(node => node.nodeName === "#text").every(node => !node.value.includes(reference.bellPath)));
});

test("every shared CSS/JS reference includes its actual content hash, including CMS templates", async () => {
  for (const name of reference.versionedHtmlFiles) {
    const all = descendants(parse((await read(name)).toString()));
    for (const node of all) for (const attribute of node.attrs ?? []) {
      if (!["href", "src"].includes(attribute.name)) continue;
      const url = new URL(attribute.value, `https://site.invalid/${name}`);
      if (url.origin !== "https://site.invalid") continue;
      const asset = url.pathname.replace(/^\//, "");
      if (asset !== "assets/css/style.css" && !/^assets\/js\/(main|posts|hero-slideshow|blog)\.js$/.test(asset)) continue;
      assert.equal(url.searchParams.get("v"), digest(await read(asset)).slice(0, 12), `${name}: ${asset}`);
    }
  }
});
