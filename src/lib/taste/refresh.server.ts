import { panelHistoryRows as historyRows } from "../history.server";
import {supabaseAnon} from "../mcp/supabase";
import {loadTasteSites,pages,pagesById,homeSnapshotBounds,measuredPalette} from "./store.server";
import {isNonType} from "./fonts";
import {prepareTaste,tasteCatalog,tasteUsageColors,tastePairsPalettes,type TasteInput} from "./payloads";
import {invalidateTasteCache} from "./cache.server";
import type {Json} from "@/integrations/supabase/types";
function jsonValue(value:unknown):Json {if(value===null||typeof value==='string'||typeof value==='boolean')return value;if(typeof value==='number')return Number.isFinite(value)?value:null;if(Array.isArray(value))return value.map(jsonValue);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).map(([k,v])=>[k,jsonValue(v)]));return null;}
/** Loads every row the counting needs. Fills ms.sites, ms.scan, ms.google_crawl. */
export async function loadTasteInput(ms:Record<string,number>,mark:(k:string)=>void=(()=>{let tp=Date.now();return (k:string)=>{ms[k]=Date.now()-tp;tp=Date.now();};})()):Promise<TasteInput>{
 const read=supabaseAnon();
 // Sites first: running this read alongside the full snapshot scan hits the read statement timeout under load.
 const sites=await loadTasteSites();
 mark("sites");
 const [history,historySignals,latest,oldCatalog,setters]=await Promise.all([historyRows<{domain:string;quarter:string;sector:string|null;h1_family:string|null}>(read,"domain,quarter,sector,h1_family").then(rows=>rows.sort((a,b)=>a.quarter.localeCompare(b.quarter)||a.domain.localeCompare(b.domain))),pagesById(homeSnapshotBounds(read,false),(lo,hi,f,t)=>read.from("library_snapshots").select("id,domain,captured_at,source,type:signals->type,color:signals->color").eq("page_type","home").eq("viewport","desktop").gte("id",lo).lt("id",hi).order("id").range(f,t),(a,b)=>a.captured_at.localeCompare(b.captured_at)||a.id-b.id).then(rows=>rows.map(({type,color,id:_id,...r})=>({...r,signals:{type,color}}))),read.from("gfont_snapshots").select("captured_on").order("captured_on",{ascending:false}).limit(1),pages(f=>read.from("font_catalog").select("key,category").order("key").range(f,f+999)),read.from("trendsetters_latest").select("domain").order("rank").limit(30)]);
 mark("scan");
 if(latest.error||setters.error)throw latest.error??setters.error;
 const day=latest.data?.[0]?.captured_on;
 const google=day?await pages(f=>read.from("gfont_snapshots").select("family,category").eq("captured_on",day).order("family").range(f,f+999)):[];
 const crawlLatest=await read.from('crawl_latest').select('id').limit(1);if(crawlLatest.error)throw crawlLatest.error;
 const crawlFonts=crawlLatest.data?.[0]?.id?await pages(f=>read.from('crawl_sites').select('domain,index_name,type').eq('run_id',crawlLatest.data?.[0]?.id??'').eq('ok',true).order('domain').order('index_name').range(f,f+999)):[];
 mark("google_crawl");
 return {sites,history,historySignals,google,crawlFonts,oldCatalog,topDomains:(setters.data?.map(s=>s.domain)??[]).filter((d):d is string=>d!==null)};
}

// The host's clock stands still while code runs and moves only at I/O; a zero timer lets it catch up so each
// counting step's time lands in its own detail.ms entry instead of the next I/O's (costs one event-loop turn).
const tick=()=>new Promise<void>(r=>setTimeout(r,0));

/** The phases' times go in `ms`; `dry` computes everything and writes nothing (timing only). */
export async function refreshTaste(o:{dry?:boolean;/** filled phase by phase, so a caller still has the times when the refresh throws */ms?:Record<string,number>}={}){
 const ms:Record<string,number>=o.ms??{};let tp=Date.now();const mark=(k:string)=>{ms[k]=Date.now()-tp;tp=Date.now();};
 const {supabaseAdmin:db}=await import("@/integrations/supabase/client.server");
 const input=await loadTasteInput(ms,mark);
 // Emoji/icon/symbol fonts are never faces: treat them as unmeasured so they leave usage, pairs and denominators.
 const ctx=prepareTaste(input);
 const catalog=tasteCatalog(ctx);await tick();mark("catalog");
 const {usage,colors}=tasteUsageColors(ctx);await tick();mark("usage_colors");
 const {pairs,palettes}=tastePairsPalettes(ctx,measuredPalette);await tick();mark("pairs_palettes");
 const nonType=ctx.nonType,oldCatalog=input.oldCatalog;
 if(o.dry)return {dry:true,ms,catalog:catalog.length,usage:usage.length,pairs:pairs.length,colors:colors.length,palettes:palettes.length};
 const payload={p_catalog:jsonValue(catalog),p_usage:jsonValue(usage),p_pairs:jsonValue(pairs),p_colors:jsonValue(colors),p_palettes:jsonValue(palettes)};await tick();mark("encode");
 const result=await db.rpc("replace_taste_data",payload);if(result.error)throw result.error;
 mark("write");
 // The summary RPC upserts the catalog; remove emoji/icon/symbol rows left from earlier refreshes so they are never faces.
 const stale=oldCatalog.filter(o=>isNonType(o.key)||nonType.has(o.key)).map(o=>o.key);if(stale.length){const removed=await db.from("font_catalog").delete().in("key",stale);if(removed.error)throw removed.error;}
 mark("cleanup");
 // New summaries: cached recommendations, critiques and the shared daily taste data must not outlive them.
 const cacheCleared=await invalidateTasteCache();
 mark("cache");
 return {ms,cache_cleared:cacheCleared,stale_non_type_removed:stale.length,proprietary:catalog.filter(c=>c.license_hint==="proprietary").map(c=>`${c.family} (${c.license_reason})`),system:catalog.filter(c=>c.license_hint==="system").length,non_type_dropped:[...nonType].filter(Boolean).sort(),catalog:catalog.length,usage:usage.length,pairs:pairs.length,colors:colors.length,palettes:palettes.length,unknown:catalog.filter(c=>c.category==="unknown").length};
}