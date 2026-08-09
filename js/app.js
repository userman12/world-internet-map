/* The race to half online — map app.
   Data files (loaded before this script):
     data/adoption.js -> window.ADOPTION  (per-country annual series + threshold metrics)
     data/metrics.js  -> window.METRICS   (mobile & fixed-broadband subs per 100, annual)
     data/extras.js   -> window.EXTRAS    (1GB price, median Mbps, gender parity)
     data/geo.js      -> window.GEO       (topojson id -> iso, dot coords, id -> name)
     data/events.js   -> window.EVENTS    (curated internet-history milestones)         */

const DATA={}; ADOPTION.countries.forEach(c=>DATA[c.iso]=c);
const WORLD=ADOPTION.world||null;
if(window.META&&window.META.generated){
  const[gy,gm]=window.META.generated.split("-");
  const MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  d3.select("#freshdate").text(MONTHS[+gm-1]+" "+gy);
}
const MET=Object.assign({mobile:{},bband:{}},window.METRICS||{},window.EXTRAS||{});
const N2I=GEO.num2iso, DOTS=GEO.dots, NUM2NAME=GEO.num2name;
const FAST=["KOR","CYM","CAN","SVK","KAZ","NOR","AUS","CHE","NZL","SWE"];
const SLOW=["STP","EGY","PER","NIC","TJK","BOL","BLZ","THA","JAM","MEX"];
const LEAP=["DJI","KHM","BWA","IRQ","MMR","BTN","GAB","SEN","LAO"];
const SETS={fast:new Set(FAST),slow:new Set(SLOW),leap:new Set(LEAP)};
const NEVER="#20252d",CENSOR="#5b4a2e",NODATA="#20252d";
const scale=d3.scaleLinear().domain([2,8,17]).range(["#17b8a6","#e9e0c9","#e8582c"]).clamp(true);
// % online ramp (dark-mode sequential, validated): low -> high
const PCT_STOPS=["#155449","#146b58","#158468","#16a084","#17b8a6","#6fdec4","#c8f7e6"];
function rampFor(max){return d3.scaleLinear()
  .domain(PCT_STOPS.map((_,i)=>i*max/(PCT_STOPS.length-1))).range(PCT_STOPS).clamp(true);}
// log-spaced ramp for long-tailed metrics (price, Mbps)
function rampLog(lo,hi,stops){const n=stops.length,
  d=Array.from({length:n},(_,i)=>lo*Math.pow(hi/lo,i/(n-1)));
  return d3.scaleLinear().domain(d).range(stops).clamp(true);}
const PCT_REV=[...PCT_STOPS].reverse();
const SHUT_STOPS=["#47200f","#6b2d10","#903c12","#b54d18","#d96322","#f28749","#ffb98c"];
const SCALES={net:rampFor(100),mobile:rampFor(150),bband:rampFor(50),
  // price: bright = cheap (good), fading to dark as 1GB gets expensive
  price:rampLog(0.1,30,PCT_REV),
  mbps:rampLog(10,800,PCT_STOPS),
  // gender parity: diverging around 1.0 = parity (same poles as the speed scale)
  gender:d3.scaleLinear().domain([0.5,1,1.1]).range(["#e8582c","#e9e0c9","#17b8a6"]).clamp(true),
  // shutdowns: warm alarm ramp, brighter = more incidents (log 1..900, India ~857)
  shut:rampLog(1,900,SHUT_STOPS),
  fotn:rampFor(100),
  ixp:rampLog(1,220,PCT_STOPS),
  ipv6:rampFor(100),
  // derived: adoption momentum (points/yr gained), leapfrog ratio (mobile per broadband)
  mom:rampFor(12),
  lfr:rampLog(1,80,PCT_STOPS)};
// magnitude layers: label + legend end labels + tooltip row + value format
const fmt1=v=>Math.round(v*10)/10;
const LAYERS={
  net:{lt:"Share of people online",lo:"0%",hi:"100%",row:"Online",fmt:v=>v+"%"},
  mobile:{lt:"Mobile subs / 100 people",lo:"0",hi:"150+",row:"Mobile subs",fmt:v=>v+" /100"},
  bband:{lt:"Fixed broadband / 100 people",lo:"0",hi:"50+",row:"Fixed broadband",fmt:v=>v+" /100"},
  price:{lt:"Price of 1GB mobile data (USD)",lo:"$0.10 · cheap",hi:"$30+",row:"1GB costs",fmt:v=>"$"+v,
    grad:PCT_REV},
  mbps:{lt:"Median mobile download speed",lo:"10 Mbps · slow",hi:"800 Mbps · fast",row:"Download",fmt:v=>fmt1(v)+" Mbps"},
  gender:{lt:"Women online per man online",lo:"0.5 · men ahead",hi:"women ahead",row:"F/M parity",fmt:v=>v,
    grad:["#e8582c","#e9e0c9 83%","#17b8a6"]}, // cream sits at parity (1.0) in the 0.5–1.1 domain
  shut:{lt:"Internet shutdowns since 2016",lo:"1",hi:"850+",row:"Shutdowns since 2016",
    fmt:v=>Math.round(v),zero:"0",none:"No recorded shutdowns",grad:SHUT_STOPS},
  fotn:{lt:"Freedom on the Net score",lo:"0 · not free",hi:"100 · free",row:"Net freedom",
    fmt:v=>Math.round(v)+" /100",none:"Not assessed"},
  ixp:{lt:"Internet exchange points",lo:"1",hi:"200+",row:"Internet exchanges",
    fmt:v=>Math.round(v),none:"No listed exchange"},
  ipv6:{lt:"Native IPv6 adoption",lo:"0%",hi:"100%",row:"IPv6 traffic",fmt:v=>fmt1(v)+"%"},
  mom:{lt:"Adoption momentum this year",lo:"0 · stalled",hi:"12+ pts · surging",row:"Gained this year",
    fmt:v=>"+"+fmt1(v)+" pts",zero:"+0 pts",none:"No prior year",grad:PCT_STOPS},
  lfr:{lt:"Mobile-to-broadband ratio",lo:"1× · wired too",hi:"80×+ · phone-only",row:"Mobile vs wired",
    fmt:v=>fmt1(v)+"×",none:"No mobile data",grad:PCT_STOPS}
};
// country-panel line colours (validated categorical trio on the panel surface)
const LC={net:"#109184",mobile:"#b8842c",bband:"#6f83e6"};

const START=1990,END=2024;
let mode="g50",view="globe",layer="speed",year=null,highlight=null,playing=false,timer=null;
let feats50=[],feats110=[],loaded=false,centroid={};

const svg=d3.select("#map"),tip=d3.select("#tip"),app=d3.select("#app");
const scatterSvg=d3.select("#scatter");
const raceSvg=d3.select("#race");
let W=innerWidth,H=innerHeight;
const projFlat=d3.geoNaturalEarth1();
const projGlobe=d3.geoOrthographic().rotate([-12,-18]).clipAngle(90);
let proj=projFlat,path=d3.geoPath(proj);
const graticule=d3.geoGraticule10();
const defs=svg.append("defs");
const rg=defs.append("radialGradient").attr("id","ocean").attr("cx","42%").attr("cy","38%").attr("r","72%");
rg.append("stop").attr("offset","0%").attr("stop-color","#12313a");
rg.append("stop").attr("offset","62%").attr("stop-color","#0c1a22");
rg.append("stop").attr("offset","100%").attr("stop-color","#070d12");
// everything geographic lives under viewport so zoom/pan is one transform, independent of proj math
const viewport=svg.append("g").attr("class","viewport");
const sphere=viewport.append("path").attr("class","sphere").datum({type:"Sphere"});
const gGrat=viewport.append("path").attr("class","graticule");
const gGeo=viewport.append("g"),gCab=viewport.append("g").attr("id","cablelayer"),
  gDot=viewport.append("g"),gLbl=viewport.append("g"),gFx=viewport.append("g"),
  gCity=viewport.append("g").attr("id","storycities");
let cablesOn=false;const cableTimers=new Map();
// Compare mode: a small selected set of countries whose metric curves are
// overlaid. Distinct from the Explore "highlight" sets. Max 4.
let appMode="explore",cmpSet=[],cmpMetric="net",cmpX=null,cmpY=null;
const CMP_COLORS=["#17b8a6","#e6b34a","#7aa2ff","#f2789f"];
const CABLE_END=Math.max(...(window.CABLES||[{rfs:0}]).map(c=>c.rfs));

function feats(){return view==="flat"?feats50:feats110;}
function gapOf(d){return mode==="g50"?d.gap50:d.gap40;}
function ycOf(d){return mode==="g50"?d.y50:d.y40;}

/* ── values & colour ───────────────────────────────────────────── */
function valueAt(iso,yr){const d=DATA[iso];if(!d||yr<d.sy)return null;
  return d.v[Math.min(yr,END)-d.sy];}
function metValueAt(kind,iso,yr){
  if(kind==="net"||kind==="speed")return valueAt(iso,yr);
  // derived metrics — computed on the fly from the series already loaded, no data file
  if(kind==="mom"){ // adoption momentum: % points of "online" gained in that year
    const a=valueAt(iso,yr),b=valueAt(iso,yr-1);
    return (a==null||b==null)?null:Math.max(0,a-b);}
  if(kind==="lfr"){ // leapfrog ratio: mobile subs per fixed-broadband sub (phone-vs-wire)
    const m=metValueAt("mobile",iso,yr),b=metValueAt("bband",iso,yr);
    return m==null?null:m/Math.max(b??0,0.8);}
  const s=MET[kind]&&MET[kind][iso];if(!s||yr<s.sy)return null;
  return s.v[Math.min(yr,END)-s.sy];}

/* ── header "people online right now": a labelled estimate, not a live feed —
   sums (% online × population) per country for the last two real data years,
   then extrapolates that growth rate forward to the current wall-clock date */
(function initLiveCounter(){
  const usersAt=yr=>{let s=0;
    for(const iso in DATA){
      const pct=valueAt(iso,yr),pop=metValueAt("pop",iso,yr);
      if(pct!=null&&pop!=null)s+=pct/100*pop;
    }
    return s;};
  const uEnd=usersAt(END),growthPerYear=uEnd-usersAt(END-1);
  const MS_PER_YEAR=365.25*24*3600*1000,refMs=Date.UTC(END+1,0,1);
  function tick(){
    const yrs=Math.max(0,(Date.now()-refMs)/MS_PER_YEAR);
    const n=Math.round(uEnd+growthPerYear*yrs);
    d3.select("#livenum").text(n.toLocaleString("en-US"));
  }
  tick();setInterval(tick,1000);
})();
function baseColor(iso){const d=DATA[iso];if(!d)return NODATA;const g=gapOf(d);
  if(g==null)return d.y10!=null?CENSOR:NEVER;return scale(g);}
function colorOf(iso){
  if(layer==="speed")return baseColor(iso);
  const yr=year!=null?year:END,v=metValueAt(layer,iso,yr);
  return v==null?NODATA:SCALES[layer](v);}
// map dimming/highlight is "active" either from an Explore highlight set or
// from a Compare selection — both light up a subset and dim the rest.
function hiActive(){return highlight!=null||(appMode==="compare"&&cmpSet.length>0);}
function inHi(iso){
  if(appMode==="compare"&&cmpSet.length)return cmpSet.includes(iso);
  if(!highlight)return true;
  if(highlight==="never"){const d=DATA[iso];return d&&!d.reached50&&d.y10!=null;}
  return SETS[highlight].has(iso);}

/* ── geometry ──────────────────────────────────────────────────── */
function bindGeo(){
  gGeo.selectAll("path.land").data(feats(),d=>d.id).join(
    en=>en.append("path").attr("class","land")
        .on("mousemove",(e,d)=>{enterFeat(d);move(e);}).on("mouseleave",leave)
        .on("click",(e,d)=>{if(!d.__iso||!DATA[d.__iso])return;
          if(appMode==="compare")toggleCmp(d.__iso);else openPanel(d.__iso);}),
    up=>up,ex=>ex.remove());
}
function fit(){
  W=innerWidth;H=innerHeight;
  if(view==="scatter"){fitScatter();return;}
  if(view==="race"){fitRace();return;}
  if(storyOn){fitStoryGlobe();return;}
  if(view==="flat"){proj=projFlat;proj.fitExtent([[12,92],[W-12,H-84]],{type:"Sphere"});
    sphere.attr("fill","#0e1116");svg.classed("globe",false);}
  else{proj=projGlobe;const R=Math.min(W-40,H-150);
    projGlobe.fitExtent([[(W-R)/2,(H-R)/2-6],[(W+R)/2,(H+R)/2-6]],{type:"Sphere"});
    sphere.attr("fill","url(#ocean)");svg.classed("globe",true);}
  path=d3.geoPath(proj);syncZoomExtent();redraw();paint(false);
}
function onFront(lonlat){if(view==="flat")return true;const c=projGlobe.rotate();
  return d3.geoDistance(lonlat,[-c[0],-c[1]])<1.57;}
function redraw(){
  sphere.attr("d",path);
  gGrat.attr("d",view==="globe"?path(graticule):null);
  gGeo.selectAll("path.land").attr("d",path);
  if(cablesOn)gCab.selectAll("path.cable").attr("d",d=>path({type:"MultiLineString",coordinates:d.segs}));
  gDot.selectAll("circle").attr("cx",d=>proj(DOTS[d])[0]).attr("cy",d=>proj(DOTS[d])[1])
    .attr("display",d=>onFront(DOTS[d])?null:"none");
  gLbl.selectAll("text").each(function(d){
    const ll=labelPt(d);const p=proj(ll);const on=onFront(ll)&&p;
    d3.select(this).attr("x",on?p[0]:-9999).attr("y",on?p[1]-9:-9999).attr("display",on?null:"none");
  });
  gFx.selectAll("circle").each(function(){
    const ll=d3.select(this).datum();const p=proj(ll);const on=onFront(ll)&&p;
    d3.select(this).attr("cx",on?p[0]:-9999).attr("cy",on?p[1]:-9999);
  });
  if(storyOn)positionStoryCities();
}
function styleGeo(sel,tf){
  if(!hiActive()){sel.attr("stroke","#0e1116").attr("stroke-width",.4).attr("opacity",1);return;}
  sel.attr("opacity",d=>tf(d)?1:.05)
     .attr("stroke",d=>tf(d)?"#ffffff":"#0e1116").attr("stroke-width",d=>tf(d)?1.2:.3);
  sel.filter(tf).raise();
}
function paint(anim){
  if(view==="scatter"){renderScatter(anim);return;}
  if(view==="race"){renderRace(anim);return;}
  const L=gGeo.selectAll("path.land");
  (anim?L.transition().duration(420):L).attr("fill",d=>colorOf(d.__iso));
  styleGeo(L,d=>inHi(d.__iso));
  const D=gDot.selectAll("circle");
  (anim?D.transition().duration(420):D).attr("fill",d=>colorOf(d))
    .attr("r",d=>(hiActive()&&inHi(d))?6:4.2);
  D.attr("opacity",d=>{if(!DATA[d])return .001;return hiActive()?(inHi(d)?1:.05):1;})
   .attr("stroke",d=>(hiActive()&&inHi(d))?"#fff":"#0e1116").attr("stroke-width",d=>(hiActive()&&inHi(d))?1.4:.6);
  D.filter(d=>hiActive()&&inHi(d)).raise();
}

