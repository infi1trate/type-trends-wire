// Loads the taste refresh's real inputs once, then times and compares the old and new counting. Usage: bun scripts/taste-compare.ts
import {loadTasteInput} from "../src/lib/taste/refresh.server";
import {prepareTaste,tasteCatalog,tasteUsageColors,tastePairsPalettes} from "../src/lib/taste/payloads";
import {referencePayloads} from "../src/lib/taste/payloads.reference";
import {measuredPalette} from "../src/lib/taste/store.server";
const ms:Record<string,number>={};const input=await loadTasteInput(ms);
console.log("load",JSON.stringify(ms),"sites",input.sites.length,"history",input.history.length,"historySignals",input.historySignals.length,"google",input.google.length,"crawl",input.crawlFonts.length,"oldCatalog",input.oldCatalog.length);
let t=performance.now();const ref=referencePayloads(input,measuredPalette);console.log("reference total",Math.round(performance.now()-t));
t=performance.now();const c=prepareTaste(input);const cat=tasteCatalog(c);const a=performance.now();const uc=tasteUsageColors(c);const b=performance.now();const pp=tastePairsPalettes(c,measuredPalette);const e=performance.now();
console.log("new catalog",Math.round(a-t),"usage_colors",Math.round(b-a),"pairs_palettes",Math.round(e-b));
const now={catalog:cat,...uc,...pp,nonType:c.nonType};
for(const k of ["catalog","usage","colors","pairs","palettes"] as const)console.log(k,(ref as any)[k].length,JSON.stringify((ref as any)[k])===JSON.stringify((now as any)[k])?"identical":"DIFFERENT");
console.log("nonType",JSON.stringify([...ref.nonType])===JSON.stringify([...now.nonType])?"identical":"DIFFERENT");
process.exit(0);
