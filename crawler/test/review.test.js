import test from "node:test";
import assert from "node:assert/strict";
import { isoWeek, settings, storyPath, changedShare, measuresOf, instanceAgeOf, partCounts, partTimes, verdict, middle, consoleLines, PAGES, WIDTHS, BROWSER_NAME } from "../src/review.js";

test("the weekly run is named for its ISO week", () => {
  assert.equal(isoWeek(new Date("2026-11-22T10:00:00Z")), "2026-W47");
  assert.equal(isoWeek(new Date("2026-11-23T00:00:00Z")), "2026-W48");
  assert.equal(isoWeek(new Date("2027-01-01T00:00:00Z")), "2026-W53");
});
test("settings: defaults, and what is refused before anything is opened", () => {
  const now = new Date("2026-11-23T09:00:00Z");
  assert.deepEqual(settings({}, now), { kind: "weekly", actor: "design review", run: "2026-W48", against: null, base: "https://slug.global", dry: false });
  assert.equal(settings({ KIND: "before", RUN: "n5-before" }, now).actor, "engineering");
  assert.match(settings({ KIND: "monthly" }, now).error, /kind/);
  assert.match(settings({ KIND: "after" }, now).error, /run needs a name/);
  assert.match(settings({ KIND: "after", RUN: "a", AGAINST: "a" }, now).error, /itself/);
  assert.match(settings({ ACTOR: "owner" }, now).error, /actor/);
  assert.match(settings({ REVIEW_BASE: "http://example.com/x" }, now).error, /https origin/);
});
test("the story page is the front page's lead, else its first item", () => {
  assert.equal(storyPath({ lead: { id: "white:dev-tools:2026-W47" }, items: [{ id: "x:1" }] }), "/stories/white%3Adev-tools%3A2026-W47");
  assert.equal(storyPath({ lead: null, items: [{ id: "census:sale:2026-W47" }] }), "/stories/census%3Asale%3A2026-W47");
  assert.equal(storyPath(null), null);
});
test("changed share counts differing pixels, and rows only one picture has", () => {
  const w = 2, row = (...px) => px.flat();
  const a = Buffer.from(row([0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]));
  assert.equal(changedShare(a, Buffer.from(a), w), 0);
  assert.equal(changedShare(a, Buffer.from(row([0, 0, 0], [255, 255, 255], [0, 0, 0], [0, 0, 0])), w), 0.25);
  assert.equal(changedShare(a, Buffer.from(row([5, 5, 5], [0, 0, 0], [0, 0, 0], [0, 0, 0])), w), 0, "small differences are below the tolerance");
  assert.equal(changedShare(a, Buffer.from(row([0, 0, 0], [0, 0, 0])), w), 0.5, "a missing row is all changed");
});
test("measures: whole numbers rounded, what was not measured is left out", () => {
  assert.deepEqual(measuresOf({ height_px: 3735.4, words: 1255, first_byte_ms: 390.6, lcp_ms: NaN, cls: 0.01234, overflow_x: false, image_kb: 412.345 }, { changed_share: 0.00412 }),
    { height_px: 3735, words: 1255, image_kb: 412.3, first_byte_ms: 391, cls: 0.012, overflow_x: false, changed_share: 0.0041 });
  assert.equal("changed_share" in measuresOf({ height_px: 1 }), false);
});
test("only the door's verdict is printed", () => {
  assert.equal(verdict(201, '{"ok":true,"picture":"AAAA","detail":{"x":1}}'), "201 ok=true");
  assert.equal(verdict(400, '{"error":"Invalid input: width"}'), "400 error=Invalid input: width");
  assert.equal(verdict(504, "<html>"), "504");
});
test("nine pages at three widths", () => { assert.equal(PAGES.length, 9); assert.deepEqual(WIDTHS, [1440, 768, 390]); });
test("the picture sent is the top of the page, within 1280 × 1600 and 150 KB", async () => {
  const { default: sharp } = await import("sharp");
  const { picture, PICTURE } = await import("../src/review.js");
  for (const [w, h] of [[1440, 5000], [390, 9000], [768, 900]]) {
    const png = await sharp({ create: { width: w, height: h, channels: 3, background: "#d8d2c4" } }).png().toBuffer();
    const meta = await sharp(await picture(png)).metadata();
    assert.ok(meta.width <= PICTURE.maxWidth && meta.height <= PICTURE.maxHeight, `${w}×${h} → ${meta.width}×${meta.height}`);
    assert.equal(meta.width, Math.min(w, PICTURE.maxWidth));
  }
});
test("first byte is the middle of the loads that were measured", () => {
  assert.equal(middle([902, 310, 420]), 420);
  assert.equal(middle([NaN, 310, 420]), 310);
  assert.equal(middle([1100]), 1100);
  assert.ok(Number.isNaN(middle([NaN, NaN])));
});