/* ── labels, rank panel, legends ───────────────────────────────── */
function labelPt(iso){return DOTS[iso]||centroid[iso]||[0,0];}
function buildLabels(){
  const list=(appMode==="compare")?cmpSet.slice()
    :((highlight&&highlight!=="never")?[...SETS[highlight]]:[]);
  gLbl.selectAll("text").data(list,d=>d).join(
    en=>{const t=en.append("text").attr("class","lbl");t.append("tspan");t.append("tspan").attr("class","v");return t;},
    up=>up, ex=>ex.remove())
    .each(function(iso){const d=DATA[iso];const g=gapOf(d);
      const ts=d3.select(this).selectAll("tspan");
      ts.filter((_,i)=>i===0).text(d.name+" ");
      ts.filter((_,i)=>i===1).text(g!=null?g+"y":"");});
}
function updateLegend(){
  d3.select("#reglegend").style("display",(view==="scatter"||view==="race")?"block":"none");
  if(view==="scatter"||view==="race"){d3.select("#legend").style("display","none");
    d3.select("#legend2").style("display","none");d3.select("#rank").classed("show",false);return;}
  const rankOn=!!highlight,tl=app.classed("tl");
  const mag=layer==="speed"?null:layer;
  d3.select("#legend").style("display",(!rankOn&&!mag)?null:"none");
  d3.select("#legend2").style("display",(!rankOn&&mag)?"block":"none");
  if(mag){const L=LAYERS[mag];
    d3.select("#l2t").text(L.lt);
    d3.select("#l2a").text(L.lo);d3.select("#l2b").text(L.hi);
    d3.select("#legend2 .bar")
      .style("background",L.grad?`linear-gradient(90deg,${L.grad.join(",")})`:null);
    d3.select("#l2n").text(L.none||(tl?"No data yet that year":"No data"));}
}
function buildRank(){
  const rank=d3.select("#rank");
  if(!highlight){rank.classed("show",false);updateLegend();return;}
  rank.classed("show",true);updateLegend();
  let items,title;
  if(highlight==="fast"){title="Fastest to 50%";items=FAST.map(i=>DATA[i]).sort((a,b)=>a.gap50-b.gap50);}
  else if(highlight==="slow"){title="Slowest to 50%";items=SLOW.map(i=>DATA[i]).sort((a,b)=>b.gap50-a.gap50);}
  else if(highlight==="leap"){title="Mobile-era leapfrog";items=LEAP.map(i=>DATA[i]).sort((a,b)=>a.gap50-b.gap50);}
  else{items=Object.values(DATA).filter(d=>!d.reached50&&d.y10!=null).sort((a,b)=>(b.latest||0)-(a.latest||0));
       title=items.length+" crossed 10%, never 50%";}
  d3.select("#rankt").text(title);
  const isNever=highlight==="never";
  const rows=d3.select("#rankl").selectAll("div.ri").data(items,d=>d.iso).join(
    en=>{const r=en.append("div").attr("class","ri");
      r.append("span").attr("class","rk");r.append("span").attr("class","c");
      r.append("span").attr("class","nm");r.append("span").attr("class","vv");return r;});
  rows.select(".rk").text((d,i)=>isNever?"":(i+1));
  rows.select(".c").style("background",d=>isNever?CENSOR:scale(d.gap50));
  rows.select(".nm").text(d=>d.name);
  rows.select(".vv").text(d=>isNever?(d.latest!=null?Math.round(d.latest)+"%":""):(d.gap50+"y"));
}

/* ── tooltip ───────────────────────────────────────────────────── */
function tipHtml(iso){const d=DATA[iso];if(!d)return null;
  const g=gapOf(d),tgt=mode==="g50"?50:40,yc=ycOf(d);
  let r="";
  if(year!=null){const v=valueAt(iso,year);
    r+=`<div class="g"><span>Online in ${year}</span><b>${v!=null?v+"%":"no data"}</b></div>`;}
  r+=`<div class="g"><span>Passed 10%</span><b>${d.y10??"—"}</b></div>`;
  r+=`<div class="g"><span>Passed ${tgt}%</span><b>${yc??"never"}</b></div>`;
  r+=`<div class="g"><span>Online${d.ly?" ("+d.ly+")":""}</span><b>${d.latest!=null?d.latest+"%":"—"}</b></div>`;
  if(layer!=="speed"&&layer!=="net"){
    const yr=year!=null?year:END,v=metValueAt(layer,iso,yr);
    r+=`<div class="g"><span>${LAYERS[layer].row}${year!=null?" in "+year:""}</span><b>${v!=null?LAYERS[layer].fmt(v):(LAYERS[layer].zero??"—")}</b></div>`;
    if(layer==="ixp"){const dc=metValueAt("dc",iso,yr);
      r+=`<div class="g"><span>Data center facilities</span><b>${dc!=null?Math.round(dc):"0"}</b></div>`;}}
  let big;
  if(g!=null)big=`<div class="big">Went 10%→${tgt}% in <b>${g}</b> year${g==1?"":"s"}${d.lowconf?" *":""}</div>`;
  else if(d.y10!=null)big=`<div class="big" style="color:var(--slow)">Crossed 10% in ${d.y10} — still under ${tgt}%</div>`;
  else big=`<div class="big" style="color:var(--muted)">Never reached 10%</div>`;
  return `<h3>${d.name}</h3>${r}${big}`;}
function move(ev){tip.style("left",(ev.clientX+16)+"px").style("top",(ev.clientY+14)+"px");}
function enter(iso){const h=tipHtml(iso);if(!h)return;tip.html(h).style("opacity",1);}
function noData(nm){return `<h3>${nm}</h3><div class="big" style="color:var(--muted)">No data for this indicator</div>`;}
function enterFeat(f){
  if(f.__iso&&DATA[f.__iso]){tip.html(tipHtml(f.__iso)).style("opacity",1);return;}
  const nm=(f.properties&&f.properties.name)||NUM2NAME[String(f.id)]||null;
  if(nm)tip.html(noData(nm)).style("opacity",1);else leave();}
function leave(){tip.style("opacity",0);}

/* ── submarine cables overlay ─────────────────────────────────── */
function cableTipHtml(c){
  let r=`<div class="g"><span>Ready for service</span><b>${c.rfs}</b></div>`;
  if(c.owners)r+=`<div class="g"><span>Owners</span><b style="font-weight:500;text-align:right;font-size:11px">${c.owners}</b></div>`;
  return `<h3>${c.name}</h3>${r}`;
}
function bindCables(){
  gCab.selectAll("path.cable").data(window.CABLES||[],d=>d.id).join("path")
    .attr("class","cable laid")
    .on("mousemove",(e,d)=>{tip.html(cableTipHtml(d)).style("opacity",1);move(e);})
    .on("mouseleave",leave);
}
function updateCables(){
  if(!cablesOn)return;
  gCab.selectAll("path.cable").each(function(d){
    const yr=year!=null?year:CABLE_END;
    const p=d3.select(this);
    if(d.rfs>yr){
      clearTimeout(cableTimers.get(d.id));cableTimers.delete(d.id);
      p.attr("class","cable unlaid");
    }else if(year!=null&&d.rfs===yr){
      p.attr("class","cable fresh");
      clearTimeout(cableTimers.get(d.id));
      cableTimers.set(d.id,setTimeout(()=>{if(year===yr)p.attr("class","cable laid");},1900));
    }else{
      clearTimeout(cableTimers.get(d.id));cableTimers.delete(d.id);
      p.attr("class","cable laid");
    }
  });
}
d3.select("#cablesbtn").on("click",function(){
  cablesOn=!cablesOn;
  d3.select(this).classed("on",cablesOn);
  gCab.style("display",cablesOn?null:"none");
  if(cablesOn){redraw();updateCables();}
  syncURL();
});

/* ── timelapse: year state, events, timeline ───────────────────── */
const EVYEARS=[...new Set(EVENTS.map(e=>e.y))].sort((a,b)=>a-b);
const slider=document.getElementById("yslider");
let shownEvYear=null;

function buildTicks(){
  d3.select("#ticks").selectAll("div.tick").data(EVYEARS).join("div")
    .attr("class","tick").classed("ctry",y=>EVENTS.filter(e=>e.y===y).every(e=>e.iso))
    .style("left",y=>((y-START)/(END-START)*100)+"%")
    .attr("title",y=>y+" · "+EVENTS.filter(e=>e.y===y).map(e=>e.t).join(" · "))
    .on("click",(e,y)=>{pausePlay();setYear(y,true);});
}
function markTicks(){
  d3.select("#ticks").selectAll("div.tick")
    .classed("act",y=>y===shownEvYear)
    .classed("done",y=>y<year&&y!==shownEvYear);
}
function evName(iso){return DATA[iso]?DATA[iso].name:iso;}
function updateEvents(){
  const y=[...EVYEARS].reverse().find(v=>v<=year)??null;
  const card=d3.select("#evcard");
  if(y==null){card.classed("show",false);shownEvYear=null;markTicks();return;}
  if(y!==shownEvYear){
    const evsAll=EVENTS.filter(e=>e.y===y);
    const evs=[...evsAll.filter(e=>!e.iso),...evsAll.filter(e=>e.iso)].slice(0,2);
    card.html(evs.map(e=>{
      const kick=e.iso?`${e.y} · ${e.iso.map(evName).join(", ")}`:`${e.y} · World`;
      return `<div class="evb"><div class="ek${e.iso?" ctry":""}">${kick}</div><h4>${e.t}</h4><p>${e.d}</p></div>`;
    }).join("")).classed("show",true)
      .classed("ctryb",evs.every(e=>e.iso));
    if(y===year)pulseCountries(evs.flatMap(e=>e.iso||[]));
    shownEvYear=y;
  }
  markTicks();
}
function pulseCountries(isos){
  if(!isos.length)return;
  const pts=isos.map(labelPt).filter(p=>p[0]||p[1]);
  gFx.selectAll("circle").remove();
  const c=gFx.selectAll("circle").data(pts).enter().append("circle").attr("class","pulse")
    .attr("cx",p=>{const q=proj(p);return onFront(p)&&q?q[0]:-9999;})
    .attr("cy",p=>{const q=proj(p);return onFront(p)&&q?q[1]:-9999;});
  setTimeout(()=>c.remove(),2600);
}
function setYear(y,anim){
  year=Math.max(START,Math.min(END,y));
  slider.value=year;
  d3.select("#yy").text(year);
  let n=0;for(const k in DATA){const d=DATA[k],yc=ycOf(d);if(yc!=null&&yc<=year)n++;}
  d3.select("#ycount").text(n);
  const wv=WORLD&&year>=WORLD.sy?WORLD.v[Math.min(year,END)-WORLD.sy]:null;
  d3.select("#yworld").text(wv!=null?` · world ${Math.round(wv)}% online`:"");
  updateEvents();updateCursor();updateCables();paint(anim);
  syncURL();
}

/* ── scatter view: Gapminder-style, animated over the same timelapse year ── */
const AXES={
  gdp:{lbl:"GDP per capita (US$)",short:"GDP / capita",log:true,
    get:(iso,yr)=>metValueAt("gdp",iso,yr),fmt:v=>"$"+Math.round(v).toLocaleString()},
  net:{lbl:"Share of people online",short:"% online",log:false,
    get:(iso,yr)=>valueAt(iso,yr),fmt:v=>v+"%"},
  speed:{lbl:"Years from 10% to 50% online",short:"Adoption speed",log:false,
    get:iso=>DATA[iso]?DATA[iso].gap50:null,fmt:v=>v+" yr"},
  mobile:{lbl:"Mobile subscriptions / 100 people",short:"Mobile /100",log:false,
    get:(iso,yr)=>metValueAt("mobile",iso,yr),fmt:v=>v+" /100"},
  bband:{lbl:"Fixed broadband / 100 people",short:"Broadband /100",log:false,
    get:(iso,yr)=>metValueAt("bband",iso,yr),fmt:v=>v+" /100"},
  price:{lbl:"Price of 1GB mobile data (USD)",short:"1GB price",log:true,
    get:(iso,yr)=>metValueAt("price",iso,yr),fmt:v=>"$"+v},
  mbps:{lbl:"Median mobile download speed",short:"Mobile Mbps",log:true,
    get:(iso,yr)=>metValueAt("mbps",iso,yr),fmt:v=>fmt1(v)+" Mbps"},
  gender:{lbl:"Women online per man online",short:"Gender parity",log:false,
    get:(iso,yr)=>metValueAt("gender",iso,yr),fmt:v=>v},
  shut:{lbl:"Internet shutdowns since 2016",short:"Shutdowns",log:true,
    get:(iso,yr)=>metValueAt("shut",iso,yr),fmt:v=>Math.round(v)},
  fotn:{lbl:"Freedom on the Net score",short:"Net freedom",log:false,
    get:(iso,yr)=>metValueAt("fotn",iso,yr),fmt:v=>Math.round(v)+"/100"},
  ixp:{lbl:"Internet exchange points",short:"IXPs",log:true,
    get:(iso,yr)=>metValueAt("ixp",iso,yr),fmt:v=>Math.round(v)},
  ipv6:{lbl:"Native IPv6 adoption",short:"IPv6 %",log:false,
    get:(iso,yr)=>metValueAt("ipv6",iso,yr),fmt:v=>fmt1(v)+"%"},
  mom:{lbl:"Adoption momentum (points/yr)",short:"Momentum",log:false,
    get:(iso,yr)=>metValueAt("mom",iso,yr),fmt:v=>"+"+fmt1(v)+" pts"},
  lfr:{lbl:"Mobile-to-broadband ratio",short:"Leapfrog ×",log:true,
    get:(iso,yr)=>metValueAt("lfr",iso,yr),fmt:v=>fmt1(v)+"×"},
};
const AXIS_ORDER=["gdp","net","speed","mobile","bband","price","mbps","gender","shut","fotn","ixp","ipv6","mom","lfr"];
const HI_COLOR={fast:"#17b8a6",slow:"#e8582c",leap:"#e6b34a",never:"#9aa4b2"};
// World Bank's 7 regions, fixed alphabetical order, validated categorical palette
// (dark surface #0e1116, worst all-pairs CVD ΔE 10.3 — floor band, legal with the
// direct labels + legend this view already ships as secondary encoding)
const REGION_ORDER=["East Asia & Pacific","Europe & Central Asia","Latin America & Caribbean",
  "Middle East, North Africa, Afghanistan & Pakistan","North America","South Asia","Sub-Saharan Africa"];
