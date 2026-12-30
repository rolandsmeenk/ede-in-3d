// node tools/report-ede-markings.mjs <working directory with before.json and after.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { load, networkWith } from './ede-1gis-network.mjs';
import { indexPathPaving } from '../js/ede-path-paving.js';
import { streetRoadKey as key } from '../js/ede-street-features.js';
import { fittedLanePoint as at } from '../js/ede-lane-geometry.js';
import { createTrafficSignals } from '../js/ede-traffic-signals.js';

const read = name => JSON.parse(readFileSync(process.argv[2]+'/'+name+'.json')).totals;
const audit = [read('before'),read('after')];
const review = JSON.parse(gunzipSync(readFileSync(new URL('data/ede-markings.review.json.gz',import.meta.url))));
const asset=load('markings'), old=networkWith(), graph=networkWith(asset);
const edgeMap = new Map(graph.edges.filter(e=>e.wayId).map(e=>[key(e),e]));
const {heads:records,vriEvidence}=load('signal-hardware',false);
const hardware=records.map(h=>({...h,x:h.point[0],z:h.point[1],layer:h.level,lenses:[]}));
const previous=hardware.map(h=>({...h,installations:[],visual:null,arrow:h.optics?h.arrow:h.photoArrow}));
createTrafficSignals(graph,null,previous);
const baseline=previous.filter(h=>h.mount==='overhead');
const prior={known:baseline.filter(h=>h.optics).length,matched:baseline.filter(h=>h.laneMatch?.reliable).length,
  both:baseline.filter(h=>h.optics&&h.laneMatch?.reliable).length};
createTrafficSignals(graph,null,hardware);
const heads=hardware.filter(h=>h.mount==='overhead').map((h,i)=>{
  const prev=baseline[i];
  const e=h.physical?.edge??h.edge, match=h.physical??h.laneMatch, lane=h.physical?.lane??h.lane;
  const name=e?.roadName||e?.roadRef||graph.edges.find(x=>x.wayId===h.wayId)?.roadName||h.wayId;
  return {x:h.x,z:h.z,name,way:h.wayId,road:e&&key(e),id:h.source,heading:h.heading,
    prior:{type:prev.optics?.type||prev.photoArrow||'unknown',road:prev.edge&&key(prev.edge),
      lane:prev.lane,reliable:!!prev.laneMatch?.reliable,code:prev.optics?.code,photo:!!prev.photoArrow},
    code:h.optics?.code,type:h.optics?.type||h.visual?.type||'unknown',photo:!!h.photoArrow,level:h.level,
    evidence:h.visual?.evidence,stations:h.installations||[],map:h.mapLane,extra:h.greenArrow,
    reliable:!!match?.reliable,lane,delta:match?.across,method:match?.method,
    turns:e?.moves.filter(m=>m.out[lane]>=0).map(m=>m.turn)};
});
const paving=indexPathPaving(['road-surfaces','corridor-paving','north-paving','fringe-paving','terrain-paving']
  .flatMap(name=>load(name).surfaces),true);
