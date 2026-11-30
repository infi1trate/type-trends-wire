// Times the taste refresh's phases against the live database without writing anything (dry). Usage: bun scripts/taste-time.ts [runs]
const { refreshTaste } = await import("../src/lib/taste/refresh.server");
for (let i = 0; i < Number(process.argv[2] ?? 1); i++) { const t = Date.now(); const r = await refreshTaste({ dry: true }); console.log(JSON.stringify({ total: Date.now() - t, ...r })); }
process.exit(0);