const REGION_PALETTE=["#3987e5","#12a191","#d95926","#c98500","#008300","#e66767","#d55181"];
const REGION_COLOR={};REGION_ORDER.forEach((r,i)=>REGION_COLOR[r]=REGION_PALETTE[i]);
const REGION_NONE="#4a5361";
const REG=window.REGION||{};
let scX="gdp",scY="net";
const scMargin={top:230,right:44,bottom:160,left:66};
const scDots=scatterSvg.append("g").attr("class","sc-dots");
const scLabelsG=scatterSvg.append("g").attr("class","sc-labels");
const scXAxisG=scatterSvg.append("g").attr("class","sc-axis sc-x");
const scYAxisG=scatterSvg.append("g").attr("class","sc-axis sc-y");
const scXLbl=scatterSvg.append("text").attr("class","sc-lbl").attr("text-anchor","middle");
const scYLbl=scatterSvg.append("text").attr("class","sc-lbl").attr("text-anchor","middle");
const scCountTxt=scatterSvg.append("text").attr("class","sc-count");
let scXscale=d3.scaleLinear(),scYscale=d3.scaleLinear(),scPopScale=d3.scaleSqrt().range([3.5,34]);
const LABEL_N=12; // biggest-by-population countries get a direct label
const rcMargin={top:230,right:90,bottom:50,left:210};
const rcBarsG=raceSvg.append("g").attr("class","rc-bars");
const rcYearTxt=raceSvg.append("text").attr("class","rc-year").attr("text-anchor","end");
const RACE_N=12;

function populateAxisSelects(){
  const opts=AXIS_ORDER.map(k=>`<option value="${k}">${AXES[k].short}</option>`).join("");
  d3.select("#xaxis").html(opts).property("value",scX);
  d3.select("#yaxis").html(opts).property("value",scY);
}
function buildRegionLegend(){
  const rows=d3.select("#reglegend-rows").selectAll(".ri2").data(REGION_ORDER).join("div")
    .attr("class","ri2");
  rows.html("").each(function(r){
    d3.select(this).append("span").attr("class","c").style("background",REGION_COLOR[r]);
    d3.select(this).append("span").text(r);
  });
}
buildRegionLegend();
function padDomain(ext,log){
  let[lo,hi]=ext;
  if(lo==null||hi==null)return[0,1];
  if(lo===hi){lo-=Math.abs(lo)*.1||1;hi+=Math.abs(hi)*.1||1;}
  if(log){
    // these axes are drawn with scaleSymlog. Padding one linearly subtracts a
    // slice of the *full* range from the low end, which for GDP per capita
    // (≈$300 to ≈$120k) lands well below zero and gets clamped to 0 — and a
    // symlog domain that starts at 0 squeezes every real value into the right
    // half of the plot. Pad by a ratio so the floor stays near the smallest
    // value actually present.
    const f=1.18;
    return[lo>0?lo/f:lo,hi>0?hi*f:hi];
  }
  const pad=(hi-lo)*.08;
  return[lo-pad,hi+pad];
}
function scatterPoints(yr){
  const xa=AXES[scX],ya=AXES[scY],out=[];
  for(const iso in DATA){
    const xv=xa.get(iso,yr),yv=ya.get(iso,yr);
    if(xv==null||yv==null)continue;
    out.push({iso,x:xv,y:yv,pop:metValueAt("pop",iso,yr),region:REG[iso]});
  }
  return out;
}
function scTipHtml(d){
  const nm=DATA[d.iso]?DATA[d.iso].name:d.iso,xa=AXES[scX],ya=AXES[scY];
  return `<h3>${nm}</h3>`
    +`<div class="g"><span>${xa.short}</span><b>${xa.fmt(d.x)}</b></div>`
    +`<div class="g"><span>${ya.short}</span><b>${ya.fmt(d.y)}</b></div>`
    +(d.pop!=null?`<div class="g"><span>Population</span><b>${Math.round(d.pop).toLocaleString()}</b></div>`:"")
    +(d.region?`<div class="g"><span>Region</span><b style="font-weight:500">${d.region}</b></div>`:"");
}
/* The scatter draws under the floating chrome, so a fixed bottom margin
   means whatever the control panel and the legend happen to be tall enough
   to cover is simply lost — and the panel's height changes with the layer,
   the question caption and the viewport. Measure the chrome and keep the
   plot above it. In clean mode there is no chrome to avoid. */
function syncScatterMargin(){
  const base=160;
  if(app.classed("clean")){scMargin.bottom=base;return;}
  let top=Infinity;
  document.querySelectorAll("#filters,.rightcol").forEach(el=>{
    const r=el.getBoundingClientRect();
    if(r.height)top=Math.min(top,r.top);
  });
  scMargin.bottom=top===Infinity?base:Math.max(base,Math.round(H-top+14));
}
// the bottom margin moves with the chrome, so the axis labels have to be
// placed against the current margin every time it is recomputed — not once
// per resize. A label pinned to the viewport floor would sit under the panel.
function placeScatterLabels(){
  scXLbl.attr("x",(scMargin.left+W-scMargin.right)/2).attr("y",H-scMargin.bottom+44);
  scYLbl.attr("x",-(H-scMargin.top-scMargin.bottom)/2-scMargin.top).attr("y",22)
    .attr("transform","rotate(-90)");
  scCountTxt.attr("x",W-scMargin.right).attr("y",scMargin.top-16).attr("text-anchor","end");
}
function fitScatter(){
  syncScatterMargin();
  scatterSvg.attr("viewBox",`0 0 ${W} ${H}`);
  scXscale.range([scMargin.left,W-scMargin.right]);
  scYscale.range([H-scMargin.bottom,scMargin.top]);
  placeScatterLabels();
  renderScatter(false);
}
function renderScatter(anim){
  if(view!=="scatter")return;
  syncScatterMargin();
  placeScatterLabels();
  const yr=year!=null?year:END;
  const pts=scatterPoints(yr);
  scXscale=(AXES[scX].log?d3.scaleSymlog():d3.scaleLinear())
    .range([scMargin.left,W-scMargin.right]).domain(padDomain(d3.extent(pts,d=>d.x),AXES[scX].log));
  scYscale=(AXES[scY].log?d3.scaleSymlog():d3.scaleLinear())
    .range([H-scMargin.bottom,scMargin.top]).domain(padDomain(d3.extent(pts,d=>d.y),AXES[scY].log));
  const popExt=d3.extent(pts,d=>d.pop).map(v=>v??0);
  scPopScale.domain(popExt[0]===popExt[1]?[0,popExt[1]||1]:popExt);
  const radius=d=>d.pop!=null?scPopScale(d.pop):5.5;
  const xAx=d3.axisBottom(scXscale).ticks(AXES[scX].log?4:6).tickSizeOuter(0);
  const yAx=d3.axisLeft(scYscale).ticks(AXES[scY].log?5:6).tickSizeOuter(0);
  if(AXES[scX].log)xAx.tickFormat(d3.format("~s"));
  if(AXES[scY].log)yAx.tickFormat(d3.format("~s"));
  (anim?scXAxisG.transition().duration(420):scXAxisG)
    .attr("transform",`translate(0,${H-scMargin.bottom})`).call(xAx);
  (anim?scYAxisG.transition().duration(420):scYAxisG)
    .attr("transform",`translate(${scMargin.left},0)`).call(yAx);
  scXLbl.text(AXES[scX].lbl);
  scYLbl.text(AXES[scY].lbl);
  scCountTxt.text(`${pts.length} of ${Object.keys(DATA).length} countries · ${yr}`);
  // bubbles sort smallest-on-top-of-largest so big countries never bury small ones
  const ordered=[...pts].sort((a,b)=>(b.pop||0)-(a.pop||0));
  const sel=scDots.selectAll("circle.sc-dot").data(ordered,d=>d.iso);
  sel.exit().transition().duration(280).attr("r",0).remove();
  const en=sel.enter().append("circle").attr("class","sc-dot").attr("r",0)
    .attr("cx",d=>scXscale(d.x)).attr("cy",d=>scYscale(d.y))
    .on("mousemove",(e,d)=>{tip.html(scTipHtml(d)).style("opacity",1);move(e);})
    .on("mouseleave",leave)
    .on("click",(e,d)=>openPanel(d.iso));
  const merged=en.merge(sel);
  const t=anim?merged.transition().duration(420):merged;
  t.attr("cx",d=>scXscale(d.x)).attr("cy",d=>scYscale(d.y)).attr("r",radius)
    .attr("fill",d=>highlight&&inHi(d.iso)?HI_COLOR[highlight]:(REGION_COLOR[d.region]||REGION_NONE))
    .attr("fill-opacity",d=>highlight&&!inHi(d.iso)?.12:null)
    .attr("stroke",d=>highlight&&inHi(d.iso)?"#fff":null).attr("stroke-width",d=>highlight&&inHi(d.iso)?1.4:null);
  scDots.selectAll("circle.sc-dot").sort((a,b)=>(b.pop||0)-(a.pop||0));
  const labelSet=[...pts].sort((a,b)=>(b.pop||0)-(a.pop||0)).slice(0,LABEL_N);
  const lsel=scLabelsG.selectAll("text.sc-dotlbl").data(labelSet,d=>d.iso);
  lsel.exit().remove();
  const len=lsel.enter().append("text").attr("class","sc-dotlbl");
  const lmerged=len.merge(lsel);
  const lt=anim?lmerged.transition().duration(420):lmerged;
  lt.attr("x",d=>scXscale(d.x)).attr("y",d=>scYscale(d.y)-radius(d)-6)
    .text(d=>DATA[d.iso]?DATA[d.iso].name:d.iso)
    .style("opacity",d=>highlight&&!inHi(d.iso)?.15:1);
}
function fitRace(){
  raceSvg.attr("viewBox",`0 0 ${W} ${H}`);
  rcYearTxt.attr("x",W-rcMargin.right).attr("y",rcMargin.top-16);
  renderRace(false);
}
function renderRace(anim){
  if(view!=="race")return;
  const yr=year!=null?year:END;
  const mag=layer==="speed"?"net":layer;
  const L=LAYERS[mag];
  const rows=Object.keys(DATA).map(iso=>({iso,region:REG[iso],v:metValueAt(mag,iso,yr)}))
    .filter(d=>d.v!=null).sort((a,b)=>b.v-a.v).slice(0,RACE_N);
  const rowH=(H-rcMargin.top-rcMargin.bottom)/RACE_N;
  const barH=rowH*.62;
  const xScale=d3.scaleLinear().domain([0,d3.max(rows,d=>d.v)||1]).range([rcMargin.left,W-rcMargin.right]);
  rcYearTxt.text(`${L.row} · Top ${rows.length} · ${yr}`);
  const sel=rcBarsG.selectAll("g.rc-row").data(rows,d=>d.iso);
  sel.exit().transition().duration(260).style("opacity",0).remove();
  const en=sel.enter().append("g").attr("class","rc-row")
    .attr("transform",(d,i)=>`translate(0,${rcMargin.top+i*rowH})`).style("opacity",0)
    .on("click",(e,d)=>openPanel(d.iso));
  en.append("rect").attr("class","rc-bar").attr("y",(rowH-barH)/2).attr("height",barH).attr("width",0);
  en.append("text").attr("class","rc-lbl").attr("text-anchor","end");
  en.append("text").attr("class","rc-val").attr("x",d=>xScale(d.v)+10);
  const merged=en.merge(sel);
  const t=anim?merged.transition().duration(420):merged;
  t.attr("transform",(d,i)=>`translate(0,${rcMargin.top+i*rowH})`).style("opacity",d=>highlight&&!inHi(d.iso)?.3:1);
  merged.select(".rc-lbl").attr("x",xScale(0)-10).attr("y",rowH/2).attr("dy",".33em")
    .text(d=>DATA[d.iso]?DATA[d.iso].name:d.iso);
  const tb=anim?merged.select(".rc-bar").transition().duration(420):merged.select(".rc-bar");
  tb.attr("x",xScale(0)).attr("y",(rowH-barH)/2).attr("height",barH)
    .attr("width",d=>Math.max(0,xScale(d.v)-xScale(0)))
    .attr("fill",d=>highlight&&inHi(d.iso)?HI_COLOR[highlight]:(REGION_COLOR[d.region]||REGION_NONE));
  const tv=anim?merged.select(".rc-val").transition().duration(420):merged.select(".rc-val");
  tv.attr("x",d=>xScale(d.v)+10).attr("y",rowH/2).attr("dy",".33em").text(d=>L.fmt(d.v));
}
d3.select("#xaxis").on("change",function(){scX=this.value;renderScatter(true);syncURL();});
d3.select("#yaxis").on("change",function(){scY=this.value;renderScatter(true);syncURL();});
populateAxisSelects();

/* below this width the layout restacks into header / map / bottom band —
   see the mobile block in style.css. Kept in one place so the CSS
   breakpoint and the JS that positions against it cannot drift apart. */
const MOBILE_Q=matchMedia("(max-width:820px)");
/* the bottom band is two absolutely-positioned siblings (.rightcol above
   .controls) with no common wrapper to flex, and .rightcol's height varies
   with the legend it happens to be showing — so measure it and stack. */
