// The Wire block's words and row shape, in a module of their own.
//
// 22 Dec 2026 · the front page's Wire band took its title and its "whole wire" address from `news.ts`, and with those two strings a
// fresh server loaded the news desk's whole rulebook, the story engine's candidates and the writer: a third of the code the front
// page loads cold (84 ms of about 260 ms on a development machine, 5.5 MB of heap). Reader components import from here; `news.ts`
// re-exports these, so desk code and tests read the same words. Nothing may be imported into this file.
export type WireBlockRow = { id: number; line: string; url: string; outlet: string; date: string; brand: { domain: string; name: string } | null };
export const WIRE_TITLE = "The wire", WIRE_SUB = "Links a designer should see, picked from the publications we read";
export const WIRE_DATA_HREF = "/terminal?panel=wire";
