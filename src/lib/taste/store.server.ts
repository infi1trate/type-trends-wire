import { supabaseAnon } from "../mcp/supabase";
import { obj, fingerprint, str, hex } from "../library";
import { siteTraits } from "../forecast-signals";
import { normalizeFont } from "../library-diff";
import { colorTicker, contrast } from "./color";
import {cached} from "./cache.server";
import { readerRunId } from "../real-runs";
import { BRAND_NAME } from "../brand";
import { chunked, pooled } from "../pooled";
// size < 1000 for wide JSON scans: each page is one statement under the anonymous role's short statement timeout.
export async function pages<T>(f:(from:number,to:number)=>PromiseLike<{data:T[]|null;error:unknown}>,size=1000){const rows:T[]=[];for(let n=0;;n+=size){const r=await f(n,n+size-1);if(r.error)throw r.error;rows.push(...r.data??[]);if(!r.data||r.data.length<size)break;}return rows;}
export const WIDE_PAGE=250;
/** Wide JSON scans side by side: the id span is cut into `parts` slices read at once (each slice still pages at `size`), then the rows
 *  are put back in the scan's own order by `order`. Same rows as one sequential scan; at 566 brands the sequential snapshot scan took 37 s. */
export async function pagesById<T extends {id:number}>(bounds:()=>PromiseLike<{min:number|null;max:number|null}>,f:(lo:number,hi:number,from:number,to:number)=>PromiseLike<{data:T[]|null;error:unknown}>,order:(a:T,b:T)=>number,size=WIDE_PAGE,parts=6){
  const {min,max}=await bounds();if(min==null||max==null)return [] as T[];
  const step=Math.ceil((max-min+1)/parts),slices=Array.from({length:parts},(_,i)=>[min+i*step,Math.min(max+1,min+(i+1)*step)] as const).filter(([a,b])=>a<b);
  const got=await Promise.all(slices.map(([lo,hi])=>pages((from,to)=>f(lo,hi,from,to),size)));
  return got.flat().sort(order);
}
/** The lowest and highest id a filtered query matches (two one-row reads), for `pagesById`. */
export const idBounds=(q:()=>any)=>async()=>{const [a,b]=await Promise.all([q().order("id",{ascending:true}).limit(1),q().order("id",{ascending:false}).limit(1)]);if(a.error||b.error)throw a.error??b.error;return {min:a.data?.[0]?.id??null,max:b.data?.[0]?.id??null};};
export const homeSnapshotBounds=(db:ReturnType<typeof supabaseAnon>,live:boolean)=>idBounds(()=>{const q=db.from("library_snapshots").select("id").eq("page_type","home").eq("viewport","desktop");return live?q.eq("source","live"):q;});
export type TasteSite={domain:string;sector:string;captured_at:string;mode:"library"|"crawl"|"lite"|"rendered"|"image";h1:string|null;body:string|null;traits:string[];bg:string|null;fg:string|null;accent:string|null;palette:string[];theme:string|null;tags:Record<string,unknown>;note?:string};
export function siteFromSignals(domain:string,sector:string,captured_at:string,signals:unknown,tags:unknown={},mode:TasteSite["mode"]="library"):TasteSite{
  const fp=fingerprint(signals), s=obj(signals), t=obj(tags), valid=t['low_confidence']!==true&&!t['blocked_reason']&&Number(t['confidence']??1)>=.4?t:{};
  const h1=fp.h1_family??str(obj(obj(obj(s['type'])['declared'])['h1'])['family']),body=fp.body_family??str(obj(obj(obj(s['type'])['declared'])['body'])['family']);
  const traits=siteTraits({domain,sector,quarter:"",theme:fp.theme,h1_family:h1,webfont:fp.body_webfont,h1_tracking:fp.h1_tracking,hero_media:fp.hero,css_features:fp.css_features,frameworks:s['tech'],ai_tags:valid});
  if(h1)traits.push(`h1_font:${normalizeFont(h1)}`);if(body)traits.push(`body_font:${normalizeFont(body)}`);
  if(fp.theme==="light")traits.push("theme:light");if(fp.accent)traits.push(`accent:${colorTicker(fp.accent)}`);
  for(const word of new Set((fp.h1??"").toLowerCase().match(/[a-z]{3,}/g)??[]))if(!["the","and","for","with","your","you","our"].includes(word))traits.push(`h1_word:${word}`);
  const colors=obj(s['color']);return {domain,sector,captured_at,mode,h1,body,traits:[...new Set(traits)],bg:fp.page_bg,fg:hex(colors['page_fg']??colors['foreground']??colors['text_color']),accent:fp.accent,palette:fp.palette.map(p=>p.hex).filter((x):x is string=>x!==null),theme:fp.theme,tags:valid};
}
/** The newest capture of each kept domain: the first row per domain of rows given newest first, in that order. Pure. */
export function newestPerDomain<T extends {domain:string}>(rows:readonly T[],keep:(domain:string)=>boolean):T[]{
  const seen=new Set<string>(),out:T[]=[];
  for(const r of rows)if(keep(r.domain)&&!seen.has(r.domain)){seen.add(r.domain);out.push(r);}
  return out;
}
/** Snapshot ids per request when the whole `signals` comes back (about 5 KB a row), and tag rows per request. */
export const SIGNALS_CHUNK=100,TAGS_CHUNK=200;
/** 6 Dec 2026 · until now this read the whole `signals` of EVERY live home capture (7,643 rows, about 41 MB, a page more each week) and
 *  every tag row (12,368) to keep one capture per active brand (566). It now reads which capture is each brand's newest from three
 *  small columns, then the signals and tags of those captures only, by id. Same sites, same order. */
