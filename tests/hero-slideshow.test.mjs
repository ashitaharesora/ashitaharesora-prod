import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";

const script = await fs.readFile(new URL("../assets/js/hero-slideshow.js", import.meta.url), "utf8");

async function setup({ reduced = false, broken = false, hidden = false } = {}) {
  const classes = new Set();
  const slide = { dataset: { slideSrc: "assets/img/Nagamachi.png" }, classList: {
    remove: name => classes.delete(name),
    toggle: name => classes.has(name) ? classes.delete(name) : classes.add(name),
  } };
  const slides = [{ dataset: { slideSrc: "assets/img/photo1.jpg" } }, slide];
  let callback;
  let interval;
  const events = {};
  const reducedMotion = { matches: reduced, addEventListener: (name, fn) => { events.motion = fn; } };
  const document = {
    hidden, baseURI: "https://ashitaharesora.jp/",
    querySelector: () => ({ querySelectorAll: () => slides }),
    addEventListener: (name, fn) => { events[name] = fn; },
  };
  class Image {
    set src(value) { queueMicrotask(() => broken ? this.onerror() : this.onload()); }
    decode() { return Promise.resolve(); }
  }
  vm.runInNewContext(script, { document, Image, URL, window: {
    matchMedia: () => reducedMotion,
    setInterval: (fn, ms) => { callback = fn; interval = ms; return 1; },
    clearInterval: () => { callback = undefined; },
  } });
  await new Promise(resolve => setImmediate(resolve));
  return { classes, events, document, reducedMotion, tick: () => callback?.(), playing: () => Boolean(callback), interval: () => interval };
}

test("slideshow changes pictures, pauses in background, and respects reduced motion", async () => {
  const hero = await setup();
  assert.equal(hero.playing(), true);
  assert.equal(hero.interval(), 6000);
  hero.tick();
  assert.ok(hero.classes.has("is-active"));
  hero.tick();
  assert.ok(!hero.classes.has("is-active"));
  hero.document.hidden = true;
  hero.events.visibilitychange();
  assert.equal(hero.playing(), false);
  hero.document.hidden = false;
  hero.events.visibilitychange();
  assert.equal(hero.playing(), true);
  hero.reducedMotion.matches = true;
  hero.events.motion();
  assert.equal(hero.playing(), false);
  assert.equal(hero.classes.size, 0);
});

test("first picture remains when image loading fails or motion is disabled", async () => {
  for (const options of [{ broken: true }, { reduced: true }, { hidden: true }]) {
    const hero = await setup(options);
    assert.equal(hero.playing(), false);
    assert.equal(hero.classes.size, 0);
  }
});
