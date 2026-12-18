import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { slicesOwed } from "../src/slices-owed.js";
const run = promisify(execFile);
const at = (iso) => Date.parse(iso) / 1000;

test("a scheduled check does every hour begun since the last check, the current hour last", () => {
  assert.deepEqual(slicesOwed({ now: at("2026-12-18T14:20:00Z"), last: at("2026-12-18T13:52:00Z") }), { owed: 1, slices: ["14/24"] });
  // The case the old count got wrong: 13:55 then 15:05 is two hours begun (14 and 15), not one.
  assert.deepEqual(slicesOwed({ now: at("2026-12-18T15:05:00Z"), last: at("2026-12-18T13:55:00Z") }).slices, ["14/24", "15/24"]);
  // And the other way: 13:05 then 14:55 is one new hour; 13 was done at 13:05.
  assert.deepEqual(slicesOwed({ now: at("2026-12-18T14:55:00Z"), last: at("2026-12-18T13:05:00Z") }).slices, ["14/24"]);
  // Across midnight.
  assert.deepEqual(slicesOwed({ now: at("2026-12-19T01:10:00Z"), last: at("2026-12-18T22:50:00Z") }).slices, ["23/24", "0/24", "1/24"]);
});

test("twelve slices at most; a scheduled check never does none", () => {
  const far = slicesOwed({ now: at("2026-12-18T14:20:00Z"), last: at("2026-12-16T02:00:00Z") });
  assert.equal(far.owed, 12);
  assert.deepEqual(far.slices, ["3/24", "4/24", "5/24", "6/24", "7/24", "8/24", "9/24", "10/24", "11/24", "12/24", "13/24", "14/24"]);
  assert.deepEqual(slicesOwed({ now: at("2026-12-18T14:50:00Z"), last: at("2026-12-18T14:05:00Z") }), { owed: 1, slices: ["14/24"] });
  for (const last of [0, "", "nonsense", undefined, at("2027-01-01T00:00:00Z")]) assert.equal(slicesOwed({ now: at("2026-12-18T14:20:00Z"), last }).owed, 12, String(last));
});

test("a check started by another job does nothing until a new hour has begun", () => {
  assert.deepEqual(slicesOwed({ now: at("2026-12-18T14:50:00Z"), last: at("2026-12-18T14:05:00Z"), nudged: true }), { owed: 0, slices: [] });
  assert.deepEqual(slicesOwed({ now: at("2026-12-18T15:01:00Z"), last: at("2026-12-18T14:59:00Z"), nudged: true }), { owed: 1, slices: ["15/24"] });
  assert.deepEqual(slicesOwed({ now: at("2026-12-18T17:30:00Z"), last: at("2026-12-18T14:59:00Z"), nudged: true }).slices, ["15/24", "16/24", "17/24"]);
});

test("a day of checks at any times does every slice once an hour begun, none twice by a nudge", () => {
  let last = at("2026-12-18T00:10:00Z"), seen = [];
  const times = ["00:40", "01:20", "01:25", "03:59", "04:00", "09:17", "09:30", "10:07", "13:23", "16:07", "16:23", "20:07", "23:59"];
  for (const t of times) {
    const now = at(`2026-12-18T${t}:00Z`), r = slicesOwed({ now, last, nudged: true });
    seen.push(...r.slices);
    if (r.owed) last = now;
  }
  assert.deepEqual(seen, Array.from({ length: 23 }, (_, i) => `${i + 1}/24`));
});

test("the command prints what the workflow reads", async () => {
  const env = { ...process.env, NOW: String(at("2026-12-18T15:05:00Z")), LAST: String(at("2026-12-18T13:55:00Z")), NUDGED: "0" };
  const { stdout } = await run("node", [resolve("src/slices-owed.js")], { env });
  assert.match(stdout, /^owed:2$/m);
  assert.match(stdout, /^slices:14\/24 15\/24$/m);
  const none = await run("node", [resolve("src/slices-owed.js")], { env: { ...env, LAST: String(at("2026-12-18T15:01:00Z")), NUDGED: "1" } });
  assert.match(none.stdout, /^owed:0$/m);
  assert.match(none.stdout, /^slices:$/m);
});

test("the workflow: other jobs start the hourly check, the watchdog does not, and nothing is installed when none is owed", () => {
  const y = readFileSync(resolve("../.github/workflows/library.yml"), "utf8");
  const list = y.match(/workflow_run:\s*\n\s*workflows: \[([^\]]+)\]/)[1].split(",").map((s) => s.trim());
  assert.deepEqual(list, ["wayback-backfill", "render-queue", "discourse-sampler", "leading-indicators"]);
  // The watchdog runs after every crawl; the crawl must never run after the watchdog, or the two would start each other for ever.
  assert.ok(!list.includes("watchdog") && !list.includes("library-crawl"));
  const names = ["wayback.yml", "requests.yml", "jetstream.yml", "indicators.yml"].map((f) => readFileSync(resolve("../.github/workflows", f), "utf8").match(/^name: (.+)$/m)[1]);
  assert.deepEqual(names, list);
  // None of the jobs that start the check is itself started by the check.
  for (const f of ["wayback.yml", "requests.yml", "jetstream.yml", "indicators.yml"]) assert.ok(!/workflow_run/.test(readFileSync(resolve("../.github/workflows", f), "utf8")), f);
  const steps = y.slice(y.indexOf("    steps:"));
  assert.ok(steps.indexOf("Pick the slices owed") < steps.indexOf("npm ci"), "what is owed is worked out before anything is installed");
  // Every step after the pick that installs or crawls stands down when nothing is owed.
  const after = steps.slice(steps.indexOf("Pick the slices owed"));
  assert.match(after, /uses: actions\/setup-node@v4\n\s+if: env\.STAND_DOWN != '1'/);
  assert.match(after, /- run: npm ci\n\s+if: env\.STAND_DOWN != '1'/);
  assert.match(after, /- if: env\.STAND_DOWN != '1'\n\s+run: for i in 1 2 3; do npx playwright install/);
  assert.match(after, /- name: Library crawl\n\s+if: env\.STAND_DOWN != '1'/);
  // GitHub reads an unset value as 0: a step that tests a value against '0' is skipped on every run that never set it (the
  // daily and weekly full runs, and runs started by hand). Steps stand down on a flag that is set to '1' and tested against '1'.
  assert.ok(!/!= '0'/.test(y.replace(/^\s*#.*$/gm, "")), "no step tests a value against '0'");
  assert.ok(y.includes(`if [ "$(echo "$out" | sed -n 's/^owed://p')" = "0" ]; then echo "STAND_DOWN=1" >> "$GITHUB_ENV"; fi`));
  assert.match(y, /Note when this hourly check ran\n\s+if: env\.HOURLY == '1' && env\.STAND_DOWN != '1' && success\(\)/);
});
