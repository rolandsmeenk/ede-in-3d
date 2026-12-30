// Build the optional municipal layer against the exact runtime graph.
// node tools/fit-ede-markings.mjs <working directory containing matched.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { load, networkWith } from './ede-1gis-network.mjs';
import { streetRoadKey as key } from '../js/ede-street-features.js';
import { laneSections, junctionGuides } from '../js/ede-lane-sections.js';
import { fittedLanePoint as at, profileAnchor, profiledLanes, projectFittedLane,
  fittedTurn, turnAnchor, taperLaneChange } from '../js/ede-lane-geometry.js';
import { indexPathPaving } from '../js/ede-path-paving.js';
import { containsPavingRing } from '../js/ede-road-surfaces.js';

const { date, features, review } = JSON.parse(readFileSync(process.argv[2] + '/matched.json'));
const graph = networkWith();
const paving = indexPathPaving(['road-surfaces','corridor-paving','north-paving','fringe-paving','terrain-paving']
  .flatMap(name => load(name).surfaces), true);
const existing = load('1gis-detail').features.filter(m => m.type === 'marking');
const group = kind => Map.groupBy(features.filter(m => m.kind === kind), m => m.road);
const arrows = group('arrow'), bars = group('stop');
const lines = Map.groupBy([...existing, ...features.filter(m => m.kind === 'line')], m => m.wayId);
const exclusions = features.filter(m => m.kind === 'island' || m.kind === 'hatch').map(m => {
  const x = m.rings[0].map(p => p[0]), z = m.rings[0].map(p => p[1]);
  return { level:m.level, rings:m.rings.map(r => r.flat()), x0:Math.min(...x), x1:Math.max(...x),
    z0:Math.min(...z), z1:Math.max(...z) };
});
const matchedBars = new Set(), corrections = [], turns = [], changes = [], conflicts = [];
const round = v => +v.toFixed(3);
const cross = (p, x, z) => p.dx*z - p.dz*x;
const dot = (p, x, z) => p.dx*x + p.dz*z;
const angle = (p,q) => Math.atan2(cross(p,q.dx,q.dz), dot(p,q.dx,q.dz));
const degrees = r => r*180/Math.PI;
const rejected = {};
function reject(reason) { rejected[reason] = (rejected[reason] || 0)+1; }

// Check the centre and the edges of a 1.8 m vehicle. Never take a shortcut
// across a painted gore or a raised island. Keep grade-separated decks apart.
function blocked(e, p, q) {
  for (const w of [0, -.9, .9]) {
    const x = q.x-w*q.dz, z = q.z+w*q.dx;
    for (const m of exclusions) {
      if (m.level !== e.layer || x < m.x0 || x > m.x1 || z < m.z0 || z > m.z1) continue;
      if (containsPavingRing(m.rings[0],x,z) && !m.rings.slice(1).some(r => containsPavingRing(r,x,z))) return 'gore';
    }
    if (e.layer || e.bridge || e.underpass) continue;
    for (const kind of ['island','foot','bikes','access']) if (paving.at(x,z,kind)) return kind;
    if (!paving.at(x,z,'motor') && paving.at(p.x-w*p.dz, p.z+w*p.dx,'motor')) return 'pavement';
  }
}

function segments(e) {
  const list = [];
  for (const line of lines.get(e.wayId) ?? []) {
    if (line.level !== e.layer) continue;
    for (let i=1; i<line.points.length; i++) {
      const [x,z] = line.points[i-1], [u,v] = line.points[i];
      const dx=u-x, dz=v-z, length=Math.hypot(dx,dz);
      if (length < .05) continue;
      const s=dot(e,x-e.sx,z-e.sz), t=dot(e,u-e.sx,v-e.sz);
      if (Math.max(s,t) < -10 || Math.min(s,t) > e.len+10) continue;
      list.push({x,z,dx,dz,length});
    }
  }
  return list;
}
function section(p, list) {
  let left = -Infinity, right = Infinity;
  for (const {x,z,dx,dz,length} of list) {
    const along = dot(p,dx,dz);
    if (Math.abs(along) < .94*length) continue;
    const t = dot(p,p.x-x,p.z-z)/along;
    if (t<0 || t>1) continue;
    const d = cross(p,x+t*dx-p.x,z+t*dz-p.z);
    if (d<0) left = Math.max(left,d);
    else right = Math.min(right,d);
  }
  const span = right-left, delta = (right+left)/2;
  return { delta: span >= 2.55 && span <= 4.45 && Math.abs(delta) <= 1.05 ? delta : null,
    gap: Math.min(-left,right) };
}