function layoutStack(){
  const ctr=document.getElementById("filters");
  const rc=document.querySelector(".rightcol");
  if(!MOBILE_Q.matches){ctr.style.bottom="";return;}
  const h=rc.getBoundingClientRect().height;
  ctr.style.bottom=(14+h+9)+"px";
}
function fitFilters(){
  // flex-wrap leaves the panel at max-width even when its wrapped lines end
  // short of the edge — shrink it to the widest actual line
  const fl=document.getElementById("filters");
  fl.style.width="";
  // on mobile the panel is a full-width strip whose rows scroll sideways;
  // there is no wrapped line to shrink to
  if(MOBILE_Q.matches)return;
  const pr=fl.getBoundingClientRect();
  let right=0;
  fl.querySelectorAll(".crow > *").forEach(el=>{
    if(!el.offsetWidth)return;
    right=Math.max(right,el.getBoundingClientRect().right-pr.left);
  });
  if(right>0)fl.style.width=Math.ceil(right+parseFloat(getComputedStyle(fl).paddingRight)+1)+"px";
}
function updateTlPos(){
  fitFilters();
  layoutStack();          // must precede the measure: it moves #filters
  const f=document.getElementById("filters").getBoundingClientRect();
  const tl=document.getElementById("tlrow");
  tl.style.left=f.left+"px";
  tl.style.width=f.width+"px";
  tl.style.bottom=(innerHeight-f.top+10)+"px";
}
function enterTimelapse(){
  highlight=null;d3.selectAll(".btn[data-h]").classed("on",false);
  buildLabels();buildRank();
  app.classed("tl",true).classed("showyear",true);
  d3.select("#yearbox").classed("show",true);
  updateLegend();updateTlPos();
}
function exitTimelapse(){
  year=null;shownEvYear=null;pausePlay();
  app.classed("tl",false).classed("showyear",false);
  d3.select("#yearbox").classed("show",false);
  d3.select("#evcard").classed("show",false);
  gFx.selectAll("circle").remove();
  updateLegend();updateCursor();updateCables();
  syncURL();
}
const CTRY_YEARS=new Set(EVENTS.filter(e=>e.iso).map(e=>e.y));
let speedMult=1;
function stepDelay(y){return (CTRY_YEARS.has(y)?1600:950)/speedMult;}
function pausePlay(){playing=false;clearTimeout(timer);
  d3.select("#play").html("▶").attr("title",(year!=null&&year<END)?"Resume":"Play 1990–2024");
  reflectAria();}
function tickPlay(){
  if(!playing)return;
  if(year>=END){pausePlay();return;}
  setYear(year+1,true);
  timer=setTimeout(tickPlay,stepDelay(year));
}
d3.select("#play").on("click",()=>{
  if(playing){pausePlay();return;}
  const fresh=(year==null||year>=END);
  if(year==null)enterTimelapse();
  playing=true;d3.select("#play").html("❚❚").attr("title","Pause");reflectAria();
  if(fresh){setYear(START,false);timer=setTimeout(tickPlay,stepDelay(START));}
  else timer=setTimeout(tickPlay,300);
});
const SPEEDS=[1,2,0.5];
d3.select("#spd").on("click",function(){
  speedMult=SPEEDS[(SPEEDS.indexOf(speedMult)+1)%SPEEDS.length];
  d3.select(this).text(speedMult+"×").classed("on",speedMult!==1);
});
slider.addEventListener("input",()=>{
  if(year==null)enterTimelapse();
  pausePlay();setYear(+slider.value,false);
});
buildTicks();

/* ── country panel ─────────────────────────────────────────────── */
// CPW follows the rendered chart width: 288 inside the desktop card, full
// width inside the mobile bottom sheet. Re-measured on every renderPanel().
let CPW=288;
const CPH=150,CPM={t:10,r:8,b:16,l:26};
let panelIso=null,cpX=null,cpY=null;

function openPanel(iso){
  if(!DATA[iso])return;
  panelIso=iso;
  app.classed("cp",true);
  d3.select("#cpanel").classed("show",true);
  renderPanel();
  syncURL();
}
function closePanel(){
  panelIso=null;
  app.classed("cp",false);
  d3.select("#cpanel").classed("show",false);
  syncURL();
}
// "hover" is meaningless on a phone — name the gesture the reader actually has
function cpReadHint(){
  return MOBILE_Q.matches?"drag across the chart for yearly values"
                         :"hover the chart for yearly values";
}
function cpSeries(kind){
  const s=kind==="net"?DATA[panelIso]:(MET[kind]&&MET[kind][panelIso]);
  if(!s||!s.v)return null;
  return s.v.map((v,i)=>({yr:s.sy+i,v}));
}
function renderPanel(){
  const d=DATA[panelIso];
  d3.select("#cpname").text(d.name);
  const tgt=mode==="g50"?50:40,yc=ycOf(d),g=gapOf(d);
  let stat;
  if(g!=null)stat=`10%→${tgt}% in <b>${g}</b> yr (${d.y10}→${yc})`;
  else if(d.y10!=null)stat=`Crossed 10% in <b>${d.y10}</b> — still under ${tgt}%`;
  else stat=`Never reached 10%`;
  d3.select("#cpstats").html(`${stat} · now <b>${d.latest!=null?d.latest+"%":"—"}</b> online`+(d.lowconf?" · sparse data *":""));

  const svgP=d3.select("#cpchart");svgP.selectAll("*").remove();
  // size the chart to the space it was actually given, then draw in those
  // coordinates 1:1 (viewBox + width:100%) so nothing is scaled or blurred
  const cw=svgP.node().getBoundingClientRect().width;
  if(cw>40)CPW=Math.round(cw);
  svgP.attr("width",null).attr("viewBox",`0 0 ${CPW} ${CPH}`);
  const series={net:cpSeries("net"),mobile:cpSeries("mobile"),bband:cpSeries("bband")};
  const ymax=Math.max(100,...(series.mobile||[]).map(p=>p.v));
  cpX=d3.scaleLinear().domain([START,END]).range([CPM.l,CPW-CPM.r]);
  cpY=d3.scaleLinear().domain([0,ymax]).range([CPH-CPM.b,CPM.t]);
  // grid + axes
  const yt=ymax>150?[0,100,200]:(ymax>100?[0,50,100,150]:[0,50,100]);
  const gAx=svgP.append("g");
  yt.forEach(v=>{if(v>ymax)return;
    gAx.append("line").attr("x1",CPM.l).attr("x2",CPW-CPM.r).attr("y1",cpY(v)).attr("y2",cpY(v)).attr("class","cpgrid");
    gAx.append("text").attr("x",CPM.l-5).attr("y",cpY(v)+3).attr("class","cpaxis").attr("text-anchor","end").text(v);});
  [1990,2005,2024].forEach(v=>gAx.append("text").attr("x",cpX(v)).attr("y",CPH-3).attr("class","cpaxis")
    .attr("text-anchor",v===1990?"start":v===END?"end":"middle").text(v));
  // lines
  const line=d3.line().x(p=>cpX(p.yr)).y(p=>cpY(p.v));
  for(const k of ["bband","mobile","net"]){
    if(!series[k])continue;
    svgP.append("path").attr("d",line(series[k]))
      .attr("fill","none").attr("stroke",LC[k]).attr("stroke-width",k==="net"?2.2:1.7)
      .attr("stroke-linejoin","round").attr("opacity",k==="net"?1:.9);
  }
  // threshold markers on the internet line
  if(series.net){
    [[d.y10,10],[yc,tgt]].forEach(([yrr])=>{
      if(yrr==null)return;
      const p=series.net.find(p=>p.yr===yrr);if(!p)return;
      svgP.append("circle").attr("cx",cpX(p.yr)).attr("cy",cpY(p.v)).attr("r",3.2)
        .attr("fill","#17b8a6").attr("stroke","#0e1116").attr("stroke-width",1.2);});
  }
  // national events: amber markers pinned to the internet line.
  // Sorted, because events.js is grouped by country rather than by year —
  // invisible while a country had one or two, but the list reads as a
  // timeline and has to run in order.
  const evs=EVENTS.filter(e=>e.iso&&e.iso.includes(panelIso))
    .slice().sort((a,b)=>a.y-b.y);
  evs.forEach(e=>{
    const p=series.net&&series.net.find(p=>p.yr===e.y);
    svgP.append("circle").attr("cx",cpX(e.y)).attr("cy",p?cpY(p.v):CPH-CPM.b).attr("r",3.4)
      .attr("fill","#e6b34a").attr("stroke","#0e1116").attr("stroke-width",1.2)
      .append("title").text(e.y+" — "+e.t);});
  d3.select("#cpev").html(evs.length
    ?evs.map(e=>`<div class="cpe"><span>${e.y}</span>${e.t}</div>`).join("")
    :"");
  // timelapse cursor + hover crosshair
  svgP.append("line").attr("id","cpcursor").attr("y1",CPM.t).attr("y2",CPH-CPM.b)
    .attr("stroke","#17b8a6").attr("stroke-width",1).attr("stroke-dasharray","2 2").attr("display","none");
  svgP.append("line").attr("id","cphover").attr("y1",CPM.t).attr("y2",CPH-CPM.b)
    .attr("stroke","#5c6572").attr("stroke-width",1).attr("display","none");
  svgP.append("rect").attr("x",CPM.l).attr("y",CPM.t)
    .attr("width",CPW-CPM.l-CPM.r).attr("height",CPH-CPM.t-CPM.b)
    .attr("fill","transparent")
    .on("mousemove touchmove",function(ev){
      // touch reports through ev.touches; a finger drag reads the chart the
      // same way a hover does, which is the only way to reach it on a phone
      const pt=ev.touches?d3.pointer(ev.touches[0],this):d3.pointer(ev,this);
      const yr=Math.max(START,Math.min(END,Math.round(cpX.invert(pt[0]))));
      if(ev.touches)ev.preventDefault();      // don't scroll the sheet while reading
      d3.select("#cphover").attr("display",null).attr("x1",cpX(yr)).attr("x2",cpX(yr));
      const f=(k,u)=>{const v=metValueAt(k,panelIso,yr);return v!=null?v+u:"—";};
      d3.select("#cpread").html(`<b>${yr}</b> · online ${f("net","%")} · mob ${f("mobile","")} · bb ${f("bband","")}`);})
    .on("mouseleave touchend",()=>{d3.select("#cphover").attr("display","none");
      d3.select("#cpread").html(cpReadHint());});
  d3.select("#cpread").html(cpReadHint());
  updateCursor();
}
function updateCursor(){
  if(appMode==="compare")updateCmpCursor();
  if(!panelIso||!cpX)return;
  d3.select("#cpcursor").attr("display",year!=null?null:"none");
  if(year!=null)d3.select("#cpcursor").attr("x1",cpX(year)).attr("x2",cpX(year));
}
d3.select("#cpx").on("click",closePanel);

/* on mobile the panel is a bottom sheet: let a downward drag dismiss it,
   which is the gesture the shape promises. Only starts when the sheet is
   scrolled to the top, so a long milestone list still scrolls normally. */
function bindSheetDrag(el,onClose){
  let y0=0,dy=0,active=false;
  el.addEventListener("touchstart",ev=>{
    if(!MOBILE_Q.matches||ev.touches.length!==1||el.scrollTop>0)return;
    // the chart reads values from a finger drag of its own — a touch that
    // starts on it belongs to the chart, not to the dismiss gesture
    if(ev.target.closest("svg"))return;
    y0=ev.touches[0].clientY;dy=0;active=true;
    el.style.transition="none";
  },{passive:true});
  el.addEventListener("touchmove",ev=>{
    if(!active)return;
    dy=Math.max(0,ev.touches[0].clientY-y0);   // downward only
    el.style.transform="translateY("+dy+"px)";
  },{passive:true});
  el.addEventListener("touchend",()=>{
    if(!active)return;
    active=false;
    el.style.transition="";el.style.transform="";
    if(dy>90)onClose();
  });
}
bindSheetDrag(document.getElementById("cpanel"),closePanel);

/* ── share: a link, and a card ─────────────────────────────────────────
   syncURL() has always kept the whole view in the query string, but nothing
   in the UI said so — the state was shareable and invisible. This surfaces
   it, and adds the one artefact worth handing to someone who isn't going to
   click a link: a country's curve as an image.

   The card is drawn straight onto a canvas rather than serialised from the
   panel's SVG. An SVG rasterised through an <img> cannot reach the page's
   stylesheets or its webfonts, so every label would silently fall back to a
   system serif; canvas text uses the fonts the document has already loaded. */
/* Restore from a label cached on the element, not from whatever it read at
   click time: a second click inside the confirmation window would otherwise
   capture "Copied" as the original and leave it there for good. The pending
   timer is cleared for the same reason. */
const _flashTimers=new WeakMap();
function flashBtn(el,msg){
  const b=d3.select(el);
  if(el.dataset.label==null)el.dataset.label=b.text();
  clearTimeout(_flashTimers.get(el));
  b.text(msg).classed("ok",true);
  _flashTimers.set(el,setTimeout(()=>{
    b.text(el.dataset.label).classed("ok",false);
    _flashTimers.delete(el);
  },1400));
}
function copyLink(el){
  const url=location.href;
  // the icon button is a fixed 44px square — a word does not fit in it
  const done=()=>flashBtn(el,el.classList.contains("icobtn")?"✓":"Copied");
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(url).then(done,()=>fallback());
  }else fallback();
  // execCommand path for browsers that refuse the async clipboard API
  function fallback(){
    const ta=document.createElement("textarea");
    ta.value=url;ta.setAttribute("readonly","");
    ta.style.cssText="position:fixed;top:-1000px;opacity:0";
    document.body.appendChild(ta);ta.select();
    try{document.execCommand("copy");done();}
    catch(e){flashBtn(el,el.classList.contains("icobtn")?"✕":"Press ⌘C");}
    document.body.removeChild(ta);
  }
}

