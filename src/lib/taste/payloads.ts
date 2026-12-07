// The taste refresh's counting, pure: catalog, usage, colours, pairs and palettes from loaded rows.
// Split in steps so the server can let the host clock move between them; each site is grouped once per key
// instead of every key re-filtering every site (that per-key filtering was most of the refresh's time at 566 brands).
import {buildFontCatalog,isNonType} from "./fonts";
import {normalizeFont as normalizeFontRaw} from "../library-diff";
import {forecastStage,type SeriesPoint} from "../forecast";
import {SECTORS,obj} from "../library";
import {colorTicker as colorTickerRaw,oklch as oklchRaw} from "./color";
import type {TasteSite} from "./store.server";

const memo=<T,>(f:(s:string)=>T)=>{const m=new Map<string,T>();return (s:string):T=>{if(m.has(s))return m.get(s) as T;const v=f(s);m.set(s,v);return v;};};
const normalizeFont=memo(normalizeFontRaw),colorTicker=memo(colorTickerRaw),oklch=memo(oklchRaw);

export type TasteInput={sites:TasteSite[];history:{domain:string;quarter:string;sector:string|null;h1_family:string|null}[];historySignals:{domain:string;captured_at:string;source:string;signals:unknown}[];google:{family:string;category:string}[];crawlFonts:{domain:string;index_name:string;type:unknown}[];oldCatalog:{key:string;category:string}[];topDomains:string[]};
export type TasteCtx=ReturnType<typeof prepareTaste>;

export function prepareTaste(i:TasteInput){
 const nonType=new Set<string>(),face=(v:string|null)=>{if(v&&isNonType(v)){nonType.add(normalizeFont(v));return null;}return v;};
 const sites=i.sites.map(s=>({...s,h1:face(s.h1),body:face(s.body)}));
 const top=new Set(i.topDomains),topSites=sites.filter(s=>top.has(s.domain));
 return {...i,sites,nonType,topSites};
}

export function tasteCatalog(c:TasteCtx){
 const {sites,history,historySignals,google,crawlFonts,oldCatalog,nonType}=c;
 const allNames=[...sites.flatMap(s=>[s.h1,s.body]),...history.map(s=>s.h1_family),...historySignals.flatMap(s=>{const t=obj(obj(s.signals)['type']);return ['h1','body'].flatMap(r=>[obj(obj(t['rendered'])[r])['family'],obj(obj(t['declared'])[r])['family']]);})].filter((v):v is string=>typeof v==="string");
 const fontDomains=new Map<string,Set<string>>(),seenOn=(family:unknown,domain:string|null)=>{if(typeof family!=="string"||!domain)return;if(isNonType(family)){nonType.add(normalizeFont(family));return;}const key=normalizeFont(family);if(!key)return;const set=fontDomains.get(key)??new Set<string>();set.add(domain.replace(/^www\./,""));fontDomains.set(key,set);};
 for(const s of sites){seenOn(s.h1,s.domain);seenOn(s.body,s.domain);}for(const h of history)seenOn(h.h1_family,h.domain);
 for(const snap of historySignals){const t=obj(obj(snap.signals)['type']);for(const r of ['h1','body']){seenOn(obj(obj(t['rendered'])[r])['family'],snap.domain);seenOn(obj(obj(t['declared'])[r])['family'],snap.domain);}}
 for(const x of crawlFonts){const t=obj(x.type);for(const r of ['h1','body']){seenOn(obj(obj(t['rendered'])[r])['family'],x.domain);seenOn(obj(obj(t['declared'])[r])['family'],x.domain);}}
 const oldByKey=new Map<string,{key:string;category:string}>();for(const o of oldCatalog)if(!oldByKey.has(o.key))oldByKey.set(o.key,o);
 const catalog=buildFontCatalog(allNames,google,fontDomains);for(const x of catalog){const old=oldByKey.get(x.key);if(x.category==="unknown"&&old&&old.category!=="unknown")x.category=old.category as typeof x.category;}
 return catalog;
}

type Site=TasteCtx["sites"][number];
const group=<T,>(items:T[],keysOf:(t:T)=>Iterable<string>)=>{const m=new Map<string,T[]>();for(const t of items)for(const k of keysOf(t)){const l=m.get(k);if(l)l.push(t);else m.set(k,[t]);}return m;};
const countBy=<T,>(items:T[],keyOf:(t:T)=>string)=>{const m=new Map<string,number>();for(const t of items){const k=keyOf(t);m.set(k,(m.get(k)??0)+1);}return m;};