function align(e, road) {
  if (e.len < 22 || laneSections[road] || e.stopBar || e.sharedApproach || e.underpass ||
      e.roundabout || e.from.in.some(f => f.from === e.to) ||
      e.moves.some(m => m.entryLane != null || m.exitStart != null) ||
      e.from.in.some(f => f.moves.some(m => m.to === e && (m.entryLane != null || m.exitStart != null)))) return;
  const list = segments(e), count = Math.ceil(e.len/3);
  const measurements = e.lanes.map((_,i) => {
    const rows = [];
    for (let k=0; k<=count; k++) {
      const s = k*e.len/count, p = at(e,i,s,{});
      const {delta} = section(p,list);
      if (delta !== null) rows.push({s,p,delta});
    }
    for (const m of arrows.get(road) ?? []) if (m.lane === i) {
      const p = projectFittedLane(e,i,...m.point,0,e.len,{});
      const delta = cross(p,m.point[0]-p.x,m.point[1]-p.z);
      if (Math.abs(delta)<.9 && p.station>2 && p.station<e.len-2) rows.push({s:p.station,p,delta});
    }
    return rows;
  });
  const targets = measurements.map(rows => Array.from({length:count+1}, (_,k) => {
    const s = k*e.len/count, radius = e.laneDefinition.fast ? 24 : 15;
    let sum=0, weight=0;
    for (const row of rows) {
      const w = Math.max(0,1-((row.s-s)/radius)**2)**2;
      weight+=w;
      sum+=w*row.delta;
    }
    // A single arrow cannot justify moving an entire road. Taper gently at
    // both ends and through mid-block gaps with no pair of boundary stripes.
    const u = Math.min(1,Math.min(s,e.len-s)/radius);
    return sum/Math.max(1.65,weight)*u*u*(3-2*u);
  }));
  if (!targets.some(row => row.some(d => Math.abs(d)>.075))) return;
  let reason;
  for (const factor of [1,.6,.35]) {
    const shifts = targets.map(row => row.map(d => Math.round(d*100*factor)));
    const paths = profiledLanes(e,shifts);
    if (!paths) continue;
    const f = { ...e, fittedLanes:paths.map((path,i) => shifts[i].some(Boolean) ? path : e.fittedLanes?.[i]) };
    let before=0, after=0, samples=0;
    reason = null;
    for (const [i,rows] of measurements.entries()) {
      if (!shifts[i].some(Boolean)) continue;
      let a=0,b=0;
      for (const {s,p,delta} of rows) {
        const q=at(f,i,s,{});
        a+=Math.abs(delta);
        b+=Math.abs(delta-cross(p,q.x-p.x,q.z-p.z));
      }
      before+=a; after+=b; samples+=rows.length;
      if (b>a+.01) reason='drift';
    }
    if (after>before-.04 || reason) continue;
    const n=Math.ceil(e.len/.75);
    for (let k=0; k<=n && !reason; k++) {
      const s=k*e.len/n;
      for (const i of e.lanes.keys()) {
        const p=at(e,i,s,{}), q=at(f,i,s,{});
        if (i) {
          const a=at(e,i-1,s,{}), b=at(f,i-1,s,{});
          if (cross(q,q.x-b.x,q.z-b.z)<Math.min(2.65,cross(p,p.x-a.x,p.z-a.z))-.01) reason='spacing';
        }
        if (!shifts[i].some(Boolean)) continue;
        if (Math.abs(angle(p,q)) > (e.laneDefinition.fast ? .049 : .09)) reason='heading';
        const gap=section(q,list).gap;
        if (gap<.65 && gap+.002<section(p,list).gap) reason='stripe';
        reason ||= blocked(e,p,q);
        if (reason) break;
      }
    }
    if (reason) continue;
    changes.push({road, lanes:shifts.filter(row=>row.some(Boolean)).length, ramp:!!e.motorwayLink,
      samples, before:round(before),after:round(after)});
    e.fittedLanes=f.fittedLanes;
    return shifts;
  }
  reject(reason || 'no gain');
}