const CARD_W=1200,CARD_H=630;
function drawCard(iso){
  const d=DATA[iso];if(!d)return null;
  const s=Math.min(3,Math.max(2,Math.round(devicePixelRatio||1)+1));
  const cv=document.createElement("canvas");
  cv.width=CARD_W*s;cv.height=CARD_H*s;
  const c=cv.getContext("2d");
  c.scale(s,s);
  const INK="#e8edf4",MUTED="#9aa4b2",DIM="#5c6572",LINE="#232a33";

  c.fillStyle="#0e1116";c.fillRect(0,0,CARD_W,CARD_H);
  // the same teal wash the app uses behind the globe, so the card reads as
  // part of the same object rather than a generic export
  const gr=c.createRadialGradient(CARD_W*0.78,-80,40,CARD_W*0.78,-80,760);
  gr.addColorStop(0,"rgba(23,184,166,.16)");gr.addColorStop(1,"rgba(23,184,166,0)");
  c.fillStyle=gr;c.fillRect(0,0,CARD_W,CARD_H);

  const M={l:72,r:72,t:64};
  c.fillStyle="#17b8a6";c.font="600 15px Inter,system-ui,sans-serif";
  c.letterSpacing="3px";
  c.fillText("30 YEARS OF THE INTERNET · 1990–2024",M.l,M.t);
  c.letterSpacing="0px";

  c.fillStyle=INK;c.font='600 58px Fraunces,Georgia,serif';
  c.fillText(d.name,M.l,M.t+70);

  // headline: the figure this whole project is about
  const tgt=mode==="g50"?50:40,g=gapOf(d),yc=ycOf(d);
  let head,sub;
  if(g!=null){head=g+(g===1?" year":" years")+" from 10% to "+tgt+"% online";
              sub=d.y10+" → "+yc+" · now "+(d.latest!=null?fmt1(d.latest)+"%":"—")+" online";}
  else if(d.y10!=null){head="Crossed 10% in "+d.y10+", still under "+tgt+"%";
              sub="now "+(d.latest!=null?fmt1(d.latest)+"%":"—")+" online";}
  else{head="Never reached 10% online";sub="";}
  c.fillStyle="#17b8a6";c.font="600 30px Inter,system-ui,sans-serif";
  c.fillText(head,M.l,M.t+124);
  c.fillStyle=MUTED;c.font="400 20px Inter,system-ui,sans-serif";
  c.fillText(sub,M.l,M.t+160);

  // chart
  const px={l:M.l,r:CARD_W-M.r,t:270,b:CARD_H-104};
  const series={};
  ["net","mobile","bband"].forEach(k=>{
    const a=[];
    for(let y=START;y<=END;y++){const v=metValueAt(k,iso,y);if(v!=null)a.push({y,v});}
    if(a.length)series[k]=a;
  });
  const ymax=Math.max(100,...Object.values(series).flat().map(p=>p.v));
  const X=y=>px.l+(y-START)/(END-START)*(px.r-px.l);
  const Y=v=>px.b-Math.min(v,ymax)/ymax*(px.b-px.t);
  const ticks=ymax>150?[0,100,200]:(ymax>100?[0,50,100,150]:[0,50,100]);
  c.strokeStyle=LINE;c.lineWidth=1;c.fillStyle=DIM;
  c.font="400 15px Inter,system-ui,sans-serif";
  ticks.forEach(v=>{if(v>ymax)return;
    c.beginPath();c.moveTo(px.l,Y(v));c.lineTo(px.r,Y(v));c.stroke();
    c.textAlign="right";c.fillText(String(v),px.l-12,Y(v)+5);});
  c.textAlign="left";
  [[START,"left"],[2007,"center"],[END,"right"]].forEach(([y,al])=>{
    c.textAlign=al;c.fillText(String(y),X(y),px.b+28);});
  c.textAlign="left";
  c.lineJoin="round";c.lineCap="round";
  [["bband",LC.bband,3],["mobile",LC.mobile,3],["net",LC.net,4.5]].forEach(([k,col,lw])=>{
    const a=series[k];if(!a)return;
    c.strokeStyle=col;c.lineWidth=lw;c.beginPath();
    a.forEach((p,i)=>i?c.lineTo(X(p.y),Y(p.v)):c.moveTo(X(p.y),Y(p.v)));
    c.stroke();
  });
  // mark the two crossings the headline quotes
  if(series.net)[[d.y10],[yc]].forEach(([yr])=>{
    if(yr==null)return;const p=series.net.find(p=>p.y===yr);if(!p)return;
    c.fillStyle="#17b8a6";c.strokeStyle="#0e1116";c.lineWidth=3;
    c.beginPath();c.arc(X(yr),Y(p.v),7,0,Math.PI*2);c.fill();c.stroke();});

  // legend + source
  let lx=M.l;
  c.font="400 16px Inter,system-ui,sans-serif";
  [["Online %",LC.net],["Mobile /100",LC.mobile],["Broadband /100",LC.bband]].forEach(([t,col])=>{
    c.fillStyle=col;c.fillRect(lx,CARD_H-58,20,4);
    c.fillStyle=MUTED;c.fillText(t,lx+28,CARD_H-51);
    lx+=c.measureText(t).width+62;});
  c.fillStyle=DIM;c.font="400 15px Inter,system-ui,sans-serif";
  c.textAlign="right";
  c.fillText("Our World in Data / ITU · userman12.github.io/internet-adoption-map",
             CARD_W-M.r,CARD_H-51);
  c.textAlign="left";
  return cv;
}
function downloadCard(el){
  if(!panelIso)return;
  const cv=drawCard(panelIso);
  if(!cv)return;
  const name=(DATA[panelIso].name||panelIso).toLowerCase().replace(/[^a-z0-9]+/g,"-");
  cv.toBlob(bl=>{
    if(!bl){flashBtn(el,"Failed");return;}
    const u=URL.createObjectURL(bl),a=document.createElement("a");
    a.href=u;a.download="internet-adoption-"+name+".png";
    document.body.appendChild(a);a.click();document.body.removeChild(a);
    setTimeout(()=>URL.revokeObjectURL(u),4000);
    flashBtn(el,"Saved");
  },"image/png");
}
d3.select("#cpcopy").on("click",function(){copyLink(this);});
d3.select("#cpcard").on("click",function(){downloadCard(this);});
d3.select("#sharebtn").on("click",function(){copyLink(this);});

/* ── Compare mode ──────────────────────────────────────────────────────
   pick 2–4 countries (click them on the map), overlay one metric's curve
   for each, and read a head-to-head that follows the timelapse cursor.
   Reuses metValueAt for the series and the highlight machinery for the map. */
const CMPW=300,CMPH=176,CMPM={l:34,r:12,t:12,b:22};
function cmpSeries(iso){const a=[];
  for(let yv=START;yv<=END;yv++){const v=metValueAt(cmpMetric,iso,yv);if(v!=null)a.push({yr:yv,v});}
  return a;}
function cmpUnit(){return cmpMetric==="mobile"?"":"%";}
/* Compare mode is powerful and starts empty, which means it only works for
   someone who already knows who they want to compare. These are openers:
   sets that make a point on their own, shown while nothing is selected.
   Note the map has no Taiwan (it is absent from the World Bank country list
   the data is built from), so no preset can reference it. */
const CMP_PRESETS=[
  // the project's argument as two lines on one chart: both crossed 10% online
  // within three years of each other, then took 2 years and 13 to reach half
  {id:"poles",label:"Korea vs Mexico",set:["KOR","MEX"]},
  {id:"tigers",label:"Asian tigers",set:["KOR","SGP","MYS","THA"]},
  {id:"latam",label:"Latin America",set:["BRA","MEX","ARG","COL"]},
  {id:"giants",label:"The big four",set:["CHN","IND","USA","BRA"]},
  {id:"africa",label:"Sub-Saharan Africa",set:["ZAF","KEN","NGA","GHA"]}
];
// "your country vs its region" only exists when the time zone resolves to a
// country that has regional neighbours to compare against — built at click
// time so it follows whatever data is loaded.
function regionalSet(){
  const iso=guessIso();
  if(!iso)return null;
  const reg=REG[iso];
  if(!reg)return null;
  const pop=i=>{const s=MET.pop&&MET.pop[i];return s&&s.v?s.v[s.v.length-1]:0;};
  const peers=Object.keys(DATA)
    .filter(i=>i!==iso&&REG[i]===reg&&DATA[i].latest!=null)
    .sort((a,b)=>pop(b)-pop(a)).slice(0,3);
  return peers.length?{iso,set:[iso,...peers]}:null;
}
function applyCmpPreset(set){
  cmpSet=set.filter(i=>DATA[i]).slice(0,4);
  buildLabels();buildRank();redraw();paint(true);renderCompare();syncURL();
}
function renderCmpPresets(){
  const box=d3.select("#cmppresets");
  const show=appMode==="compare"&&cmpSet.length===0;
  box.style("display",show?null:"none");
  if(!show)return;
  const rs=regionalSet();
  const items=rs
    ?[{id:"mine",label:(DATA[rs.iso].name)+" vs its region",set:rs.set},...CMP_PRESETS]
    :CMP_PRESETS;
  box.selectAll("button").data(items,d=>d.id).join("button")
    .attr("class","cmppreset").attr("type","button")
    .text(d=>d.label)
    .on("click",(e,d)=>applyCmpPreset(d.set));
}
function toggleCmp(iso){
  const i=cmpSet.indexOf(iso);
  if(i>=0)cmpSet.splice(i,1);
  else{if(cmpSet.length>=4)return;cmpSet.push(iso);}
  buildLabels();buildRank();redraw();paint(true);renderCompare();syncURL();
}
function setAppMode(m){
  if(m===appMode)return;
  appMode=m;
  const compare=m==="compare";
  app.classed("cmp",compare);
  if(compare)closePanel();
  buildLabels();buildRank();redraw();paint(true);
  if(compare)renderCompare();
  updateTlPos();syncURL();
}
function renderCompare(){
  // chips
  const chips=d3.select("#cmpchips").selectAll("span.chip").data(cmpSet,d=>d);
  chips.exit().remove();
  const en=chips.enter().append("span").attr("class","chip");
  en.append("i").attr("class","cdot");en.append("b");
  en.append("button").attr("class","cxr").attr("aria-label","Remove")
    .text("×").on("click",(e,iso)=>{e.stopPropagation();toggleCmp(iso);});
  d3.select("#cmpchips").selectAll("span.chip")
    .each(function(iso,i){d3.select(this).select(".cdot").style("background",CMP_COLORS[i]);
      d3.select(this).select("b").text(DATA[iso]?DATA[iso].name:iso);});
  d3.select("#cmphint").style("display",cmpSet.length<2?null:"none");
  renderCmpPresets();
  // chart
  const svgC=d3.select("#cmpchart");svgC.selectAll("*").remove();
  if(!cmpSet.length){cmpX=null;d3.select("#cmpread").html("");return;}
  const seriesAll=cmpSet.map(cmpSeries),flat=seriesAll.flat();
  const base=(cmpMetric==="net"||cmpMetric==="bband")?100:1;
  const ymax=Math.max(base,...flat.map(p=>p.v));
  cmpX=d3.scaleLinear().domain([START,END]).range([CMPM.l,CMPW-CMPM.r]);
  cmpY=d3.scaleLinear().domain([0,ymax]).range([CMPH-CMPM.b,CMPM.t]);
  const yt=ymax>150?[0,100,200]:(ymax>100?[0,50,100,150]:(base===1?[0,ymax/2,ymax]:[0,50,100]));
  const gAx=svgC.append("g");
  yt.forEach(v=>{if(v>ymax)return;
    gAx.append("line").attr("x1",CMPM.l).attr("x2",CMPW-CMPM.r).attr("y1",cmpY(v)).attr("y2",cmpY(v)).attr("class","cpgrid");
    gAx.append("text").attr("x",CMPM.l-5).attr("y",cmpY(v)+3).attr("class","cpaxis").attr("text-anchor","end")
      .text(Math.round(v));});
  [1990,2005,2024].forEach(v=>gAx.append("text").attr("x",cmpX(v)).attr("y",CMPH-4).attr("class","cpaxis")
    .attr("text-anchor",v===START?"start":v===END?"end":"middle").text(v));
  svgC.append("line").attr("id","cmpcursor").attr("y1",CMPM.t).attr("y2",CMPH-CMPM.b)
    .attr("stroke","#17b8a6").attr("stroke-width",1).attr("stroke-dasharray","2 2").attr("display","none");
  const line=d3.line().x(p=>cmpX(p.yr)).y(p=>cmpY(p.v));
  seriesAll.forEach((s,i)=>{if(!s.length)return;
    svgC.append("path").attr("d",line(s)).attr("fill","none")
      .attr("stroke",CMP_COLORS[i]).attr("stroke-width",2).attr("stroke-linejoin","round");});
  svgC.append("line").attr("id","cmphover").attr("y1",CMPM.t).attr("y2",CMPH-CMPM.b)
    .attr("stroke","#5c6572").attr("stroke-width",1).attr("display","none");
  svgC.append("rect").attr("x",CMPM.l).attr("y",CMPM.t)
    .attr("width",CMPW-CMPM.l-CMPM.r).attr("height",CMPH-CMPM.t-CMPM.b)
    .attr("fill","transparent")
    .on("mousemove",function(ev){
      const yr=Math.max(START,Math.min(END,Math.round(cmpX.invert(d3.pointer(ev,this)[0]))));
      d3.select("#cmphover").attr("display",null).attr("x1",cmpX(yr)).attr("x2",cmpX(yr));
      d3.select("#cmpread").html(cmpReadoutHtml(yr));})
    .on("mouseleave",()=>{d3.select("#cmphover").attr("display","none");updateCmpCursor();});
  updateCmpCursor();
}
function cmpReadoutHtml(yr){
  const u=cmpUnit();
  const rows=cmpSet.map((iso,i)=>({iso,i,v:metValueAt(cmpMetric,iso,yr)}))
    .sort((a,b)=>(b.v==null?-1:b.v)-(a.v==null?-1:a.v));
  return `<b>${yr}</b> · `+rows.map(r=>
    `<span class="cr"><i style="background:${CMP_COLORS[r.i]}"></i>${DATA[r.iso].name} ${r.v!=null?r.v+u:"—"}</span>`).join(" · ");
}
function updateCmpCursor(){
  if(appMode!=="compare"||!cmpX||!cmpSet.length){return;}
  const yr=year!=null?year:END;
  d3.select("#cmpcursor").attr("display",year!=null?null:"none");
  if(year!=null)d3.select("#cmpcursor").attr("x1",cmpX(yr)).attr("x2",cmpX(yr));
  d3.select("#cmpread").html(cmpReadoutHtml(yr));
}
d3.selectAll("#modeswitch button").on("click",function(){
  const m=this.dataset.mode;
  if(m==="story"){enterStory();return;}   // story is a full takeover, not a persistent app mode
  if(m===appMode)return;
  d3.selectAll("#modeswitch button").classed("on",false);d3.select(this).classed("on",true);
  setAppMode(m);
});
d3.select("#cmpmetric").on("change",function(){cmpMetric=this.value;renderCompare();syncURL();});
d3.select("#cmpclear").on("click",()=>{cmpSet=[];buildLabels();buildRank();redraw();paint(true);renderCompare();syncURL();});

/* ── keyboard shortcuts ────────────────────────────────────────────────
   ←/→ step year · space play/pause · 1-9,0 pick layer · F/G/S switch view
   · Esc close panel. All routed through the real controls so behaviour and
   URL-sync stay identical to clicking. Ignored while typing in a field.    */
