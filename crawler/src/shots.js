// Reel shots: full-page pictures of slug's own public pages for a film about the site (hand-run only, never scheduled). It reads the
// live site the way a reader's browser does, one page at a time with a pause between pages, posts nothing and stores nothing on the
// site. The pictures leave as a short-lived workflow artifact.
//   SHOTS='[{"id":"today","path":"/","width":1440}]' node src/shots.js
import { chromium } from "playwright";
import fs from "node:fs";
import { BROWSER_NAME } from "./review.js";

const base = String(process.env.REVIEW_BASE || "https://slug.global").replace(/\/+$/, "");
const out = process.env.SHOTS_OUT || ".cache/shots";
const shots = JSON.parse(process.env.SHOTS || "[]").filter(s => /^[a-z0-9-]{1,40}$/.test(String(s.id)) && typeof s.path === "string" && s.path.startsWith("/") && !s.path.startsWith("//"));
if (!shots.length) { console.error("no shots asked for"); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
let taken = 0;
for (const s of shots) {
  const width = Math.min(1920, Math.max(360, Number(s.width) || 1440)), scale = Math.min(3, Math.max(1, Number(s.scale) || 1));
  const ctx = await browser.newContext({ viewport: { width, height: Number(s.height) || 900 }, deviceScaleFactor: scale, userAgent: BROWSER_NAME, reducedMotion: "reduce" });
  try {
    const page = await ctx.newPage();
    const res = await page.goto(base + s.path, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => null);
    await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } window.scrollTo(0, 0); }).catch(() => null);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => null);
    await page.evaluate(() => Promise.all([...document.images].map(async i => {
      if (!(i.complete && i.naturalWidth > 0)) { i.loading = "eager"; await new Promise(r => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); setTimeout(r, 8000); if (i.complete) r(); }); }
      await Promise.race([i.decode().catch(() => null), new Promise(r => setTimeout(r, 4000))]);
    }))).catch(() => null);
    await page.evaluate(() => document.fonts.ready).catch(() => null);
    await page.waitForTimeout(700);
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    // "scroll": a picture of the window itself after scrolling that far down, the way a reader sees a page mid-scroll (what sticks, what leaves).
    const scroll = Math.max(0, Number(s.scroll) || 0);
    if (scroll > 0) {
      await page.evaluate(y => window.scrollTo(0, y), scroll); await page.waitForTimeout(500);
      await page.screenshot({ path: `${out}/${s.id}.jpg`, type: "jpeg", quality: 90, animations: "disabled", caret: "hide" });
      console.log(`${s.id}: ${res?.status()} ${width} wide, the window at ${scroll} of ${h} at ${scale}x`);
    } else {
      const clip = { x: 0, y: 0, width, height: Math.min(h, Number(s.max) || 6000) };
      await page.screenshot({ path: `${out}/${s.id}.jpg`, type: "jpeg", quality: 90, fullPage: true, clip, animations: "disabled", caret: "hide" });
      console.log(`${s.id}: ${res?.status()} ${width}×${clip.height} of ${h} at ${scale}x`);
    }
    taken++;
  } catch (e) { console.log(`${s.id}: failed (${e instanceof Error ? e.message.split("\n")[0] : "error"})`); }
  finally { await ctx.close().catch(() => null); }
  await new Promise(r => setTimeout(r, 2500));
}
await browser.close();
console.log(`${taken} of ${shots.length} taken`);
process.exit(taken ? 0 : 1);