// Intersect transverse survey segments with each lane. Two outlines of
// the same bar are kept together. Stop before the first painted edge.
function stopsFor(e,road) {
  if (!e.to.signal || e.to.shape || e.stopBar || !bars.has(road)) return;
  const used = new Set(), stops = [];
  for (const lane of e.lanes.keys()) {
    const hits=[];
    for (const m of bars.get(road)) {
      for (let i=1; i<m.points.length; i++) {
        const [x,z]=m.points[i-1], [u,v]=m.points[i];
        const dx=u-x,dz=v-z, length=Math.hypot(dx,dz);
        if (length<.8) continue;
        for (let d=0; d<Math.min(26,e.len-1); d++) {
          const p=at(e,lane,e.len-d,{}), q=at(e,lane,e.len-d-1,{});
          const a=q.x-p.x,b=q.z-p.z, det=a*dz-b*dx;
          if (Math.abs(det)<.01 || Math.abs(dot(p,dx,dz))>.45*length) continue;
          const t=((x-p.x)*dz-(z-p.z)*dx)/det, r=((x-p.x)*b-(z-p.z)*a)/det;
          if (t<0 || t>1 || r*length<-.2 || r*length>length+.2) continue;
          hits.push(d+t+m.width/2);
          used.add(m);
        }
      }
    }
    if (!hits.length || Math.max(...hits)-Math.min(...hits)>1.3) return;
    stops.push(round(Math.max(...hits)));
  }
  if (Math.max(...stops)>e.len-3 || Math.max(...stops)-Math.min(...stops)>5) return;
  for (const m of used) matchedBars.add(m);
  e.signalInsets=stops;
  return stops;
}
for (const e of graph.edges) {
  if (!e.wayId || e.unmodeledTunnel) continue;
  const road=key(e);
  if (!lines.has(e.wayId) && !arrows.has(road) && !bars.has(road)) continue;
  const anchor=profileAnchor(e);
  const shifts=align(e,road), stops=stopsFor(e,road);
  if (shifts || stops) corrections.push({key:road,anchor,shifts,stops});
}