function stepYear(d){
  if(year==null){enterTimelapse();setYear(d>0?START:END,false);return;}
  pausePlay();setYear(Math.max(START,Math.min(END,year+d)),false);
}
function pickView(v){
  const b=document.querySelector(`#viewseg button[data-v="${v}"]`);
  if(b)b.click();
}
/* ── cmd+k country search ──────────────────────────────────────── */
const CMDK_ALL=Object.keys(DATA).map(iso=>({iso,name:DATA[iso].name})).sort((a,b)=>a.name.localeCompare(b.name));
const cmdkEl=document.getElementById("cmdk"),cmdkInput=document.getElementById("cmdkinput"),cmdkList=document.getElementById("cmdklist");
let cmdkSel=0,cmdkItems=[];
function openCmdk(){
  cmdkEl.classList.add("show");cmdkInput.value="";renderCmdk("");cmdkInput.focus();
}
function closeCmdk(){cmdkEl.classList.remove("show");}
function renderCmdk(q){
  const ql=q.trim().toLowerCase();
  cmdkItems=(ql?CMDK_ALL.filter(d=>d.name.toLowerCase().includes(ql)):CMDK_ALL).slice(0,40);
  cmdkSel=0;
  if(!cmdkItems.length){cmdkList.innerHTML='<div class="cmdkempty">No country matches</div>';return;}
  cmdkList.innerHTML=cmdkItems.map((d,i)=>
    `<div class="cmdkrow${i===0?" sel":""}" data-iso="${d.iso}"><span>${d.name}</span><span class="cr2">${d.iso}</span></div>`).join("");
}
function cmdkHighlight(){
  cmdkList.querySelectorAll(".cmdkrow").forEach((r,i)=>r.classList.toggle("sel",i===cmdkSel));
  const sel=cmdkList.children[cmdkSel];
  if(sel)sel.scrollIntoView({block:"nearest"});
}
function cmdkPick(iso){
  closeCmdk();
  if(appMode==="compare")toggleCmp(iso);else openPanel(iso);
}
cmdkInput.addEventListener("input",()=>renderCmdk(cmdkInput.value));
cmdkInput.addEventListener("keydown",e=>{
  if(e.key==="Escape"){e.preventDefault();closeCmdk();return;}
  if(e.key==="ArrowDown"){e.preventDefault();if(cmdkItems.length){cmdkSel=(cmdkSel+1)%cmdkItems.length;cmdkHighlight();}return;}
  if(e.key==="ArrowUp"){e.preventDefault();if(cmdkItems.length){cmdkSel=(cmdkSel-1+cmdkItems.length)%cmdkItems.length;cmdkHighlight();}return;}
  if(e.key==="Enter"){e.preventDefault();const d=cmdkItems[cmdkSel];if(d)cmdkPick(d.iso);return;}
});
cmdkList.addEventListener("click",e=>{
  const row=e.target.closest(".cmdkrow");
  if(row)cmdkPick(row.dataset.iso);
});
cmdkEl.addEventListener("mousedown",e=>{if(e.target===cmdkEl)closeCmdk();});

addEventListener("keydown",e=>{
  if((e.metaKey||e.ctrlKey)&&(e.key==="k"||e.key==="K")){e.preventDefault();openCmdk();return;}
  if(e.metaKey||e.ctrlKey||e.altKey)return;
  const t=e.target,tag=t&&t.tagName;
  if(tag==="INPUT"||tag==="SELECT"||tag==="TEXTAREA"||(t&&t.isContentEditable))return;
  switch(e.key){
    case "Escape":closePanel();return;
    case "ArrowLeft":e.preventDefault();stepYear(-1);return;
    case "ArrowRight":e.preventDefault();stepYear(1);return;
    case " ":case "Spacebar":e.preventDefault();
      if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
      document.getElementById("play").click();return;
    case "f":case "F":pickView("flat");return;
    case "g":case "G":pickView("globe");return;
    case "s":case "S":pickView("scatter");return;
    case "r":case "R":pickView("race");return;
  }
  if(/^[0-9]$/.test(e.key)&&view!=="scatter"){
    const idx=e.key==="0"?9:(+e.key-1);
    const btns=document.querySelectorAll("#layerseg button");
    if(btns[idx]){e.preventDefault();btns[idx].click();}
  }
});

/* ── boot: load geometry ───────────────────────────────────────── */
Promise.all([
  d3.json("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json"),
  d3.json("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json")
]).then(([t50,t110])=>{
  feats50=topojson.feature(t50,t50.objects.countries).features;
  feats110=topojson.feature(t110,t110.objects.countries).features;
  [feats50,feats110].forEach(fs=>fs.forEach(f=>f.__iso=N2I[String(f.id)]||N2I[String(+f.id)]||null));
  feats50.forEach(f=>{if(f.__iso&&!centroid[f.__iso])centroid[f.__iso]=d3.geoCentroid(f);});
  const dk=Object.keys(DOTS).filter(k=>DATA[k]);
  gDot.selectAll("circle").data(dk).join("circle").attr("class","dot").attr("r",4.2)
    .on("mousemove",(e,d)=>{enter(d);move(e);}).on("mouseleave",leave)
    .on("click",(e,d)=>openPanel(d));
  loaded=true;bindGeo();bindCables();gCab.style("display","none");fit();updateTlPos();
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(updateTlPos);
  // globe is the default view: kick off the spin and show the drag hint
  if(view==="globe"){setSpin(spinOn);
    d3.select("#hint").classed("show",true);setTimeout(()=>d3.select("#hint").classed("show",false),3200);}
  applyURLState();
  youAreStart(onbStart);
}).catch(()=>{d3.select("#app").append("div").style("position","absolute").style("top","50%")
   .style("left","0").style("width","100%").style("text-align","center").style("color","#9aa4b2")
   .html("Map geometry could not load (offline?). Data is intact — reconnect and reload.");});

/* ── chrome: clean mode, view, layer, threshold, highlights ────── */
d3.select("#cleanbtn").on("click",function(){
  const on=!app.classed("clean");app.classed("clean",on);
  this.textContent=on?"Show UI":"Hide UI";
});
// respect prefers-reduced-motion: the globe does not auto-spin on load for
// users who asked the OS to reduce motion (they can still drag to spin).
const REDUCE_MOTION=matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;
let autorotate=false,spinning=false,dragging=false,spinOn=!REDUCE_MOTION;
function setSpin(on){
  spinOn=on;
  // always the rotation glyph (never a media play/pause, so it can't be mistaken
  // for the timelapse button next to it); the accent ".on" state shows it's active
  d3.select("#spinbtn").classed("on",on)
    .attr("title",on?"Stop globe rotation":"Spin the globe");
  autorotate=on&&view==="globe";
  if(autorotate)startSpin();
}
const VIEW_LABELS={flat:"Flat map",globe:"3D globe",scatter:"Scatter",race:"Race"};
const VIEW_ORDER=["flat","globe","scatter","race"];
function stepView(d){
  const i=VIEW_ORDER.indexOf(view);
  pickView(VIEW_ORDER[(i+d+VIEW_ORDER.length)%VIEW_ORDER.length]);
}
d3.select("#vwprev").on("click",()=>stepView(-1));
d3.select("#vwnext").on("click",()=>stepView(1));
d3.selectAll("#viewseg button").on("click",function(){
  const v=this.dataset.v;if(v===view)return;
  d3.selectAll("#viewseg button").classed("on",false);d3.select(this).classed("on",true);
  d3.select("#vwcur").text(VIEW_LABELS[v]);
  view=v;
  const isScatter=view==="scatter",isRace=view==="race",isAlt=isScatter||isRace;
  app.classed("sc",isScatter).classed("rc",isRace);
  svg.style("display",isAlt?"none":null);
  scatterSvg.style("display",isScatter?null:"none");
  raceSvg.style("display",isRace?null:"none");
  d3.select("#datagrp").style("display",isScatter?"none":null);
  d3.select("#axisgrp").style("display",isScatter?"flex":"none");
  d3.select("#threshgrp").style("display",isAlt?"none":null);
  d3.select("#cablegrp").style("display",isAlt?"none":null);
  d3.select(".zoomctl").style("display",isAlt?"none":null);
  d3.select("#hirow").classed("dis",!isAlt&&layer!=="speed");
  d3.select("#hint").classed("show",false);
  if(!isAlt){bindGeo();}
  // before fit(): the scatter's bottom margin is measured off the right-hand
  // column, and this swaps in the taller region legend — measuring first
  // would size the plot against the legend it is replacing
  updateLegend();
  fit();resetZoom();
  updateTlPos();
  d3.select("#spinbtn").style("display",view==="globe"?null:"none");
  if(view==="globe"){d3.select("#hint").classed("show",true);setTimeout(()=>d3.select("#hint").classed("show",false),3200);
    setSpin(spinOn);}else{autorotate=false;}
  syncURL();
});
d3.select("#spinbtn").on("click",()=>setSpin(!spinOn));
function startSpin(){if(spinning)return;spinning=true;let last=0;
  function tick(t){if(!autorotate||view!=="globe"){spinning=false;return;}
    if(last){const r=projGlobe.rotate();projGlobe.rotate([r[0]+(t-last)*0.010,r[1]]);redraw();}
    last=t;requestAnimationFrame(tick);}requestAnimationFrame(tick);}
// true only when the pointer is inside the globe disc, so grabbing the empty
// space around it does nothing (accounts for the current zoom transform)
function onGlobeSphere(ev){
  if(view!=="globe")return false;
  const [sx,sy]=d3.pointer(ev,svg.node()),t=d3.zoomTransform(svg.node());
  const c=projGlobe.translate();
  return Math.hypot((sx-t.x)/t.k-c[0],(sy-t.y)/t.k-c[1])<=projGlobe.scale();
}
const drag=d3.drag()
  .filter(ev=>!ev.button&&onGlobeSphere(ev))
  .on("start",()=>{if(view!=="globe")return;dragging=true;autorotate=false;svg.classed("grab",true);
     if(storySpring){storySpring.stop();storySpring=null;}})
  .on("drag",(ev)=>{if(view!=="globe")return;const r=projGlobe.rotate();
     if(storyOn){
       // story mode: only a gentle, clamped nudge around the framed country
       const k=.12/zoomK,f=storyFocusRot||r;
       const lon=clampDelta(r[0]+ev.dx*k,f[0],ST_ROT_LIMIT);
       const lat=clampDelta(Math.max(-89,Math.min(89,r[1]-ev.dy*k)),f[1],ST_ROT_LIMIT);
       projGlobe.rotate([lon,lat]);redraw();return;
     }
     const k=.26/zoomK;
     let ph=Math.max(-89,Math.min(89,r[1]-ev.dy*k));projGlobe.rotate([r[0]+ev.dx*k,ph]);redraw();})
  .on("end",()=>{dragging=false;svg.classed("grab",false);
     if(storyOn){springToFocus();return;}
     if(view==="globe"&&spinOn){autorotate=true;startSpin();}});
svg.call(drag);
// keep an angle within ±lim degrees of a centre, across the 360° wrap
function clampDelta(v,c,lim){let d=((v-c+540)%360)-180;d=Math.max(-lim,Math.min(lim,d));return c+d;}
// ease the globe back to the framed country after a story-mode nudge
function springToFocus(){
  if(!storyOn||!storyFocusRot)return;
  const r0=projGlobe.rotate(),r1=storyFocusRot,i=d3.interpolate(r0,r1);
  if(storySpring)storySpring.stop();
  storySpring=d3.timer((t)=>{const u=Math.min(1,t/520);projGlobe.rotate(i(d3.easeCubicOut(u)));redraw();
    if(u>=1){storySpring.stop();storySpring=null;}});
}

/* ── zoom: wheel/pinch always; drag-to-pan only on the flat map so the
   globe's own rotate-drag keeps the pointer ─────────────────────── */
let zoomK=1;
const zoomBeh=d3.zoom().scaleExtent([1,8])
  .filter((ev)=>{
    if(storyOn)return false;              // story mode keeps its framed zoom locked
    if(ev.type==="wheel")return true;
    if(ev.button)return false;
    if(ev.type==="touchstart")return ev.touches.length>1||view==="flat";
    return view==="flat";
  })
  .on("zoom",(ev)=>{viewport.attr("transform",ev.transform);zoomK=ev.transform.k;});
// lock pan to the map's own bounds: at 100% zoom there is zero slack, so panning
// in then zooming back out always resolves to exactly the original framing
function syncZoomExtent(){zoomBeh.extent([[0,0],[W,H]]).translateExtent([[0,0],[W,H]]);}
syncZoomExtent();
svg.call(zoomBeh).on("dblclick.zoom",null);
function resetZoom(){svg.transition().duration(300).call(zoomBeh.transform,d3.zoomIdentity);}
d3.selectAll("#layerseg button").on("click",function(){
  const l=this.dataset.l;if(l===layer)return;
  d3.selectAll("#layerseg button").classed("on",false);d3.select(this).classed("on",true);
  layer=l;
  const speedOn=layer==="speed",altView=view==="scatter"||view==="race";
  // dim rather than hide, so the panel never changes size on layer switch
  d3.select("#threshgrp").classed("dis",!speedOn);
  d3.select("#hirow").classed("dis",!speedOn&&!altView);
  if(!speedOn&&highlight&&!altView){highlight=null;d3.selectAll(".btn[data-h]").classed("on",false);}
  const FOOT={
    speed:"Source: Our World in Data / ITU (2025)<br/>Fixed borders · colour = adoption speed",
    price:"Source: Cable.co.uk mobile data pricing (2023)<br/>Fixed borders · brighter = cheaper 1GB",
    mbps:"Source: Ookla Speedtest Global Index (2026)<br/>Fixed borders · median mobile download",
    gender:"Source: World Bank / ITU (2025)<br/>Fixed borders · women online per man online",
    shut:"Source: Access Now #KeepItOn STOP (2016–2024)<br/>Fixed borders · cumulative recorded shutdowns",
    fotn:"Source: Freedom House, Freedom on the Net (2025)<br/>Fixed borders · 72 countries assessed",
    ixp:"Source: PeeringDB (2026)<br/>Fixed borders · active internet exchanges per country",
    ipv6:"Source: Google (2026)<br/>Fixed borders · native IPv6 traffic, current snapshot",
    mom:"Derived from OWID/ITU % online<br/>Fixed borders · points gained in the shown year",
    lfr:"Derived from ITU mobile & fixed-broadband subs<br/>Fixed borders · mobile subs per wired sub"};
  d3.select(".foot").html(FOOT[layer]||
    "Source: OWID/ITU · World Bank (2025)<br/>Fixed borders · latest value where series ends");
  buildLabels();buildRank();redraw();paint(true);updateTlPos();
  syncURL();
});
d3.selectAll("#thresh button").on("click",function(){
  d3.selectAll("#thresh button").classed("on",false);d3.select(this).classed("on",true);
  mode=this.dataset.m;d3.select("#ythr").text(mode==="g50"?"50":"40");
  buildLabels();buildRank();redraw();paint(true);
  if(year!=null)setYear(year,false);
  if(panelIso)renderPanel();syncURL();});
d3.selectAll(".btn[data-h]").on("click",function(){
  const h=this.dataset.h;highlight=(highlight===h)?null:h;
  d3.selectAll(".btn[data-h]").classed("on",false);if(highlight)d3.select(this).classed("on",true);
  if(year!=null)exitTimelapse();
  buildLabels();buildRank();redraw();paint(true);syncURL();});
d3.select("#reset").on("click",()=>{highlight=null;exitTimelapse();closePanel();resetZoom();
  d3.selectAll(".btn[data-h]").classed("on",false);
  buildLabels();buildRank();redraw();paint(true);syncURL();});
