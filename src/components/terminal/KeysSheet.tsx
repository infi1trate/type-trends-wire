// Terminal › Keys: a compact keys sheet (from 768 px) built from the one key registry in ia.ts; old alias keys stay in one collapsed line.
import { Fragment, useEffect } from "react";
import { KEY_MAP, SECTIONS } from "@/lib/ia";
import { Overlay } from "./primitives";

export function Cap({ k }: { k: string }) {
  return <kbd className="tk-cap">{k}</kbd>;
}
const ROWS: [string, string[]][] = [
  ["Tabs", ["←", "→"]],
  ["Switch to Read", ["`"]],
  ["Console", ["/"]],
  ["Glossary", ["?"]],
  ["Open the focused row", ["Enter"]],
  ["Close", ["Esc"]],
];

/** Focus starts on the sheet's close button (Overlay) and returns to the Keys button on close; Esc closes. */
export function KeysSheet({ onClose, onGlossary }: { onClose: () => void; onGlossary: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("keydown", key, true); document.querySelector<HTMLElement>("[data-keys-button]")?.focus(); };
  }, [onClose]);
  const aliases = KEY_MAP.filter(k => k.alias);
  return <Overlay title="KEYS" onClose={onClose}>
    <div className="grid gap-3 text-body">
      <section aria-labelledby="keys-sections">
        <h3 id="keys-sections" className="label mb-1 text-g500">Sections: <Cap k="F1" />–<Cap k="F7" /> or <Cap k="1" />–<Cap k="7" /></h3>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1">
          {SECTIONS.map((s, i) => <Fragment key={s.id}><dt><Cap k={s.key} /> <Cap k={String(i + 1)} /></dt><dd className="text-ink">{s.label}</dd></Fragment>)}
        </dl>
      </section>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 border-t border-rule pt-3">
        {ROWS.map(([label, keys]) => <Fragment key={label}><dt className="flex gap-1">{keys.map(k => <Cap key={k} k={k} />)}</dt><dd className="text-ink">{label}</dd></Fragment>)}
      </dl>
      <details className="border-t border-rule pt-2 text-g500">
        <summary className="label min-h-11 cursor-pointer content-center md:min-h-6">Older keys</summary>
        <p className="mt-1">{aliases.map((k, i) => <Fragment key={k.key}>{i ? " · " : ""}<Cap k={k.key} /> {k.label}</Fragment>)}</p>
      </details>
      <button type="button" onClick={onGlossary} className="label min-h-11 justify-self-start text-ink underline underline-offset-2 md:min-h-6">Open the full glossary (?)</button>
    </div>
  </Overlay>;
}