// A 1–3 m join cannot absorb a lane-width offset. Move the transition
// onto the wider edge, keeping all parent lanes in left-to-right order.
const tapers = [], tapered = new Set(), seams = [];
function tryTaper(e,m) {
  const f=m.to, split=e.lanes.length<f.lanes.length, same=e.lanes.length===f.lanes.length;
  if (!e.to.shape || e.moves.length!==1 || m.out.some(j=>j<0) || e.layer!==f.layer ||
      !e.wayId || !f.wayId || e.stopBar || f.stopBar || e.sharedApproach || f.sharedApproach ||
      e.signalInsets || f.signalInsets || laneSections[key(e)] || laneSections[key(f)] ||
      e.roundabout || f.roundabout || e.underpass || f.underpass || e.unmodeledTunnel || f.unmodeledTunnel ||
      m.entryLane!=null || m.exitStart!=null || f.from.in.some(a=>a!==e && a.moves.some(move=>move.to===f)) ||
      same && !(e.motorwayLink || f.motorwayLink) || junctionGuides(e,f)) return;
  const join = m.out.map((j,i)=>{
    const p=at(e,i,e.len,{}),q=at(f,j,0,{});
    return { gap:Math.hypot(q.x-p.x,q.z-p.z), shift:Math.abs(cross(p,q.x-p.x,q.z-p.z)), turn:Math.abs(angle(p,q)) };
  });
  const drift=Math.max(...join.map(r=>r.shift));
  if (drift<.18 || join.some(r=>r.gap>5 || r.turn>.28)) return;
  for (const opening of same ? [f.len>e.len,f.len<=e.len] : [split]) {
    const wide=opening?f:e;
    if (wide.len<15 || corrections.some(c=>c.key===key(wide)) || wide.bridge ||
        wide.moves.some(v=>v.exitStart!=null || v.entryLane!=null) ||
        wide.from.in.some(a=>a.moves.some(v=>v.to===wide && (v.exitStart!=null || v.entryLane!=null)))) continue;
    const original={...wide}, stripes=segments(wide);
    const reverse = wide.to.out.find(other=>other.to===wide.from && other.layer===wide.layer);
    for (const reach of new Set([48,36,26,18].map(x=>Math.min(x,wide.len-3)))) {
      const fit={opening,reach}, start=profileAnchor(e), end=profileAnchor(f);
      if (!taperLaneChange(e,m,fit)) break;
      const direction=opening?1:-1;
      let reason, peak=0;
      const maxWidth = [];
      const n=Math.ceil(reach/.45);
      for (let k=0;k<=n && !reason;k++) {
        const s=opening?reach*k/n:wide.len-reach*k/n;
        for (const i of wide.lanes.keys()) {
          const p=at(original,i,s,{}), q=at(wide,i,s,{});
          if (blocked(wide,p,q)) { reason='protected';break; }
          if (!wide.layer && !paving.at(q.x,q.z,'motor')) { reason='unknown';break; }
          if (reverse && !i) {
            const a=projectFittedLane(reverse,0,q.x,q.z,0,reverse.len,{});
            if (Math.hypot(q.x-a.x,q.z-a.z)<2.35) { reason='opposing';break; }
          }
          if (section(q,stripes).gap<.62 && section(p,stripes).gap>=.62) { reason='stripe';break; }
          if (i) {
            const a=at(wide,i-1,s,{});
            const width=cross(q,q.x-a.x,q.z-a.z);
            if (width<-.015) { reason='order';break; }
            // Shared lanes must open monotonically when followed away
            // from the seam. Try a shorter taper if they start closing again.
            if (!k && width<.1) maxWidth[i]=0;
            if (maxWidth[i] != null) {
              if (width<maxWidth[i]-.025) { reason='reversal';break; }
              maxWidth[i]=Math.max(maxWidth[i],width);
            }
          }
          if (k) {
            const t=at(wide,i,s-direction*reach/n,{});
            peak=Math.max(peak,Math.abs(angle(t,q))*n/reach);
          }
          if (Math.abs(angle(p,q))>.29 || peak>(wide.laneDefinition.fast ? .027 : .093)) {reason='bend';break;}
        }
      }
      for (const [i,j] of m.out.entries()) {
        const p=at(e,i,e.len,{}),q=at(f,j,0,{});
        const gap=dot(p,q.x-p.x,q.z-p.z);
        if (gap<.4 || Math.abs(cross(p,q.x-p.x,q.z-p.z))>.004 || Math.abs(angle(p,q))>.001) reason='seam';
        const curve=graph.connector(e,i,f,j);
        for (let k=1;k<10;k++) {
          const point={...p,x:p.x+p.dx*gap*k/10,z:p.z+p.dz*gap*k/10};
          if (blocked(e,graph.curvePoint(curve,curve.len*k/10,{}),point)) reason='obstacle';
        }
      }
      if (!reason) {
        tapers.push({from:key(e),to:key(f),start,end,out:[...m.out],fit});
        seams.push({from:key(e),to:key(f),kind:same?'ramp':split?'split':'merge',drift:round(drift),peak:round(peak)});
        tapered.add(m);
        return;
      }
      wide.fittedLanes=original.fittedLanes;
      wide.sharedApproach=original.sharedApproach;
    }
  }
}
for (const e of graph.edges) if (e.moves.length===1) tryTaper(e,e.moves[0]);

