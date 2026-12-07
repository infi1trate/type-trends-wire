// Times the taste refresh's phases against the live database. Usage: bun scripts/taste-time.ts [runs] [--write]
// Without --write it is dry (computes everything, writes nothing). --write runs the real refresh, RPC included.
const { refreshTaste } = await import("../src/lib/taste/refresh.server");
const dry = !process.argv.includes("--write"), runs = Number(process.argv.find(a => /^\d+$/.test(a)) ?? 1);
for (let i = 0; i < runs; i++) { const t = performance.now(); const r = await refreshTaste({ dry }); console.log(JSON.stringify({ total: Math.round(performance.now() - t), ms: r.ms, catalog: r.catalog, usage: r.usage, colors: r.colors, pairs: r.pairs, palettes: r.palettes })); }
process.exit(0);