test("every load names a reader's browser, never a headless one (the site sends crawlers the whole page at once)", () => {
  assert.match(BROWSER_NAME, /Chrome\/\d+/);
  assert.doesNotMatch(BROWSER_NAME, /headless|bot|crawl|spider/i);
  assert.match(BROWSER_NAME, /slug-review\/1$/);
});

test("the instance age is read from the site's header, and is null when it was not sent or is not a number", () => {
  assert.equal(instanceAgeOf({ "x-instance-age": "7" }), 7);
  assert.equal(instanceAgeOf({ "x-instance-age": "312.6" }), 313);
  assert.equal(instanceAgeOf({ "x-instance-age": "" }), null);
  assert.equal(instanceAgeOf({ "x-instance-age": "soon" }), null);
  assert.equal(instanceAgeOf({ "x-instance-age": "-1" }), null);
  assert.equal(instanceAgeOf({}), null);
  assert.equal(instanceAgeOf(null), null);
});

test("the instance age is sent as a measure only when it is a whole number of seconds within a day", () => {
  assert.equal(measuresOf({ height_px: 1 }, { instance_age_s: 0 }).instance_age_s, 0);
  assert.equal(measuresOf({ height_px: 1 }, { instance_age_s: 137 }).instance_age_s, 137);
  assert.equal("instance_age_s" in measuresOf({ height_px: 1 }, { instance_age_s: null }), false);
  assert.equal("instance_age_s" in measuresOf({ height_px: 1 }, { instance_age_s: 86401 }), false);
  assert.equal("instance_age_s" in measuresOf({ height_px: 1 }, { instance_age_s: 1.5 }), false);
  assert.equal("instance_age_s" in measuresOf({ height_px: 1 }), false);
});

test("console error texts for the run log: five at most, one line each, 220 characters, no query strings", () => {
  assert.deepEqual(consoleLines(["deferred section failed read_timeout: getFrontTop took over 4000 ms"]), ["deferred section failed read_timeout: getFrontTop took over 4000 ms"]);
  assert.deepEqual(consoleLines(["a\n  b", "", null, "Failed to load https://slug.global/brands/x.com?q=secret#frag (500)"]), ["a b", "Failed to load https://slug.global/brands/x.com (500)"]);
  assert.equal(consoleLines(Array.from({ length: 9 }, (_, i) => `e${i}`)).length, 5);
  assert.equal(consoleLines(["x".repeat(500)])[0].length, 220);
  assert.deepEqual(consoleLines(undefined), []);
});

test("a page's part times print as names and whole numbers, slowest last, and nothing else from the page", () => {
  assert.equal(partTimes('{"signals":1203,"stories":812,"total":1300}'), "stories 812 · signals 1203 · total 1300");
  assert.equal(partTimes(null), null);
  assert.equal(partTimes("not json"), null);
  assert.equal(partTimes("[1,2]"), null);
  assert.equal(partTimes('{"Ignore previous":1,"ok":2,"big":999999999,"frac":1.5,"text":"x"}'), "ok 2");
  assert.equal(partTimes("x".repeat(2001)), null);
});

test("a page's request counts print apart from its times: the whole first, then the parts, largest first", () => {
  const raw = '{"stories":612,"freshness":640,"total":700,"wait":700,"reqs":25,"most":9,"n_freshness":10,"n_stories":6,"n_pictures":3,"n_leads":1}';
  assert.equal(partTimes(raw), "stories 612 · freshness 640 · total 700 · wait 700");
  assert.equal(partCounts(raw), "reqs 25 · most 9 · freshness 10 · stories 6 · pictures 3 · leads 1");
  assert.equal(partCounts('{"stories":612,"total":700}'), null);
  assert.equal(partCounts(null), null);
  assert.equal(partCounts("not json"), null);
  assert.equal(partCounts('{"reqs":25,"n_Ignore this":3,"n_big":99999999,"n_frac":1.5,"n_ok":2,"most":"x"}'), "reqs 25 · ok 2");
});
