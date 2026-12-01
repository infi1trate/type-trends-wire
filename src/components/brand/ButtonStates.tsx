import { useState } from "react";
import { QuietControl, Raised, Secondary } from "./Containers";

const STATES = ["rest", "hover", "focus", "active", "disabled"] as const;
/** Explicit specimen states, using the same controls and state selectors as the live UI. */
export function ButtonStates() {
  const [selected, setSelected] = useState(false);
  return <div className="button-states overflow-x-auto">
    <table className="w-full border-collapse text-left" aria-label="Button states">
      <thead><tr><th scope="col" className="ed-kicker p-3">State</th><th scope="col" className="ed-kicker p-3">Raised</th><th scope="col" className="ed-kicker p-3">Secondary</th><th scope="col" className="ed-kicker p-3">Quiet control</th></tr></thead>
      <tbody>{STATES.map(state => <tr key={state} className="ed-hair">
        <th scope="row" className="ed-kicker p-3">{state}</th>
        <td className="p-3"><Raised data-state={state} disabled={state === "disabled"}>Receipts <span className="action-arrow" aria-hidden="true">→</span></Raised></td>
        <td className="p-3"><Secondary data-state={state} disabled={state === "disabled"}>Compare</Secondary></td>
        <td className="p-3"><QuietControl data-state={state} disabled={state === "disabled"} aria-pressed={state === "active" || selected} onClick={() => setSelected(s => !s)}>Read</QuietControl></td>
      </tr>)}</tbody>
    </table>
  </div>;
}