const polygons=[], indices=new Map();
const marks=[...load('1gis-detail').features.filter(m=>m.type==='marking'),...asset.features];
const scenes=[],roads=new Map();
const pair = p => [+p.x.toFixed(2),+p.z.toFixed(2)];
function path(n,fn) { return Array.from({length:n+1},(_,k)=>pair(fn(k/n))); }
function add(name, label, edges, h, move) {
  const centre=h||edges[0].to;
  const radius=h?31:move?22:47;
  const x=centre.x,z=centre.z;
  const layers=[...paving.nearby(x,z,2*radius)].map(p=>{
    if (!indices.has(p)) {
      indices.set(p,polygons.length);
      polygons.push([p.use,p.rings.map(r=>r.map(v=>+v.toFixed(2)))]);
    }
    return indices.get(p);
  });
  const curves=[];
  for(const e of edges) {
    const idx=graph.edges.indexOf(e);
    const prev=old.edges[idx];
    if(key(e)!==key(prev)) throw Error('different baseline');
    for(const lane of e.lanes.keys()) {
      if(move && lane!==(e===edges[0]?move[1]:move[3])) continue;
      const ends=[prev,e].map(r=>pair(at(r,lane,r.len-(r.signalInsets?.[lane]??0),{})));
      const points=[prev,e].map(r=>path(Math.ceil(r.len/.7), t=>at(r,lane,t*r.len,{})));
      curves.push({points,ends:e.signalInsets?ends:null,road:key(e),lane});
    }
  }
  const joins = move ? [move] : [];
  if (!move && edges.length===2) {
    const [e,f]=edges;
    for (const [i,j] of e.moves.find(m=>m.to===f).out.entries()) {
      if (j>=0) joins.push([key(e),i,key(f),j]);
    }
  }
  for (const [from,i,to,j] of joins) {
    curves.push({points:[old,graph].map(g=>{
      const e=g.edges[graph.edges.indexOf(edgeMap.get(from))],f=g.edges[graph.edges.indexOf(edgeMap.get(to))];
      const c=g.connector(e,i,f,j);
      return path(50,t=>g.curvePoint(c,t*c.len,{}));
    })});
  }
  const level=h?.level??edges[0]?.layer;
  const near=([u,v])=>Math.abs(u-x)<2*radius&&Math.abs(v-z)<2*radius;
  const paint=marks.flatMap((m,i)=>m.level===level &&
    (m.point?near(m.point):(m.points??m.rings[0]).some(near))?[i]:[]);
  scenes.push({name,label,x,z,radius,layers,curves,paint,level});
  return scenes.length-1;
}
for(const h of heads) {
  const r=h.road || h.id;
  if(!roads.has(r)) {
    const e=edgeMap.get(r);
    const centre=e?.signalInsets ? at(e,0,e.len-e.signalInsets[0],{}) : h;
    roads.set(r,add(h.name,h.way,e?[e]:[],{...centre,level:h.level}));
  }
  h.scene=roads.get(r);
}
const examples=[];
for(const way of ['w1117906775','w1117906773','w762546878','w6850939','w25551034','w1212023125']) {
  const h=heads.find(h=>h.way===way);
  if(h) examples.push([h.scene, h.name+' · '+(h.evidence?'VRI '+h.stations[0].split(':')[1]+' · foto':edgeMap.get(h.road)?.signalInsets?'stopstreep':'lichten')]);
}
for(const [kind,label] of [['split','Splitsing'],['merge','Samenvoeging'],['ramp','Op- of afrit']]) {
  const s=review.seams.filter(r=>r.kind===kind && !edgeMap.get(r.from).layer).sort((a,b)=>b.drift-a.drift)[0];
  const e=edgeMap.get(s.from), f=edgeMap.get(s.to);
  examples.push([add(e.roadName||e.roadRef||e.wayId,label,[e,f]),label+' · '+(e.roadName||e.roadRef||e.wayId)]);
}
for(const b of review.bends.filter(b=>b.kind==='turn' && edgeMap.get(b.ref[0]).roadName)
  .sort((a,b)=>b.before-a.before).slice(0,3)) {
  const e=edgeMap.get(b.ref[0]),f=edgeMap.get(b.ref[2]);
  examples.push([add(e.roadName,'Afslag',[e,f],null,b.ref),'Afslag · '+e.roadName]);
}
const data={audit,stats:review.summary,heads,scenes,examples,polygons,marks,vriEvidence,prior};
const page=readFileSync(new URL('ede-markings-report.html',import.meta.url),'utf8')
  .replace('/*DATA*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'));
writeFileSync(new URL('../exports/ede-wegbeeld.html',import.meta.url),page);
console.log({examples,scenes:scenes.length,heads:heads.length,reliable:heads.filter(h=>h.reliable).length,
  both:heads.filter(h=>h.reliable&&h.type!=='unknown').length, prior});
