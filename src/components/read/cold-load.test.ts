// 22 Dec 2026 · what a fresh server loads before it can draw a Read page. Two imports brought the story engine's rulebooks in with
// every Read page: the methodology panel (drawn only when a reader opens it) and two words of the Wire band. This keeps them out.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(p, "utf8");

describe("a Read page does not load the rulebooks to draw itself", () => {
  it("the shell loads the methodology panel when it is opened, and never draws it on the server", () => {
    const shell = src("src/components/read/ReadShell.tsx");
    expect(shell).not.toMatch(/^import[^\n]*terminal\/Methodology/m);
    expect(shell).toContain('const Methodology = lazy(() => import("@/components/terminal/Methodology")');
    expect(shell).toContain('{overlay === "method" && <Suspense fallback={null}><Methodology onClose={close} focus={anchor} /></Suspense>}');
    // the panel opens from state that starts closed: set by a click or by the address's #m- part, in an effect
    expect(shell).toContain('useState<null | "glossary" | "method">(null)');
  });
  it("the Wire band takes its words from a module that imports nothing", () => {
    expect(src("src/components/read/FrontBands.tsx")).toContain('from "@/lib/newsroom/wire-words"');
    expect(src("src/components/read/FrontBands.tsx")).not.toMatch(/from "@\/lib\/newsroom\/news"/);
    expect(src("src/lib/newsroom/wire-words.ts")).not.toMatch(/^\s*import\s/m);
    // one set of words: the desk's module hands on the same ones
    expect(src("src/lib/newsroom/news.ts")).toContain('export { WIRE_TITLE, WIRE_SUB, WIRE_DATA_HREF } from "./wire-words";');
  });
});
