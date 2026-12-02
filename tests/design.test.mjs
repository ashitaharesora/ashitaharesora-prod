import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";

const root = new URL("../", import.meta.url);
const reference = JSON.parse(await fs.readFile(new URL("fixtures/dev-design.json", import.meta.url)));
const read = name => fs.readFile(new URL(name, root));
const hash = data => createHash("sha256").update(data).digest("hex");

test("home sections, design CSS and requested assets match DEV exactly", async () => {
  const html = (await read("index.html")).toString();
  assert.equal(hash(html.match(/  <main>[\s\S]*?  <\/main>/)[0]), reference.mainHtmlSha256);
  assert.equal(hash(await read("assets/css/style.css")), reference.designCssSha256);
  for (const [name, expected] of Object.entries(reference.assetSha256)) assert.equal(hash(await read(name)), expected, name);
  assert.ok(html.indexOf("ご相談の流れ") < html.indexOf("代表紹介・事務所の概要"));
  assert.ok(html.indexOf("代表紹介・事務所の概要") < html.indexOf('<h2 class="js-fade-up">支援事例'));
  assert.doesNotMatch(html, /syaroushi\.png|所属社会保険労務士/);
});

test("all existing headers and CMS templates load the versioned DEV stylesheet", async () => {
  for (const name of reference.headerFiles) {
    const html = (await read(name)).toString();
    assert.ok(html.includes(`assets/css/style.css?v=${reference.stylesheetVersion}`), name);
    assert.match(html, /class="brand-name-tax"/);
    assert.match(html, /class="brand-name-labor"/);
  }
});

test("bell markup is copied from DEV without turning its path into text", async () => {
  const html = (await read("index.html")).toString();
  const icon = html.match(/<svg class="seasonal-notice-icon"[\s\S]*?<\/svg>/)?.[0];
  assert.ok(icon);
  assert.ok(icon.includes(`<path d="${reference.bellPath}" />`));
  assert.equal(html.split(reference.bellPath).length - 1, 1);
  assert.equal(icon.replace(/<[^>]*>/g, "").trim(), "");
});
