// TEST ONLY: the refresh's counting exactly as it stood at 0160251, kept so payloads.test.ts can prove the faster
// version produces identical rows. Never import from app code.
import {buildFontCatalog,isNonType} from "./fonts";
import {normalizeFont as normalizeFontRaw} from "../library-diff";
import {forecastSeries,type SeriesPoint} from "../forecast";
import {SECTORS,obj} from "../library";
import {colorTicker as colorTickerRaw,oklch as oklchRaw} from "./color";
import type {TasteInput} from "./payloads";
import type {TasteSite} from "./store.server";
const memo=<T,>(f:(s:string)=>T)=>{const m=new Map<string,T>();return (s:string):T=>{if(m.has(s))return m.get(s) as T;const v=f(s);m.set(s,v);return v;};};
const normalizeFont=memo(normalizeFontRaw),colorTicker=memo(colorTickerRaw),oklch=memo(oklchRaw);
export function referencePayloads(i:TasteInput,measuredPalette:(s:TasteSite)=>Record<string,unknown>|null){
 const {history,historySignals,google,crawlFonts,oldCatalog}=i,rawSites=i.sites,setters={data:i.topDomains.map(domain=>({domain}))};
 const nonType=new Set<string>(),face=(v:string|null)=>{if(v&&isNonType(v)){nonType.add(normalizeFont(v));return null;}return v;};
 const sites=rawSites.map(s=>({...s,h1:face(s.h1),body:face(s.body)}));
 const allNames=[...sites.flatMap(s=>[s.h1,s.body]),...history.map(s=>s.h1_family),...historySignals.flatMap(s=>{const t=obj(obj(s.signals)['type']);return ['h1','body'].flatMap(r=>[obj(obj(t['rendered'])[r])['family'],obj(obj(t['declared'])[r])['family']]);})].filter((v):v is string=>typeof v==="string");
 const top=new Set(setters.data?.map(s=>s.domain)??[]),topSites=sites.filter(s=>top.has(s.domain));
 const fontDomains=new Map<string,Set<string>>(),seenOn=(family:unknown,domain:string|null)=>{if(typeof family!=="string"||!domain)return;if(isNonType(family)){nonType.add(normalizeFont(family));return;}const key=normalizeFont(family);if(!key)return;const set=fontDomains.get(key)??new Set<string>();set.add(domain.replace(/^www\./,""));fontDomains.set(key,set);};
 for(const s of sites){seenOn(s.h1,s.domain);seenOn(s.body,s.domain);}for(const h of history)seenOn(h.h1_family,h.domain);
 for(const snap of historySignals){const t=obj(obj(snap.signals)['type']);for(const r of ['h1','body']){seenOn(obj(obj(t['rendered'])[r])['family'],snap.domain);seenOn(obj(obj(t['declared'])[r])['family'],snap.domain);}}
 for(const c of crawlFonts){const t=obj(c.type);for(const r of ['h1','body']){seenOn(obj(obj(t['rendered'])[r])['family'],c.domain);seenOn(obj(obj(t['declared'])[r])['family'],c.domain);}}
 const catalog=buildFontCatalog(allNames,google,fontDomains);for(const c of catalog){const old=oldCatalog.find(o=>o.key===c.key);if(c.category==="unknown"&&old&&old.category!=="unknown")c.category=old.category as typeof c.category;}
 // Per crawl index and role: rows with a rendered family, and how many used each key (counted once, not per key).
 const crawlTally=new Map<string,{n:number;used:Map<string,number>}>();for(const c of crawlFonts)for(const role of ['h1','body']){const f=obj(obj(obj(c.type)['rendered'])[role])['family'];if(typeof f!=='string')continue;const k=`${c.index_name}|${role}`,v=crawlTally.get(k)??{n:0,used:new Map<string,number>()};v.n++;const key=normalizeFont(String(f));v.used.set(key,(v.used.get(key)??0)+1);crawlTally.set(k,v);}
 const crawlShare=(index:string,key:string,role:string)=>{const v=crawlTally.get(`${index}|${role}`);return v?.n?(v.used.get(key)??0)/v.n:null;};
 const quarter=(date:string)=>`${date.slice(0,4)}Q${Math.floor((Number(date.slice(5,7))-1)/3)+1}`;
 // Latest sample per domain/quarter; prefer live, matching history facade semantics.
 const hs=new Map<string,typeof historySignals[number]>();for(const s of historySignals){const k=`${s.domain}|${quarter(s.captured_at)}`,p=hs.get(k);if(!p||p.source!=="live"||s.source==="live")hs.set(k,s);}
 const sectorOf=new Map(sites.map(s=>[s.domain,s.sector]));
 // Per-sample facts computed once: quarter, measured family per role (undefined = not counted), color tickers (null = no valid hex).
 const samples=[...hs.values()].map(snap=>{const t=obj(obj(snap.signals)['type']),fam=(role:string)=>{const f=obj(obj(t['rendered'])[role])['family'];return typeof f==="string"&&!isNonType(f)?normalizeFont(f):undefined;};const c=obj(obj(snap.signals)['color']),palette=Array.isArray(c['palette'])?c['palette'].map(p=>obj(p)['hex']):[],hexes=[c['accent'],...palette].filter((v):v is string=>typeof v==="string"&&/^#[\da-f]{6}$/i.test(v));
  return {domain:snap.domain,q:quarter(snap.captured_at),h1:fam('h1'),body:fam('body'),colorKeys:hexes.length?new Set(hexes.map(colorTicker)):null};});
 const usage: {key:string;scope:string;role:string;data:Record<string,unknown>}[]=[],colors:{key:string;scope:string;data:Record<string,unknown>}[]=[];
 for(const scope of ['all',...SECTORS]){const subset=sites.filter(s=>scope==="all"||s.sector===scope);
  // One pass over the scope's samples per role and for colours: per quarter, the samples counted and how many used each key (the per-key
  // loops over every sample took 9–12 s at 566 brands; the counts are the same).
  const inScope=samples.filter(snap=>scope==="all"||sectorOf.get(snap.domain)===scope),tally=(keysOf:(snap:typeof samples[number])=>Iterable<string>|null)=>{const m=new Map<string,{n:number;used:Map<string,number>}>();for(const snap of inScope){const ks=keysOf(snap);if(!ks)continue;const v=m.get(snap.q)??{n:0,used:new Map<string,number>()};v.n++;for(const k of ks)v.used.set(k,(v.used.get(k)??0)+1);m.set(snap.q,v);}return m;};
  const roleTally={h1:tally(snap=>snap.h1===undefined?null:[snap.h1]),body:tally(snap=>snap.body===undefined?null:[snap.body])},colorTally=tally(snap=>snap.colorKeys);
  for(const role of ['h1','body'] as const){const measured=subset.filter(s=>s[role]),keys=new Set(measured.map(s=>normalizeFont(s[role]??"")));for(const key of keys){const uses=measured.filter(s=>normalizeFont(s[role]??"")===key),all=sites.filter(s=>s[role]),allUses=all.filter(s=>normalizeFont(s[role]??"")===key),quarters=new Map<string,{n:number;used:number}>();
   for(const [q,t] of roleTally[role])quarters.set(q,{n:t.n,used:t.used.get(key)??0});
   const series:SeriesPoint[]=[...quarters].map(([q,v])=>({quarter:q,share:v.used/v.n,denom:v.n,coverage:v.n/Math.max(1,subset.length)})).sort((a,b)=>a.quarter.localeCompare(b.quarter)),fit=forecastSeries(series,scope);
   const trendsetterSites=topSites.filter(s=>normalizeFont(s[role]??"")===key).length,vanguard=crawlShare('vanguard',key,role),mainstream=crawlShare('mainstream',key,role);
   usage.push({key,scope,role,data:{sites:uses.length,denom:measured.length,share:uses.length/Math.max(1,measured.length),share_all:allUses.length/Math.max(1,all.length),stage:fit.status==="ok"?fit.stage:null,momentum:fit.status==="ok"?fit.momentum:null,series,trendsetter_sites:trendsetterSites,trendsetter_n:topSites.length,trendsetter_share:topSites.length?trendsetterSites/topSites.length:null,vanguard_spread:vanguard!==null&&mainstream!==null?(vanguard-mainstream)*100:null,used_by:uses.slice(0,5).map(s=>s.domain)}});}}
  const measured=subset.filter(s=>s.accent||s.palette.length),keys=new Set(measured.flatMap(s=>[s.accent,...s.palette].filter((c):c is string=>!!c).map(colorTicker)));
  for(const key of keys){const has=(s:typeof sites[number])=>[s.accent,...s.palette].some(c=>c&&colorTicker(c)===key),uses=measured.filter(has),quarters=new Map<string,{n:number;used:number}>();
   for(const [q,t] of colorTally)quarters.set(q,{n:t.n,used:t.used.get(key)??0});
   const series=[...quarters].map(([q,v])=>({quarter:q,share:v.used/v.n,denom:v.n,coverage:v.n/Math.max(1,subset.length)})).sort((a,b)=>a.quarter.localeCompare(b.quarter)),fit=forecastSeries(series,scope),hexes=[...new Set(uses.flatMap(s=>[s.accent,...s.palette].filter((c):c is string=>!!c&&colorTicker(c)===key)))];
   const distance=(a:string,b:string)=>{const x=oklch(a),y=oklch(b);return Math.hypot(x.L-y.L,x.C-y.C,Math.min(Math.abs(x.h-y.h),360-Math.abs(x.h-y.h))/360);};const total=new Map(hexes.map(h=>[h,hexes.reduce((n,x)=>n+distance(h,x),0)])),medoid=hexes.sort((a,b)=>(total.get(a)??0)-(total.get(b)??0))[0]??null;
   colors.push({key,scope,data:{share:uses.length/Math.max(1,measured.length),sites:uses.length,denom:measured.length,series,stage:fit.status==="ok"?fit.stage:null,momentum:fit.status==="ok"?fit.momentum:null,example_hex:medoid,example_domains:uses.slice(0,5).map(s=>s.domain)}});}
 }
 const pairMap=new Map<string,typeof sites>();for(const s of sites)if(s.h1&&s.body){const key=`${normalizeFont(s.h1)}|${normalizeFont(s.body)}`;pairMap.set(key,[...pairMap.get(key)??[],s]);}
 const pairs=[...pairMap].map(([key,list])=>({key,data:{h1_key:normalizeFont(list[0]?.h1??""),body_key:normalizeFont(list[0]?.body??""),count:list.length,denom:sites.filter(s=>s.h1&&s.body).length,sectors:[...new Set(list.map(s=>s.sector))],domains:list.slice(0,5).map(s=>s.domain),sector_counts:Object.fromEntries(SECTORS.map(scope=>[scope,list.filter(s=>s.sector===scope).length]))}}));
 const palettes=sites.flatMap(s=>{const p=measuredPalette(s);return p?[{domain:s.domain,data:{...p,sector:s.sector,theme:s.theme,mode:s.mode,tags:s.tags,captured_at:s.captured_at}}]:[];});
 return {catalog,usage,colors,pairs,palettes,nonType};
}