addEventListener("resize",()=>{if(loaded)fit();resetZoom();updateTlPos();
  // the panel chart is sized from its container, which just changed
  if(panelIso)renderPanel();
  if(appMode==="compare")renderCompare();});

/* ── shareable URL state ──────────────────────────────────────────────
   every meaningful control writes itself into the query string, and the
   query string is replayed on load — so any interesting view is a link.
   only non-default values are written, keeping short URLs short.
   params: v=view l=layer m=race h=highlight cab=cables
           ax/ay=scatter axes y=year c=country panel                     */
// mirror the `.on` selected/toggled state into aria-pressed for every
// segmented and toggle control, so screen readers announce the active choice.
function reflectAria(){
  document.querySelectorAll("#modeswitch button,#viewseg button,#layerseg button,#thresh button,.btn[data-h],#cablesbtn,#spinbtn")
    .forEach(b=>b.setAttribute("aria-pressed",b.classList.contains("on")?"true":"false"));
  const play=document.getElementById("play");
  if(play)play.setAttribute("aria-pressed",playing?"true":"false");
}
let _urlTimer=null;
function syncURL(){
  reflectAria();
  clearTimeout(_urlTimer);
  _urlTimer=setTimeout(()=>{
    const p=new URLSearchParams();
    if(view!=="globe")p.set("v",view);
    if(layer!=="speed")p.set("l",layer);
    if(mode!=="g50")p.set("m",mode);
    if(highlight)p.set("h",highlight);
    if(cablesOn)p.set("cab","1");
    if(view==="scatter"){
      if(scX!=="gdp")p.set("ax",scX);
      if(scY!=="net")p.set("ay",scY);
    }
    if(year!=null)p.set("y",year);
    if(appMode!=="explore")p.set("mode",appMode);
    if(appMode==="compare"){
      if(cmpSet.length)p.set("c",cmpSet.join(","));
      if(cmpMetric!=="net")p.set("cm",cmpMetric);
    }else if(panelIso)p.set("c",panelIso);
    const qs=p.toString();
    history.replaceState(null,"",qs?"?"+qs:location.pathname);
  },250);
}
// replay ?params once on boot — runs after geometry is ready and every
// control handler is bound, so it just drives the real handlers.
function applyURLState(){
  const p=new URLSearchParams(location.search);
  const ax=p.get("ax"),ay=p.get("ay");
  if(ax&&AXES[ax]){scX=ax;d3.select("#xaxis").property("value",ax);}
  if(ay&&AXES[ay]){scY=ay;d3.select("#yaxis").property("value",ay);}
  const seg=(sel,attr,val)=>{if(!val)return;
    const b=document.querySelector(`${sel} button[data-${attr}="${val}"]`);
    if(b&&!b.classList.contains("on"))b.click();};
  seg("#layerseg","l",p.get("l"));
  seg("#thresh","m",p.get("m"));
  const h=p.get("h");
  if(h){const hb=document.querySelector(`.btn[data-h="${h}"]`);
    if(hb&&!hb.classList.contains("on"))hb.click();}
  if(p.get("cab")==="1"){const cb=document.getElementById("cablesbtn");
    if(cb&&!cb.classList.contains("on"))cb.click();}
  seg("#viewseg","v",p.get("v"));   // last: scatter/flat chrome reads the layer set above
  const yq=+p.get("y");
  if(yq>=START&&yq<=END){enterTimelapse();setYear(yq,false);pausePlay();}
  if(p.get("mode")==="compare"){
    const cm=p.get("cm");
    if(cm&&["net","mobile","bband"].includes(cm)){cmpMetric=cm;d3.select("#cmpmetric").property("value",cm);}
    cmpSet=(p.get("c")||"").split(",").filter(x=>DATA[x]).slice(0,4);
    const mb=document.querySelector('#modeswitch button[data-mode="compare"]');
    if(mb)mb.click();
  }else{
    const c=p.get("c");
    if(c&&DATA[c])openPanel(c);
  }
  syncURL();
}

/* ── first-visit onboarding tour ──────────────────────────────────────
   a short coach-mark walkthrough of the key controls, shown once per
   browser (localStorage flag) and skipped for anyone arriving via a
   shared/deep link — they already have specific state in mind.       */
const ONB_KEY="oiv_onboarded";
const ONB_STEPS=[
  {sel:null,       text:"Drag to spin the globe. Scroll or pinch to zoom in on a region."},
  {sel:"#play",    text:"Press play to watch 30 years of adoption unfold, year by year."},
  {sel:"#layerseg",text:"Switch data layers — adoption speed, mobile, broadband, price per GB, IPv6 and more."},
  {sel:"#viewnav", text:"Cycle views: flat map, 3D globe, scatter plot, bar-chart race."},
  {sel:".foot",    text:"Press ⌘K (Ctrl+K) any time to jump straight to a country."}
];
let onbStep=0;
function onbClearHi(){document.querySelectorAll(".onb-hi").forEach(el=>el.classList.remove("onb-hi"));}
function onbPlace(){
  const s=ONB_STEPS[onbStep];
  document.getElementById("onbtxt").textContent=s.text;
  document.getElementById("onbdots").innerHTML=
    ONB_STEPS.map((_,i)=>`<span class="onbdot${i===onbStep?" on":""}"></span>`).join("");
  document.getElementById("onbnext").textContent=
    onbStep===ONB_STEPS.length-1?"Got it":"Next";
  onbClearHi();
  const card=document.getElementById("onbcard");
  const t=s.sel?document.querySelector(s.sel):null;
  if(t){
    t.classList.add("onb-hi");
    const r=t.getBoundingClientRect(),cw=320,pad=14;
    const left=Math.max(pad,Math.min(innerWidth-cw-pad,r.left+r.width/2-cw/2));
    let top=r.bottom+16;
    if(top+140>innerHeight)top=Math.max(pad,r.top-140-16);
    card.style.left=left+"px";card.style.top=top+"px";
    card.style.transform="";
  }else{
    card.style.left="50%";card.style.top="50%";
    card.style.transform="translate(-50%,-50%)";
  }
}
function onbNext(){
  onbStep++;
  if(onbStep>=ONB_STEPS.length){onbEnd();return;}
  onbPlace();
}
function onbEnd(){
  onbClearHi();
  document.getElementById("onb").style.display="none";
  localStorage.setItem(ONB_KEY,"1");
}
function onbStart(){
  if(localStorage.getItem(ONB_KEY)||location.search)return;
  onbStep=0;
  document.getElementById("onb").style.display="block";
  onbPlace();
}
document.getElementById("onbnext").addEventListener("click",onbNext);
document.getElementById("onbskip").addEventListener("click",onbEnd);

/* ── "your country": the first-visit entry point ──────────────────────
   the app opens on a spinning globe and thirteen controls, with nothing
   tying the visitor to any of it. So name their own country and state its
   one headline number.

   The country is inferred from the browser's IANA time zone (data/tz.js):
   no permission prompt, no geolocation API, no network call, nothing sent
   anywhere. An unlisted zone yields nothing and the prompt stays hidden —
   silence is the correct failure, a wrong country is not.

   Suppressed for anyone arriving on a deep link, exactly as the tour is:
   they already have specific state in mind.                            */
const YA_KEY="oiv_youare";
function guessIso(){
  try{
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const iso=tz&&(window.TZ_ISO||{})[tz];
    return iso&&DATA[iso]?iso:null;
  }catch(e){return null;}
}
function youAreCopy(iso){
  const d=DATA[iso],tgt=mode==="g50"?50:40,g=gapOf(d),yc=ycOf(d);
  if(g!=null)return `<b>${d.name}</b> took <b class="yan">${g} year${g===1?"":"s"}</b> `
    +`to climb from 10% to ${tgt}% of people online — crossing ${tgt}% in ${yc}.`;
  if(d.y10!=null)return `<b>${d.name}</b> crossed 10% online in <b class="yan">${d.y10}</b> `
    +`and still has not reached ${tgt}%.`;
  return `<b>${d.name}</b> has never reached 10% of its people online.`;
}
// `then` runs the onboarding tour; taking the offer counts as the tour's
// first step, so accepting replaces it rather than stacking on top of it.
function youAreStart(then){
  const iso=(location.search||localStorage.getItem(YA_KEY))?null:guessIso();
  if(!iso){then();return;}
  const el=d3.select("#youare");
  d3.select("#yatxt").html(youAreCopy(iso));
  el.classed("show",true);
  const close=took=>{
    localStorage.setItem(YA_KEY,"1");
    el.classed("show",false);
    if(took){localStorage.setItem(ONB_KEY,"1");openPanel(iso);}
    else then();
  };
  d3.select("#yago").on("click",()=>close(true));
  d3.select("#yano").on("click",()=>close(false));
}
addEventListener("resize",()=>{if(document.getElementById("onb").style.display==="block")onbPlace();});
addEventListener("keydown",ev=>{
  if(ev.key==="Escape"&&document.getElementById("onb").style.display==="block")onbEnd();
});

/* ── story mode ───────────────────────────────────────────────────────
   a cinematic takeover: the whole UI slides up and away while the globe
   drops to sit low on screen as a horizon. the viewer picks one of three
   countries with rich histories, the globe rotates to centre it, then a
   year-by-year timelapse plays out the country's climb online with its
   milestones as captions. built on the existing globe + valueAt + EVENTS
   machinery — no new data.                                             */
let storyOn=false,storyIso=null,storyYear=START,storyTimer=null,storyLastCap="",storyPaused=false;
let storyFocusRot=null,storySpring=null;   // focus rotation + spring-back timer
const ST_ROT_LIMIT=14;                      // max degrees the reader may nudge the globe
let storyCities=[];                         // city pins that persist for the rest of the run
// drop a city marker that stays on the globe until the story ends
function addStoryCity(name,at){
  if(!name||!at||storyCities.some(c=>c.name===name))return;
  storyCities.push({name,at});positionStoryCities();
}
function clearStoryCities(){storyCities=[];if(gCity)gCity.selectAll("*").remove();}
// place / update the persistent city pins on every redraw so they ride the globe
function positionStoryCities(){
  if(!gCity)return;
  const g=gCity.selectAll("g.stcity").data(storyCities,d=>d.name);
  g.exit().remove();
  const en=g.enter().append("g").attr("class","stcity");
  en.append("circle").attr("class","stcity-ping").attr("r",4);   // one-shot ring on arrival
  en.append("line").attr("class","stcity-lead").attr("x1",0).attr("y1",0).attr("display","none");
  en.append("circle").attr("class","stcity-halo").attr("r",7);
  en.append("circle").attr("class","stcity-dot").attr("r",3);
  en.append("text").attr("class","stcity-lbl").attr("x",8).attr("y",4).text(d=>d.name);
  // position each pin, collecting the visible ones so labels can be de-cluttered
  const vis=[];
  gCity.selectAll("g.stcity").each(function(d){
    const p=proj(d.at),on=onFront(d.at)&&p;
    const g=d3.select(this);
    g.attr("transform",on?`translate(${p[0]},${p[1]})`:null).attr("display",on?null:"none");
    if(on)vis.push({node:this,x:p[0],y:p[1]});
  });
  // fan overlapping labels downward so clustered cities stay readable
  vis.sort((a,b)=>a.y-b.y);
  let lastY=-1e9;
  for(const v of vis){
    let dy=4;                                   // default text baseline offset
    if(v.y+dy-lastY<15)dy=lastY-v.y+15;         // stack below the previous label
    lastY=v.y+dy;
    const sel=d3.select(v.node);
    sel.select("text.stcity-lbl").attr("y",dy);
    // draw a leader line tying a displaced label back to its dot
    sel.select("line.stcity-lead")
       .attr("display",dy>10?null:"none").attr("x2",6).attr("y2",dy-4);
  }
}
let stPrevView="globe",stPrevSpin=false,projAnim=null,stIconTimer=null;
// framing: horizon = whole globe low on screen; focus = zoomed onto the chosen country
const ST_HZ_S=0.72,ST_HZ_Y=1.16;
const STORY_PANE=0.46;                     // left globe pane share (keep in sync with .storyglobe flex)
// frame the chosen nation into the left globe pane, clear of the dossier
function stFocusView(){
  const side=W>760;                        // wide → globe left / dossier right; narrow → globe on top
  const availW=side?W*STORY_PANE:W;
  const availH=side?H:H*0.42;              // narrow: globe sits in the top ~38vh band
  return {s:Math.min(availW,availH)*(side?0.94:0.9),
          tr:[side?availW/2:W/2, side?H*0.52:availH*0.5]};
}
const EX=window.EXTRAS||{};
const STORY_PICKS=[
  {iso:"USA",flag:"🇺🇸",tag:"Where it began",hook:"Where the internet was born — from ARPANET to the dot-com boom and the smartphone age."},
  {iso:"CHN",flag:"🇨🇳",tag:"World's largest",hook:"A billion people online, on its own terms — a walled garden that became the world's largest."},
  {iso:"KOR",flag:"🇰🇷",tag:"Fastest sprint",hook:"The fastest sprint to half online ever recorded — from wired to world-leading in a decade."},
  // Mexico is here as Korea's counterweight: the two crossed 10% online within
  // three years of each other and then diverged by eleven. Read side by side
  // they are the whole argument of this project.
  {iso:"MEX",flag:"🇲🇽",tag:"The long stall",hook:"Connected an elite early, then took thirteen years to bring the rest of the country online."},
  {iso:"IND",flag:"🇮🇳",tag:"Elite first",hook:"The world's software back office decades before most Indians were online — then data got almost free."},
  {iso:"BRA",flag:"🇧🇷",tag:"Social from the start",hook:"Took to social networks earlier and harder than almost anywhere, and wrote the net's rules into law."},
  {iso:"EST",flag:"🇪🇪",tag:"The digital state",hook:"Put the state itself online — schools, taxes, elections, even residency for people who never arrive."},
  {iso:"KEN",flag:"🇰🇪",tag:"Banked by phone",hook:"Reached people through the handset rather than the wire, and built a tech economy on it."}
];
const STORY_PICK={};STORY_PICKS.forEach(p=>STORY_PICK[p.iso]=p);
const STORY_SEC=document.getElementById("story");

