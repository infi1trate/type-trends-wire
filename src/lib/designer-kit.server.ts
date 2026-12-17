// The request path reads stored rows only. Trait membership and first dates are built in the weekly library step.
import { supabaseAnon } from "./mcp/supabase";
import type { KitRecord } from "./designer-kit";
export async function loadKitRecords(): Promise<KitRecord[]> {
  const rows: KitRecord[] = [];
  for (let from = 0; from < 10000; from += 1000) {
    const r = await supabaseAnon().from("brand_kit_records").select("payload").order("domain").range(from, from + 999);
    if (r.error) throw new Error("designer_kit_read_failed");
    rows.push(...(r.data ?? []).map(r => r.payload as unknown as KitRecord));
    if ((r.data ?? []).length < 1000) break;
  }
  return rows;
}
export async function loadReferenceKit() {
  const [rows, { picturesSafe }, { iconsFor }] = await Promise.all([loadKitRecords(), import("./pictures.server"), import("./pictures")]);
  const pics = await picturesSafe();
  // Crop policies and the serving route enforce opt-out; never store pictures in the kit.
  // Every desktop crop, by the shared crop reader (read.server.ts `cropRows`: the pages side by side, same rows in id order).
  const crops = await import("./read.server").then(m => m.cropRows(supabaseAnon(), { desktop: true })).catch(() => { throw new Error("reference_crops_read_failed"); });
  // Only crops of brands on the boards: the table also holds crops of brands still onboarding or no longer tracked, and
  // everything returned here is sent to the reader's browser with the page.
  const inKit = new Set(rows.map(r => r.domain));
  return { rows, crops: crops.filter(c => inKit.has(c.domain)), icons: iconsFor(pics, rows.map(r => r.domain)) };
}