export function tasteUsageColors(c:TasteCtx){
 // Only stage and momentum are stored, and many keys share one series (e.g. never seen in history): fit each distinct series once.
 const fits=new Map<string,ReturnType<typeof forecastStage>>(),forecastSeries=(series:SeriesPoint[],scope:string)=>{const k=scope+"\u0000"+series.map(p=>`${p.quarter},${p.share},${p.denom},${p.coverage}`).join(";");let f=fits.get(k);if(!f){f=forecastStage(series,scope);fits.set(k,f);}return f;};
 const {sites,historySignals,crawlFonts,topSites}=c;
 const crawlTally=new Map<string,{n:number;used:Map<string,number>}>();for(const x of crawlFonts)for(const role of ['h1','body']){const f=obj(obj(obj(x.type)['rendered'])[role])['family'];if(typeof f!=='string')continue;const k=`${x.index_name}|${role}`,v=crawlTally.get(k)??{n:0,used:new Map<string,number>()};v.n++;const key=normalizeFont(String(f));v.used.set(key,(v.used.get(key)??0)+1);crawlTally.set(k,v);}
 const crawlShare=(index:string,key:string,role:string)=>{const v=crawlTally.get(`${index}|${role}`);return v?.n?(v.used.get(key)??0)/v.n:null;};
 const quarter=(date:string)=>`${date.slice(0,4)}Q${Math.floor((Number(date.slice(5,7))-1)/3)+1}`;
 const hs=new Map<string,typeof historySignals[number]>();for(const s of historySignals){const k=`${s.domain}|${quarter(s.captured_at)}`,p=hs.get(k);if(!p||p.source!=="live"||s.source==="live")hs.set(k,s);}
 const sectorOf=new Map(sites.map(s=>[s.domain,s.sector]));
 const samples=[...hs.values()].map(snap=>{const t=obj(obj(snap.signals)['type']),fam=(role:string)=>{const f=obj(obj(t['rendered'])[role])['family'];return typeof f==="string"&&!isNonType(f)?normalizeFont(f):undefined;};const col=obj(obj(snap.signals)['color']),palette=Array.isArray(col['palette'])?col['palette'].map(p=>obj(p)['hex']):[],hexes=[col['accent'],...palette].filter((v):v is string=>typeof v==="string"&&/^#[\da-f]{6}$/i.test(v));
  return {domain:snap.domain,q:quarter(snap.captured_at),h1:fam('h1'),body:fam('body'),colorKeys:hexes.length?new Set(hexes.map(colorTicker)):null};});
 const roleKey=(s:Site,role:'h1'|'body')=>normalizeFont(s[role]??"");
 // Whole-panel counts do not depend on the scope: once per role.
 const allBy={h1:countBy(sites.filter(s=>s.h1),s=>roleKey(s,'h1')),body:countBy(sites.filter(s=>s.body),s=>roleKey(s,'body'))},allN={h1:sites.filter(s=>s.h1).length,body:sites.filter(s=>s.body).length};
 const topBy={h1:countBy(topSites,s=>roleKey(s,'h1')),body:countBy(topSites,s=>roleKey(s,'body'))};
 const colorsOf=(s:Site)=>[s.accent,...s.palette].filter((x):x is string=>!!x);
 const usage:{key:string;scope:string;role:string;data:Record<string,unknown>}[]=[],colors:{key:string;scope:string;data:Record<string,unknown>}[]=[];
 for(const scope of ['all',...SECTORS]){const subset=sites.filter(s=>scope==="all"||s.sector===scope);
  const inScope=samples.filter(snap=>scope==="all"||sectorOf.get(snap.domain)===scope),tally=(keysOf:(snap:typeof samples[number])=>Iterable<string>|null)=>{const m=new Map<string,{n:number;used:Map<string,number>}>();for(const snap of inScope){const ks=keysOf(snap);if(!ks)continue;const v=m.get(snap.q)??{n:0,used:new Map<string,number>()};v.n++;for(const k of ks)v.used.set(k,(v.used.get(k)??0)+1);m.set(snap.q,v);}return m;};
  const roleTally={h1:tally(snap=>snap.h1===undefined?null:[snap.h1]),body:tally(snap=>snap.body===undefined?null:[snap.body])},colorTally=tally(snap=>snap.colorKeys);
  const seriesOf=(t:Map<string,{n:number;used:Map<string,number>}>,key:string):SeriesPoint[]=>{const quarters=new Map<string,{n:number;used:number}>();for(const [q,v] of t)quarters.set(q,{n:v.n,used:v.used.get(key)??0});return [...quarters].map(([q,v])=>({quarter:q,share:v.used/v.n,denom:v.n,coverage:v.n/Math.max(1,subset.length)})).sort((a,b)=>a.quarter.localeCompare(b.quarter));};
  for(const role of ['h1','body'] as const){const measured=subset.filter(s=>s[role]),byKey=group(measured,s=>[roleKey(s,role)]);for(const [key,uses] of byKey){const allUses=allBy[role].get(key)??0;
   const series=seriesOf(roleTally[role],key),fit=forecastSeries(series,scope);
   const trendsetterSites=topBy[role].get(key)??0,vanguard=crawlShare('vanguard',key,role),mainstream=crawlShare('mainstream',key,role);
   usage.push({key,scope,role,data:{sites:uses.length,denom:measured.length,share:uses.length/Math.max(1,measured.length),share_all:allUses/Math.max(1,allN[role]),stage:fit.status==="ok"?fit.stage:null,momentum:fit.status==="ok"?fit.momentum:null,series,trendsetter_sites:trendsetterSites,trendsetter_n:topSites.length,trendsetter_share:topSites.length?trendsetterSites/topSites.length:null,vanguard_spread:vanguard!==null&&mainstream!==null?(vanguard-mainstream)*100:null,used_by:uses.slice(0,5).map(s=>s.domain)}});}}
  const measured=subset.filter(s=>s.accent||s.palette.length);
  // Per ticker: the sites using it (each once, in panel order) and its hexes in first-seen order.
  const byKey=new Map<string,{uses:Site[];hexes:Set<string>}>();for(const s of measured){for(const h of colorsOf(s)){const k=colorTicker(h);let v=byKey.get(k);if(!v){v={uses:[],hexes:new Set()};byKey.set(k,v);}if(v.uses[v.uses.length-1]!==s)v.uses.push(s);v.hexes.add(h);}}
  for(const [key,{uses,hexes:hexSet}] of byKey){const series=seriesOf(colorTally,key),fit=forecastSeries(series,scope),hexes=[...hexSet];
   const distance=(a:string,b:string)=>{const x=oklch(a),y=oklch(b);return Math.hypot(x.L-y.L,x.C-y.C,Math.min(Math.abs(x.h-y.h),360-Math.abs(x.h-y.h))/360);};const total=new Map(hexes.map(h=>[h,hexes.reduce((n,x)=>n+distance(h,x),0)])),medoid=hexes.sort((a,b)=>(total.get(a)??0)-(total.get(b)??0))[0]??null;
   colors.push({key,scope,data:{share:uses.length/Math.max(1,measured.length),sites:uses.length,denom:measured.length,series,stage:fit.status==="ok"?fit.stage:null,momentum:fit.status==="ok"?fit.momentum:null,example_hex:medoid,example_domains:uses.slice(0,5).map(s=>s.domain)}});}
 }
 return {usage,colors};
}

export function tastePairsPalettes(c:TasteCtx,measuredPalette:(s:Site)=>Record<string,unknown>|null){
 const {sites}=c,denom=sites.filter(s=>s.h1&&s.body).length;
 const pairMap=new Map<string,Site[]>();for(const s of sites)if(s.h1&&s.body){const key=`${normalizeFont(s.h1)}|${normalizeFont(s.body)}`;const l=pairMap.get(key);if(l)l.push(s);else pairMap.set(key,[s]);}
 const pairs=[...pairMap].map(([key,list])=>({key,data:{h1_key:normalizeFont(list[0]?.h1??""),body_key:normalizeFont(list[0]?.body??""),count:list.length,denom,sectors:[...new Set(list.map(s=>s.sector))],domains:list.slice(0,5).map(s=>s.domain),sector_counts:Object.fromEntries(SECTORS.map(scope=>[scope,list.filter(s=>s.sector===scope).length]))}}));
 const palettes=sites.flatMap(s=>{const p=measuredPalette(s);return p?[{domain:s.domain,data:{...p,sector:s.sector,theme:s.theme,mode:s.mode,tags:s.tags,captured_at:s.captured_at}}]:[];});
 return {pairs,palettes};
}

/** All five payloads in one call (tests and scripts). */
export function tastePayloads(i:TasteInput,measuredPalette:(s:Site)=>Record<string,unknown>|null){const c=prepareTaste(i),catalog=tasteCatalog(c),{usage,colors}=tasteUsageColors(c),{pairs,palettes}=tastePairsPalettes(c,measuredPalette);return {catalog,usage,colors,pairs,palettes,nonType:c.nonType};}