function fitStoryGlobe(){
  proj=projGlobe;
  const s=Math.min(W,H)*0.72;
  projGlobe.scale(s).translate([W/2,H*1.16]).clipAngle(90);
  sphere.attr("fill","url(#ocean)");svg.classed("globe",true);
  path=d3.geoPath(proj);syncZoomExtent();redraw();paint(false);
}
// tween the orthographic projection (scale/translate/rotate) for smooth moves
function tweenProj(toScale,toTr,toRot,dur,done){
  if(projAnim){projAnim.stop();projAnim=null;}
  const s0=projGlobe.scale(),t0=projGlobe.translate(),r0=projGlobe.rotate();
  const iS=d3.interpolate(s0,toScale),iT=d3.interpolate(t0,toTr),iR=d3.interpolate(r0,toRot);
  projAnim=d3.timer(el=>{
    const k=Math.min(1,el/dur),e=d3.easeCubicInOut(k);
    projGlobe.scale(iS(e)).translate(iT(e)).rotate(iR(e));
    proj=projGlobe;path=d3.geoPath(proj);redraw();
    if(k>=1){projAnim.stop();projAnim=null;if(done)done();}
  });
}
function buildStoryCards(){
  const box=document.getElementById("storycards");
  box.innerHTML=STORY_PICKS.map((p,i)=>{
    const nm=DATA[p.iso]?DATA[p.iso].name:p.iso;
    // stagger the rise animation off the index — nth-child rules only covered
    // the original three and left every later card arriving at once
    return `<button class="storycard" data-iso="${p.iso}" style="animation-delay:${(i*0.06).toFixed(2)}s">
      <div class="scflag">${p.flag}</div><b>${nm}</b>
      <div class="sctag">${p.tag}</div>
      <div class="sch">${p.hook}</div></button>`;}).join("");
  box.querySelectorAll(".storycard").forEach(b=>
    b.addEventListener("click",()=>chooseStory(b.dataset.iso)));
}
function showChooser(){
  clearTimeout(storyTimer);storyIso=null;hideStoryIcon();
  document.getElementById("storyplay").style.display="none";
  document.getElementById("storypick").style.display="";
  buildStoryCards();                       // re-render to replay the rise animation
  // ease back out to the neutral, whole-globe horizon
  tweenProj(Math.min(W,H)*ST_HZ_S,[W/2,H*ST_HZ_Y],[-12,-18],900);
}
function enterStory(){
  if(storyOn)return;
  stPrevView=view;stPrevSpin=spinOn;
  if(appMode!=="explore")                  // compare dimming would fight the timelapse
    document.querySelector('#modeswitch button[data-mode="explore"]').click();
  highlight=null;d3.selectAll(".btn[data-h]").classed("on",false);
  setSpin(false);
  if(view!=="globe")pickView("globe");     // normal globe fit first, then we drop to horizon
  storyOn=true;year=null;
  app.classed("storymode",true);
  STORY_SEC.setAttribute("aria-hidden","false");
  showChooser();
  const s=Math.min(W,H)*0.72;
  tweenProj(s,[W/2,H*1.16],projGlobe.rotate(),950);  // globe slides down to the horizon
}
// pick an emoji for a milestone from keywords in its title/description
function storyIcon(ev){
  const s=((ev.t||"")+" "+(ev.d||"")).toLowerCase();
  const map=[
    [/mobile|smartphone|iphone|android|handset|\b3g\b|\b4g\b|\b5g\b|\bphone/,"📱"],
    [/social|facebook|twitter|youtube|instagram|tiktok|whatsapp|myspace/,"💬"],
    [/censor|blocked|\bban\b|banned|firewall|shut ?down|blackout|outage|throttl|great wall/,"🚫"],
    [/satellite|starlink|space/,"🛰️"],
    [/cable|fibre|fiber|broadband|submarine|backbone|undersea|landing/,"🔌"],
    [/wireless|wi-?fi|hotspot/,"📶"],
    [/browser|mosaic|netscape|\bweb\b|website|www|http/,"🌐"],
    [/google|search|yahoo/,"🔍"],
    [/video|stream|netflix|broadcast/,"🎬"],
    [/commerc|shop|e-?commerce|amazon|banner ad|dot-?com|market/,"🛒"],
    [/50%|half|crosses|reach|majority|milestone|passes/,"🏁"],
    [/found|launch|open|first|born|debut/,"🚀"]
  ];
  for(const [re,em] of map) if(re.test(s)) return em;
  return "✨";
}
function showStoryIcon(ev,iso){
  const el=document.getElementById("sticon");
  if(!el||!ev)return;
  el.innerHTML=`<div class="stemoji">${storyIcon(ev)}</div><div class="stcard">`+
    `<div class="sttitle">${ev.t}</div>`+(ev.d?`<div class="stdesc">${ev.d}</div>`:"")+`</div>`;
  const fv=stFocusView();let x=fv.tr[0],y=fv.tr[1];   // default: over the focused nation
  const p=(typeof proj==="function")&&proj(labelPt(iso));
  if(p&&isFinite(p[0])&&isFinite(p[1])){x=p[0];y=p[1];}
  el.style.left=x+"px";el.style.top=(y-56)+"px";
  el.classList.remove("pop");void el.offsetWidth;  // restart the pop animation
  el.classList.add("pop");
  clearTimeout(stIconTimer);
  stIconTimer=setTimeout(()=>hideStoryIcon(),4400);
}
function hideStoryIcon(){
  const el=document.getElementById("sticon");
  if(el){el.classList.remove("pop");el.style.left="-9999px";}
  clearTimeout(stIconTimer);
}
function exitStory(){
  if(!storyOn)return;
  storyOn=false;clearTimeout(storyTimer);storyIso=null;hideStoryIcon();
  storyFocusRot=null;if(storySpring){storySpring.stop();storySpring=null;}
  clearStoryCities();
  if(projAnim){projAnim.stop();projAnim=null;}
  app.classed("storymode",false);
  STORY_SEC.setAttribute("aria-hidden","true");
  year=null;slider.value=START;
  if(stPrevView!=="globe")pickView(stPrevView);else fit();
  setSpin(stPrevSpin);
}
/* ── dossier growth chart ─────────────────────────────────────────────
   a small line chart inside the panel: the country's climb online, the
   world average as a faint dashed reference, dots on milestone years, and
   a moving marker that tracks the playhead. drawn in pixel space (the svg
   is preserveAspectRatio="none") so circles stay round and strokes even. */
let DOS_CW=360,DOS_CH=94,WORLD_AVG=null;
function worldAvgSeries(){
  if(WORLD_AVG)return WORLD_AVG;
  WORLD_AVG=[];
  for(let y=START;y<=END;y++){let s=0,n=0;
    for(const k in DATA){const v=valueAt(k,y);if(v!=null){s+=v;n++;}}
    WORLD_AVG.push(n?s/n:0);}
  return WORLD_AVG;
}
function dcX(y){return (y-START)/(END-START)*DOS_CW;}
function dcY(pct){return DOS_CH-Math.max(0,Math.min(100,pct))/100*DOS_CH;}
function dcPath(pts){return pts.map((p,i)=>(i?"L":"M")+dcX(p.y).toFixed(1)+" "+dcY(p.pct).toFixed(1)).join("");}
function buildDossierChart(iso){
  const svg=document.getElementById("doschart");
  const r=svg.getBoundingClientRect();
  DOS_CW=r.width||360;DOS_CH=r.height||94;
  svg.setAttribute("viewBox",`0 0 ${DOS_CW} ${DOS_CH}`);
  const avg=worldAvgSeries().map((v,i)=>({y:START+i,pct:v}));
  const cty=[];for(let y=START;y<=END;y++){const v=valueAt(iso,y);if(v!=null)cty.push({y,pct:v});}
  const ms=EVENTS.filter(e=>e.y>=START&&e.y<=END&&e.iso&&e.iso.includes(iso));
  let h=`<path class="dc-avg" d="${dcPath(avg)}"/><path class="dc-line" d="${dcPath(cty)}"/>`;
  ms.forEach(e=>{const v=valueAt(iso,e.y);if(v!=null)
    h+=`<circle class="dc-ms" data-y="${e.y}" cx="${dcX(e.y).toFixed(1)}" cy="${dcY(v).toFixed(1)}" r="3"/>`;});
  const y0=dcY(0);
  h+=`<circle class="dc-dot-halo" id="dcdothalo" r="6" cx="0" cy="${y0}"/>`+
     `<circle class="dc-dot" id="dcdot" r="3.4" cx="0" cy="${y0}"/>`;
  svg.innerHTML=h;
}
function updateDossierChart(iso,y,pct){
  const cx=dcX(y),cy=dcY(pct==null?0:pct);
  const dot=document.getElementById("dcdot"),halo=document.getElementById("dcdothalo");
  if(dot){dot.setAttribute("cx",cx.toFixed(1));dot.setAttribute("cy",cy.toFixed(1));}
  if(halo){halo.setAttribute("cx",cx.toFixed(1));halo.setAttribute("cy",cy.toFixed(1));}
  document.querySelectorAll("#doschart .dc-ms").forEach(c=>
    c.classList.toggle("hit",+c.dataset.y<=y));
  document.getElementById("doschartnow").textContent=y;
}
// four headline stats for the chosen country, latest available values
function buildDossierStats(iso){
  const d=DATA[iso],out=[];
  if(d&&d.peak!=null)out.push({k:"Peak online",v:Math.round(d.peak)+"%"});
  out.push({k:"Reached 50%",v:(d&&d.reached50)?d.y50:"not yet"});
  ["mobile","mbps","price","ipv6","fotn"].forEach(kind=>{
    if(out.length>=4)return;
    const v=metValueAt(kind,iso,END);
    if(v!=null)out.push({k:AXES[kind].short,v:AXES[kind].fmt(v)});
  });
  const box=document.getElementById("dosstats");
  box.innerHTML=out.slice(0,4).map(s=>
    `<div class="doschip"><div class="dcv">${s.v}</div><div class="dck">${s.k}</div></div>`).join("");
  requestAnimationFrame(()=>box.querySelectorAll(".doschip").forEach((c,i)=>
    setTimeout(()=>c.classList.add("show"),90*i)));
}
function chooseStory(iso){
  if(!DATA[iso])return;
  storyIso=iso;
  document.getElementById("storypick").style.display="none";
  document.getElementById("storyplay").style.display="";
  const pk=STORY_PICK[iso]||{};
  document.getElementById("dosflag").textContent=pk.flag||"";
  document.getElementById("spname").textContent=DATA[iso].name;
  document.getElementById("dosregion").textContent=REG[iso]||"";
  const tag=document.getElementById("dostag");
  tag.textContent=pk.tag||"";tag.classList.toggle("show",!!pk.tag);
  document.getElementById("spreplay").textContent="Replay";
  buildDossierChart(iso);
  buildDossierStats(iso);
  const ll=labelPt(iso);                   // [lon,lat] centroid → zoom in and centre it
  hideStoryIcon();
  const fv=stFocusView();
  storyFocusRot=[-ll[0],-ll[1]];           // remember the framing so drag can spring back
  tweenProj(fv.s,fv.tr,[-ll[0],-ll[1]],1100,()=>startStoryPlay());
}
function startStoryPlay(){
  storyYear=START;storyLastCap="";storyPaused=false;
  const pb=document.getElementById("sppause");pb.textContent="❚❚ Pause";pb.disabled=false;
  document.getElementById("dosfeed").innerHTML="";
  clearStoryCities();
  storyTick();
}
// pause / resume the year-by-year playback (button or spacebar)
function toggleStoryPause(){
  if(!storyOn||storyIso==null||storyYear>END)return;
  storyPaused=!storyPaused;
  const pb=document.getElementById("sppause");
  if(storyPaused){clearTimeout(storyTimer);pb.textContent="▶ Resume";}
  else{pb.textContent="❚❚ Pause";storyTick();}
}
// split a year's events into the two lanes: shared World vs this nation's own
function storyEventsFor(iso,y){
  const yr=EVENTS.filter(e=>e.y===y);
  return {world:yr.find(e=>!e.iso)||null,
          nation:yr.find(e=>e.iso&&e.iso.includes(iso))||null};
}
function tlCard(ev){
  if(!ev)return "";
  const cty=ev.city?`<span class="cty">📍 ${ev.city}</span>`:"";
  return `<div class="tl-card"><span class="de">${storyIcon(ev)}</span>`+
         `<h5>${ev.t}</h5><p>${ev.d}</p>${cty}</div>`;
}
// prepend one aligned timeline row (World left, year spine, Nation right)
function pushTimeline(y,world,nation){
  const feed=document.getElementById("dosfeed");
  // if the reader has scrolled down to browse past years, don't yank them
  // back to the top — only auto-follow when they're already at the top
  const atTop=feed.scrollTop<=8;
  const h0=feed.scrollHeight;
  feed.insertAdjacentHTML("afterbegin",
    `<div class="tl-row"><div class="tl-side world">${tlCard(world)}</div>`+
    `<div class="tl-spine"><span class="tl-year">${y}</span></div>`+
    `<div class="tl-side nat">${tlCard(nation)}</div></div>`);
  if(atTop){feed.scrollTop=0;}                 // keep the freshly-added row in view
  else{feed.scrollTop+=feed.scrollHeight-h0;}  // compensate so the view stays put
  while(feed.children.length>16)feed.removeChild(feed.lastChild);
}
function storyTick(){
  if(!storyOn||storyIso==null||storyPaused)return;
  if(storyYear>END){storyEnd();return;}
  const y=storyYear,iso=storyIso;
  year=y;slider.value=y;paint(true);
  const pct=valueAt(iso,y);
  document.getElementById("spyear").textContent=y;
  document.getElementById("dospctv").textContent=pct==null?"–":(pct<10?fmt1(pct):Math.round(pct));
  updateDossierChart(iso,y,pct);
  const {world,nation}=storyEventsFor(iso,y);
  const ev=nation||world;
  if(ev){storyLastCap=`<b>${ev.t}.</b> ${ev.d}`;
    pushTimeline(y,world,nation);pulseCountries([iso]);
    if(nation&&nation.city&&nation.at)addStoryCity(nation.city,nation.at);}
  storyYear++;
  storyTimer=setTimeout(storyTick, ev?2300:780);
}
function storyEnd(){
  clearTimeout(storyTimer);storyPaused=false;
  const pb=document.getElementById("sppause");pb.textContent="❚❚ Pause";pb.disabled=true;
  document.getElementById("spreplay").textContent="Replay";
  const d=DATA[storyIso];
  updateDossierChart(storyIso,END,valueAt(storyIso,END));
  if(d&&d.reached50)
    pushTimeline(d.y50,null,{y:d.y50,t:`${d.name} crossed 50% online`,
              d:`Half the country was online by ${d.y50}.`});
}
document.getElementById("storyx").addEventListener("click",exitStory);
document.getElementById("spback").addEventListener("click",showChooser);
document.getElementById("sppause").addEventListener("click",toggleStoryPause);
document.getElementById("spreplay").addEventListener("click",()=>{if(storyIso)startStoryPlay();});
addEventListener("keydown",ev=>{
  if(!storyOn)return;
  if(ev.key==="Escape")exitStory();
  else if(ev.key===" "&&storyIso&&document.getElementById("storyplay").style.display!=="none"){
    ev.preventDefault();toggleStoryPause();}
});