// For a regular turn both handles must lie inside the triangle formed by
// the two tangents. Outside it the car first steers against the turn.
// For nearly parallel joins constrain lateral displacement instead.
function measure(points,p,q) {
  let wrong=0, peak=0, previous=p;
  const sign=Math.sign(angle(p,q)), side=cross(p,q.x-p.x,q.z-p.z);
  let lateral=0, reverse=0;
  for (const point of [...points,q]) {
    const bend=angle(previous,point);
    wrong+=Math.max(0,-sign*bend);
    peak=Math.max(peak,Math.abs(bend));
    const d=cross(p,point.x-p.x,point.z-p.z)*Math.sign(side);
    reverse+=Math.max(0,lateral-d);
    lateral=d;
    previous=point;
  }
  return {wrong,peak,reverse};
}
const bends=[], checked = {turn:0,join:0};
for (const e of graph.edges) for (const move of e.moves) {
  if (tapered.has(move)) continue;
  const f=move.to;
  if (!e.wayId || !f.wayId || e.layer!==f.layer || e.roundabout || f.roundabout ||
      e.unmodeledTunnel || f.unmodeledTunnel || junctionGuides(e,f)) continue;
  const joining = move.entryLane!=null || move.exitStart!=null || e.lanes.length!==f.lanes.length ||
    e.motorwayLink || f.motorwayLink || move.keepLane;
  for (const [i,j] of move.out.entries()) {
    if (j<0) continue;
    const p=at(e,i,e.len,{}), q=at(f,j,0,{});
    const turn=angle(p,q), x=q.x-p.x,z=q.z-p.z, chord=Math.hypot(x,z);
    if (chord<.6 || chord>55 || Math.abs(turn)>2.8) continue;
    const join=joining && Math.abs(turn)<.28;
    if (!join && Math.abs(turn)<.18) continue;
    const kind=join?'join':'turn';
    checked[kind]++;
    const c=graph.connector(e,i,f,j);
    const n=Math.max(16,Math.ceil(chord/.35));
    const sample=curve=>Array.from({length:n+1},(_,k)=>graph.curvePoint(curve,k*curve.len/n,{}));
    const prior=sample(c), old=measure(prior,p,q);
    if (join ? old.reverse<.06 && old.peak<.08 : old.wrong<.025) continue;
    const ref=[key(e),i,key(f),j];
    const fail=reason=>conflicts.push({ref,kind,reason,reverse:round(old.reverse),wrongDegrees:round(degrees(old.wrong))});
    const sin=Math.sin(turn);
    const a=join?chord: -cross(q,x,z)/sin, b=join?chord:cross(p,x,z)/sin;
    if (a<=.04 || b<=.04) { fail('tangents'); continue; }
    const factors=join?[.32,.22,.42,.14]:[.56,.72,.44,.88,.32];
    let best, reason='curvature';
    for (const u of factors) for (const v of factors) {
      const first=round(Math.min(a*u,chord*.73)), last=round(Math.min(b*v,chord*.73));
      const path=fittedTurn(p,q,c.len,first,last);
      if (!path || path.curv>Math.max(c.curv*1.04,join ? .065 : .195) || path.curv>.45) continue;
      const points=sample(path), m=measure(points,p,q);
      if (join ? m.reverse>.005 || m.peak>old.peak+.001 || m.wrong>old.wrong+.001 : m.wrong>.001) continue;
      const score=path.curv+m.peak;
      if (best && best.score<=score) continue;
      let obstruction;
      for (let k=0;k<=n;k++) {
        const s=points[k], t=prior[k];
        if (Math.hypot(s.x-t.x,s.z-t.z)>2.2) { obstruction='offset';break; }
        obstruction=blocked(e,t,s);
        if (obstruction) break;
      }
      if (obstruction) { reason=obstruction; continue; }
      best={first,last,score,m};
    }
    if (!best) { fail(reason); continue; }
    turns.push([...ref,turnAnchor(p,q),best.first,best.last]);
    bends.push({ref,kind,before:round(degrees(old.wrong)),after:round(degrees(best.m.wrong)),
      reverseBefore:round(old.reverse),reverseAfter:round(best.m.reverse)});
  }
}

const paint = features.filter(m=>m.kind!=='stop'||matchedBars.has(m));
const active = new Set(paint.map(m=>m.id));
for (const [id,r] of Object.entries(review)) if (r.status==='used' && !active.has(id)) r.status='review';
const data = {version:1,date,features:paint,corrections,turns,tapers};
const sum=(list,get)=>list.reduce((v,r)=>v+get(r),0);
const tally=(list,get)=>Object.fromEntries([...Map.groupBy(list,get)].map(([k,rows])=>[k,rows.length]));
const sampleCount=sum(changes,r=>r.samples);
const insets=corrections.flatMap(c=>c.stops??[]);
const summary={ date, imported:tally(Object.keys(review),k=>k.split(':')[0]),
  usage:tally(Object.values(review),r=>r.status),paint:tally(paint,m=>m.kind),
  active:active.size, previous:existing.length,
  roads:changes.length, lanes:sum(changes,r=>r.lanes), rampLanes:sum(changes,r=>r.ramp?r.lanes:0),
  observations:sampleCount, before:round(sum(changes,r=>r.before)/sampleCount),
  after:round(sum(changes,r=>r.after)/sampleCount), rejected,
  arms:corrections.filter(c=>c.stops).length, stopLanes:insets.length,
  meanStopInset:round(sum(insets,v=>v)/insets.length),
  tapers:tally(seams,s=>s.kind),checked, bends:tally(bends,b=>b.kind), remaining:tally(conflicts,b=>b.reason) };
console.log(summary);
console.log(corrections.filter(c=>c.stops).map(c=>[c.key,c.stops]));
const save=(name,obj)=>writeFileSync(new URL('../'+name+'.json.gz',import.meta.url),gzipSync(JSON.stringify(obj),{level:9}));
save('assets/ede-markings',data);
save('tools/data/ede-markings.review',{summary,review,changes,bends,conflicts,seams});