export async function loadTasteSites(){
  const db=supabaseAnon();const [sites,light,latest,extractions]=await Promise.all([
    pages(f=>db.from("library_sites").select("domain,sector").eq("active",true).order("domain").range(f,f+999)),
    pagesById(homeSnapshotBounds(db,true),(lo,hi,f,t)=>db.from("library_snapshots").select("id,domain,captured_at").eq("source","live").eq("page_type","home").eq("viewport","desktop").gte("id",lo).lt("id",hi).order("id").range(f,t),(a,b)=>b.captured_at.localeCompare(a.captured_at)||b.id-a.id,1000),
    db.from("crawl_latest").select("id").limit(1),
    pages(f=>db.from("library_ai_extraction_history").select("domain,kind,data,captured_at").eq("kind","pricing").order("captured_at",{ascending:false}).order("domain").range(f,f+999))]);
  if(latest.error)throw latest.error;
  const sectors=new Map(sites.map(s=>[s.domain,s.sector])),newest=newestPerDomain(light,d=>sectors.has(d)),ids=newest.map(r=>r.id);
  const [signalRows,tags]=await Promise.all([
    pooled(chunked(ids,SIGNALS_CHUNK),6,async part=>{const r=await db.from("library_snapshots").select("id,signals").in("id",part);if(r.error)throw r.error;return r.data??[];}),
    pooled(chunked(ids,TAGS_CHUNK),6,async part=>{const r=await db.from("library_tags").select("snapshot_id,tags").in("snapshot_id",part);if(r.error)throw r.error;return r.data??[];})]);
  const signalsOf=new Map(signalRows.flat().map(r=>[r.id,r.signals])),tagMap=new Map(tags.flat().map(t=>[t.snapshot_id,t.tags])),map=new Map<string,TasteSite>();
  for(const s of newest)if(signalsOf.has(s.id))map.set(s.domain,siteFromSignals(s.domain,sectors.get(s.domain)??"unknown",s.captured_at,signalsOf.get(s.id),tagMap.get(s.id)));
  const seen=new Set<string>();for(const e of extractions)if(e.domain&&!seen.has(e.domain)){seen.add(e.domain);const site=map.get(e.domain);if(site)for(const flag of ['has_free_tier','has_trial','has_usage_based','has_ai_addon','ai_credits_model'])if(obj(e.data)[flag]===true)site.traits.push(`pricing:${flag}`);}
  const id=latest.data?.[0]?.id;
  if(id){const crawl=await pages(f=>db.from("crawl_sites").select("domain,type,color,layout,tech,lexicon,crawled_at,index_name").eq("run_id",id).eq("ok",true).order("domain").order("index_name").range(f,f+999));for(const s of crawl)if(!map.has(s.domain))map.set(s.domain,siteFromSignals(s.domain,sectors.get(s.domain)??"unknown",s.crawled_at,{type:s.type,color:s.color,layout:s.layout,tech:s.tech,lexicon:s.lexicon},{},"crawl"));}
  return [...map.values()];
}
async function loadTasteData(){const db=supabaseAnon(),runId=await readerRunId(db);const [sites,catalog,usage,pairs,colors,history,forecasts,setters,card]=await Promise.all([
  loadTasteSites(),pages(f=>db.from("font_catalog").select("*").order("key").range(f,f+999)),pages(f=>db.from("font_usage").select("*").order("key").order("scope").order("role").range(f,f+999)),pages(f=>db.from("font_pairs").select("*").order("key").range(f,f+999)),pages(f=>db.from("color_tickers").select("*").order("key").order("scope").range(f,f+999)),cached("era-history",new Date().toISOString().slice(0,10),()=>pages(f=>db.from("library_history_share").select("quarter,dimension,value,share,coverage,denom").eq("sector","all").in("dimension",['theme','headline','font','tracking','hero_media','css','framework','imagery','aesthetic','components','hero_layout','ai_positioning','tone','color_mood']).order("quarter").order("dimension").order("value").range(f,f+999))),pages(f=>db.from("forecasts").select("dimension,value,scope,stage,current_share,momentum,components,next_wave_score").eq("run_id",runId).order("scope").order("dimension").order("value").range(f,f+999)),db.from("trendsetters").select("domain,rank").eq("run_id",runId).order("rank").limit(30),db.from("forecast_runs").select("model_card,data_cutoff_quarter").eq("id",runId).maybeSingle()]);
  if(setters.error||card.error)throw setters.error??card.error;const top=setters.data?.map(s=>s.domain)??[];return {sites,catalog,usage,pairs,colors,history,forecasts,setters:top,receipts:{sources:[`${BRAND_NAME} library + weekly crawl`,"Google Fonts catalog","quarterly live + Internet Archive","latest forecast run"],sample_sizes:{sites:sites.length,library:sites.filter(s=>s.mode==="library").length,trendsetters:top.length},data_through:sites.map(s=>s.captured_at).sort().at(-1)??null,model_card:card.data?.model_card??null,method:"trend://methodology#TASTE_TOOLS"}};
}
export async function tasteData(){const data=await cached('taste-data',new Date().toISOString().slice(0,10),loadTasteData);return {...data,top:new Set(data.setters)};}
export function measuredPalette(s:TasteSite){if(!s.bg||!s.accent)return null;const candidates=s.palette.filter(c=>c!==s.bg&&c!==s.accent).sort((a,b)=>contrast(s.bg??"#000000",b)-contrast(s.bg??"#000000",a));const fg=s.fg??candidates[0];if(!fg)return null;return {bg:s.bg,fg,accent:s.accent,support:s.palette.filter(c=>![s.bg,fg,s.accent].includes(c)).slice(0,2),fg_measured:Boolean(s.fg),contrast_bg_fg:contrast(s.bg,fg),tickers:[...new Set([s.accent,...s.palette].map(colorTicker))]};}