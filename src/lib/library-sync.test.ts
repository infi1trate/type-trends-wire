import { describe, expect, it } from "vitest";
import { splitSync, type StoredSite, type SyncSite, type SyncStore } from "./library-sync";

type Row = StoredSite & { name: string };
function memory(rows: Row[]) {
  const db = new Map(rows.map(r => [r.domain, { ...r }]));
  const rpcCalls: string[][] = [], updates: string[] = [];
  const store: SyncStore = {
    async read(ds) { expect(ds.length).toBeLessThanOrEqual(200); return ds.flatMap(d => (db.has(d) ? [db.get(d)!] : [])); },
    async onboardingDomains() { return [...db.values()].filter(r => r.onboarding).map(r => r.domain); },
    async activeDomains() { return [...db.values()].filter(r => r.active).map(r => r.domain); },
    async insertOnboarding(rs) { for (const r of rs) db.set(r.domain, { ...r }); },
    async updateOnboarding(d, p) { updates.push(d); Object.assign(db.get(d)!, p); },
    async clearOnboarding(ds) { for (const d of ds) db.get(d)!.onboarding = false; },
    // The real RPC: listed rows active, every other active row inactive.
    async rpcSync(sites) { rpcCalls.push(sites.map(s => s.domain)); const l = new Set(sites.map(s => s.domain)); for (const r of db.values()) if (r.active && !l.has(r.domain)) r.active = false; for (const s of sites) Object.assign(db.get(s.domain)!, { active: true, sector: s.sector }); },
  };
  return { db, store, rpcCalls, updates };
}
const panelRow = (i: number): Row => ({ domain: `p${i}.com`, sector: "ai", name: `P${i}`, active: true, onboarding: false, panel_since: "2025-01-01T00:00:00Z" });
const panel = Array.from({ length: 300 }, (_, i) => panelRow(i));
const payload: SyncSite[] = [...panel.map(p => ({ domain: p.domain, sector: "ai" })), ...Array.from({ length: 100 }, (_, i) => ({ domain: `n${i}.com`, sector: "fintech", name: `N${i}` }))];
const none = () => null;

describe("R2a-2 sync split", () => {
  it("300 panel rows and 100 new domains leave 300 active and 100 onboarding, inactive", async () => {
    const m = memory(panel);
    expect(await splitSync(m.store, payload, none)).toMatchObject({ ok: true, panel: 300, onboarding_new: 100 });
    const all = [...m.db.values()];
    expect(all.filter(r => r.active).length).toBe(300);
    expect(all.filter(r => r.onboarding && !r.active && r.panel_since === null).length).toBe(100);
  });
  it("a second identical sync changes nothing", async () => {
    const m = memory(panel);
    await splitSync(m.store, payload, none);
    const before = JSON.stringify([...m.db.values()]);
    expect(await splitSync(m.store, payload, none)).toMatchObject({ ok: true, onboarding_new: 0, onboarding_kept: 100, onboarding_cleared: 0 });
    expect(JSON.stringify([...m.db.values()])).toBe(before);
  });
  it("a waiting brand sent with the name it already has is not written again; a new name or sector is", async () => {
    const m = memory(panel);
    await splitSync(m.store, payload, none);
    await splitSync(m.store, payload, none);
    expect(m.updates).toEqual([]); // 100 named onboarding brands, nothing to say
    const renamed = payload.map(s => (s.domain === "n7.com" ? { ...s, name: "Seven" } : s.domain === "n8.com" ? { ...s, sector: "ai" } : s));
    await splitSync(m.store, renamed, none);
    expect(m.updates).toEqual(["n7.com", "n8.com"]);
    expect(m.db.get("n7.com")).toMatchObject({ name: "Seven", onboarding: true, active: false });
    expect(m.db.get("n8.com")).toMatchObject({ sector: "ai", name: "N8" });
  });
  it("dropping a new domain clears its onboarding flag and it stays inactive", async () => {
    const m = memory(panel);
    await splitSync(m.store, payload, none);
    await splitSync(m.store, payload.filter(s => s.domain !== "n0.com"), none);
    expect(m.db.get("n0.com")).toMatchObject({ onboarding: false, active: false });
  });
  it("an onboarding row is never passed to the RPC", async () => {
    const m = memory(panel);
    await splitSync(m.store, payload, none); await splitSync(m.store, payload, none);
    for (const call of m.rpcCalls) { expect(call.length).toBe(300); expect(call.some(d => d.startsWith("n"))).toBe(false); }
  });
  it("an empty-panel payload is refused and writes nothing", async () => {
    const m = memory(panel);
    expect((await splitSync(m.store, [{ domain: "new.com", sector: "ai" }], none)).ok).toBe(false);
    expect((await splitSync(m.store, [], none)).ok).toBe(false);
    expect(m.rpcCalls.length).toBe(0); expect(m.db.has("new.com")).toBe(false);
    expect([...m.db.values()].filter(r => r.active).length).toBe(300);
  });
  it("a former member listed again goes to the RPC and is reactivated", async () => {
    const m = memory([...panel, { ...panelRow(999), active: false }]);
    await splitSync(m.store, [...payload, { domain: "p999.com", sector: "ai" }], none);
    expect(m.db.get("p999.com")?.active).toBe(true);
  });
  it("new rows take their classification", async () => {
    const m = memory(panel);
    await splitSync(m.store, payload, () => ({ category: "c", subcategory: "s" }));
    expect(m.db.get("n1.com")).toMatchObject({ category: "c", subcategory: "s", name: "N1" });
  });
  it("a list that would switch off many brands at once is refused and writes nothing; a handful of removals pass", async () => {
    const m = memory(panel);
    // A short read or a wrong file: only 250 of the 300 panel brands arrive.
    const short = await splitSync(m.store, payload.filter(s => !/^p(2[5-9]\d)\.com$/.test(s.domain)), none);
    expect(short).toMatchObject({ ok: false, error: expect.stringContaining("50 of 300") });
    expect(m.rpcCalls.length).toBe(0);
    expect([...m.db.values()].filter(r => r.active).length).toBe(300);
    expect([...m.db.values()].some(r => r.onboarding)).toBe(false);
    // Ten removals are a decision, not an accident.
    const ten = await splitSync(m.store, payload.filter(s => !/^p(29\d)\.com$/.test(s.domain)), none);
    expect(ten).toMatchObject({ ok: true, panel: 290 });
    expect([...m.db.values()].filter(r => r.active).length).toBe(290);
  });
});
