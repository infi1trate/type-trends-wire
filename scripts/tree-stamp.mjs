// The build's stamp when the build host has no commit to name: the first seven hex digits of a SHA-1 over every file under src/
// (path, a zero byte, the file's bytes; paths sorted; generated route tree left out). The same tree gives the same stamp anywhere, so
// `node scripts/tree-stamp.mjs` on a checkout says what GET /api/public/health should answer as `build` when git was not there
// (8 Dec 2026: a publish answered "build":"unknown", and a release could not be told from the one before it).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SKIP = new Set(["routeTree.gen.ts"]);
function files(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out); else if (e.isFile() && !SKIP.has(e.name)) out.push(p);
  }
  return out;
}
/** Seven hex digits for the tree under `<root>/src`. */
export function treeStamp(root) {
  const src = join(root, "src"), h = createHash("sha1");
  for (const p of files(src).map(f => [relative(src, f).split(sep).join("/"), f]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    h.update(p[0]); h.update("\0"); h.update(readFileSync(p[1])); h.update("\0");
  }
  return h.digest("hex").slice(0, 7);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(treeStamp(process.cwd()));
