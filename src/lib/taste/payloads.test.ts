import {describe,expect,it} from "vitest";
import {tastePayloads,type TasteInput} from "./payloads";
import {referencePayloads} from "./payloads.reference";
import {measuredPalette,type TasteSite} from "./store.server";
import {SECTORS} from "../library";

// Fixed, seeded input shaped like the real rows: the faster counting must give every row and field the old one did.
function fixture():TasteInput{
 let a=12345;const r=()=>{a=(a+0x6d2b79f5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};
 const pick=<T,>(l:T[])=>l[Math.floor(r()*l.length)]!;
 const fonts=["Inter","inter","Helvetica Neue","GT America","Söhne","Noto Color Emoji","Material Icons","Roboto","Georgia","Graphik","Founders Grotesk","Arial",null];
 const hexes=["#112233","#ff0000","#fe0102","#00aa55","#ffffff","#000000","#3355ff","#ff66cc","#abcdef","#123456","#999999","#f0f0f0"];
 const sites:TasteSite[]=Array.from({length:160},(_,i)=>{const pal=Array.from({length:Math.floor(r()*5)},()=>pick(hexes));return {domain:`b${i}.com`,sector:pick([...SECTORS]),captured_at:`2026-11-${String(1+Math.floor(r()*28)).padStart(2,"0")}T00:00:00Z`,mode:"library",h1:pick(fonts),body:pick(fonts),traits:[],bg:r()<.8?pick(hexes):null,fg:r()<.5?pick(hexes):null,accent:r()<.85?pick(hexes):null,palette:pal,theme:pick(["light","dark",null]),tags:{t:i%3}};});
 const quarters=["2024-02","2024-05","2024-08","2024-11","2025-02","2025-05","2025-08","2025-11","2026-02","2026-05","2026-08","2026-11"];
 const historySignals=Array.from({length:1400},()=>({domain:pick(sites).domain,captured_at:`${pick(quarters)}-1${Math.floor(r()*9)}T00:00:00Z`,source:pick(["live","archive"]),signals:{type:{rendered:{h1:{family:pick(fonts)},body:{family:pick(fonts)}},declared:{h1:{family:pick(fonts)}}},color:{accent:pick(hexes),palette:[{hex:pick(hexes)},{hex:"nope"}]}}}));
 return {sites,historySignals,
  history:Array.from({length:300},()=>({domain:pick(sites).domain,quarter:"2025Q"+(1+Math.floor(r()*4)),sector:null,h1_family:pick(fonts)})),
  google:[{family:"Inter",category:"sans-serif"},{family:"Roboto",category:"sans-serif"},{family:"Georgia",category:"serif"}],
  crawlFonts:Array.from({length:120},()=>({domain:pick(sites).domain,index_name:pick(["vanguard","mainstream"]),type:{rendered:{h1:{family:pick(fonts)},body:{family:pick(fonts)}}}})),
  oldCatalog:[{key:"graphik",category:"sans-serif"},{key:"gt america",category:"sans-serif"}],topDomains:sites.slice(0,30).map(s=>s.domain)};
}

describe("taste payloads",()=>{
 it("are identical to the 0160251 counting, all five payloads and every field",()=>{
  const ref=referencePayloads(fixture(),measuredPalette),now=tastePayloads(fixture(),measuredPalette);
  expect(now.usage.length).toBeGreaterThan(50);expect(now.colors.length).toBeGreaterThan(20);expect(now.usage.some(u=>u.data["stage"]!==null)).toBe(true);
  for(const k of ["catalog","usage","colors","pairs","palettes"] as const)expect(JSON.parse(JSON.stringify(now[k]))).toEqual(JSON.parse(JSON.stringify(ref[k])));
  expect([...now.nonType]).toEqual([...ref.nonType]);
 });
});
