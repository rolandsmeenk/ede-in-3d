// Final offline pass. Predictions sample the baseline normal every 25 cm.
// The renderer only needs the accepted, anchored centimetre profiles.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fittedLanePoint, profileAnchor, profiledLanes, projectFittedLane } from '../js/ede-lane-geometry.js';
import { streetRoadKey as key } from '../js/ede-street-features.js';
import { baseline, targets } from './ede-lane-ai-input.mjs';
import { motorSpans } from './ede-lane-repairs.mjs';
import { EDE_DATA } from '../js/ede-geodata.js';

const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const median = a => a.sort((a, b) => a - b)[Math.floor(a.length / 2)];
const round = x => Math.round(x * 100000) / 100000;
const at = (e, lane, i, n) => fittedLanePoint(e, lane, e.len * i / n, {});
const lateral = (p, q) => (q.z - p.z) * p.dx - (q.x - p.x) * p.dz;
const radius = 7, step = .25;
const mapped = new Map(EDE_DATA.roads.map(road => [road.id, road]));

function inCorridor(edge, q) {
  const road = mapped.get(edge.wayId);
  if (!road?.pts || road.layer || road.bridge || road.tunnel) return false;
  const pts = road.pts, half = (road.bgtWidth ?? road.bgt?.width ?? road.width ?? 6) / 2;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const dx = pts[i+2] - pts[i], dz = pts[i+3] - pts[i+1], length = Math.hypot(dx, dz);
    if (length < .8 || Math.abs(dx*q.dx + dz*q.dz) < .8*length) continue;
    const x = q.x - pts[i], z = q.z - pts[i+1], s = (x*dx + z*dz) / length;
    if (s >= 0 && s <= length && Math.abs(z*dx - x*dz) <= half*length) return true;
  }
  return false;
}

function probability(row, offset) {
  const x = (offset + radius) / step, i = Math.floor(x), t = x - i;
  return ((1 - t) * row[i] + t * (row[i+1] ?? row[i])) / 255;
}

function support(row, candidate, paving, bins) {
  const { e, lane, probes } = row, n = probes.length - 1;
  let motor = 0, side = 0, photo = 0, max = 0;
  const scores = probes.map((strip, i) => {
    const p = at(e, lane, i, n), q = at(candidate, lane, i, n);
    const d = lateral(p, q);
    max = Math.max(max, Math.abs(d));
    if (paving.at(q.x, q.z, 'motor')) motor++;
    for (const s of [-.8, .8]) if (paving.at(q.x - q.dz * s, q.z + q.dx * s, 'motor')) side++;
    const score = probability(strip, d);
    if (score >= .5) photo++;
    return score;
  });
  const raw = mean(scores);
  return { samples: n+1, motor, side, photo, support: round(raw), score: bins.find(b => b.through >= raw).score,
    maxShift: round(max) };
}

// Find a single plausible carriageway. The predicted motor mask can also
// include the opposite lane. Take the right-hand share in traversal order.
function target(e, p, strip, paving, threshold) {
  const count = e.laneDefinition.totalCount;
  const offset = width => count === 1 ? 0 : Math.min(1.7, Math.max(.99, width / 4));
  const spans = motorSpans(paving, p.x, p.z, p.dx, p.dz, 0, radius, 1e-6);
  const close = spans.filter(([a,b]) => a.d < 3.5 && b.d > -3.5);
  const own = close.filter(([a,b]) => a.d <= 0 && b.d >= 0);
  if (!own.length && close.length > 1) return;
  const known = own[0] ?? close[0];
  const options = [];
  if (known) {
    const [a,b] = known;
    if (a.parallel && b.parallel) options.push([a.d, b.d, true]);
  }
  let start;
  for (let i = 0; i <= strip.length; i++) {
    if (strip[i] >= threshold * 255) {
      start ??= i;
    } else if (start != null) {
      if (start > 0 && i < strip.length) options.push([(start-.5)*step-radius, (i-.5)*step-radius, false]);
      start = undefined;
    }
  }
  const choices = [];
  for (const [a,b,bgt] of options) {
    const width = b-a;
    if (width < (count === 1 ? 2 : 2.7) || width > count*4.5+1) continue;
    const d = (a+b)/2 + offset(width);
    if (Math.abs(d) > (known ? 3.75 : 1.8)) continue;
    if (known && (d < known[0].d+.25 || d > known[1].d-.25)) continue;
    if (!known && (a > .5 || b < -.5)) continue;
    const score = probability(strip, d);
    if (score < (known ? .52 : .8)) continue;
    choices.push({ d, value: score + (bgt ? .15 : 0) - .035*Math.abs(d) });
  }
  return choices.sort((a,b) => b.value - a.value)[0]?.d;
}

function shifts(row, paving, threshold, limit) {
  const { e, lane, probes } = row, n = Math.ceil(e.len / 3);
  const offsets = probes.map((strip, i) => target(e, at(e, lane, i, probes.length-1), strip, paving, threshold));
  const cm = Array.from({ length: n+1 }, (_, i) => {
    const k = Math.round(i*(offsets.length-1)/n);
    const window = offsets.slice(Math.max(0, k-4), k+5).filter(Number.isFinite);
    if (window.length < 3) return 0;
    const d = median(window);
    if (window.filter(x => Math.abs(x-d) < .6).length < 3) return 0;
    return Math.round(d * 100);
  });
  for (let i = 1; i < n; i++) {
    if (!cm[i] && cm[i-1]*cm[i+1] > 0 && Math.abs(cm[i-1]-cm[i+1]) < 60)
      cm[i] = Math.round((cm[i-1]+cm[i+1])/2);
  }
  const smooth = a => a.map((v, i) => Math.round(((a[i-1] ?? v)+2*v+(a[i+1] ?? v))/4));
  if (limit) {
    for (let i = 0; i <= n; i++) {
      const p = at(e, 0, i, n);
      const r = e.to.out.find(o => o.to === e.from && o.layer === e.layer);
      if (r && cm[i] < 0) {
        const q = projectFittedLane(r, 0, p.x, p.z, 0, r.len, {});
        const space = (p.x-q.x)*q.dz - (p.z-q.z)*q.dx;
        cm[i] = Math.max(cm[i], Math.min(0, Math.ceil(100*(1.97-space))));
      }
    }
  }
  return smooth(smooth(cm));
}

// On long bends only part of the street may be visible. Form a second
// proposal from runs of strong measurements and taper at both ends.
function visibleRuns(row, cm, paving) {
  const { e, probes } = row, n = cm.length-1;
  const focused = cm.map((v, i) => {
    const p = at(e, 0, i, n);
    const strip = probes[Math.round((probes.length-1)*i/n)];
    const q = { x: p.x-p.dz*v/100, z: p.z+p.dx*v/100 };
    const s = probability(strip, v/100);
    if (s < .88 || s < probability(strip, 0)) return 0;
    if (!paving.at(q.x, q.z, 'motor') && (paving.at(p.x, p.z) || paving.at(q.x, q.z))) return 0;
    return v;
  });
  for (const dir of [-1, 1]) {
    for (let i = dir > 0 ? 1 : n-1; i >= 0 && i <= n; i += dir) {
      const prev = focused[i-dir];
      focused[i] = Math.min(prev+60, Math.max(prev-60, focused[i]));
    }
  }
  return focused;
}

function safety(row, candidate, paving) {
  const { e, probes } = row;
  for (const n of [Math.ceil(e.len), Math.ceil(e.len / 4)]) {
    for (let i = 0; i <= n; i++) {
      const p = at(e, 0, i, n), q = at(candidate, 0, i, n);
      if (p.dx*q.dx + p.dz*q.dz < .94) return 'bend';
      const distance = Math.hypot(q.x-p.x, q.z-p.z);
      if (distance < .001) continue;
      const was = paving.at(p.x, p.z, 'motor'), now = paving.at(q.x, q.z, 'motor');
      if (was && !now) return 'lost-motor';
      const origin = paving.at(p.x, p.z);
      if (!now && paving.at(q.x, q.z) && paving.at(q.x, q.z) !== origin) return 'non-motor';
      if (distance < .05) continue;
      if (!now && distance > 1.8) return 'outside-range';
      // Do not jump the gap between disjoint motor polygons or move
      // along or onto a protected path. Allow exiting the initial surface.
      const spans = motorSpans(paving, p.x, p.z, (q.z-p.z)/distance, (p.x-q.x)/distance, 0, 4, 1e-6);
      if (spans.filter(([a,b]) => a.d < distance && b.d > 0).length > 1) return 'divider';
      let leftOrigin = false;
      for (let j = 1; j <= Math.ceil(distance/.15); j++) {
        const t = j/Math.ceil(distance/.15);
        const use = paving.at(p.x+(q.x-p.x)*t, p.z+(q.z-p.z)*t);
        if (use !== origin) leftOrigin = true;
        if (use && use !== 'motor' && (leftOrigin || use === 'island')) return 'non-motor';
      }
      if (!now && distance > .2) {
        const strip = probes[Math.round((probes.length-1)*i/n)];
        const prob = probability(strip, lateral(p, q));
        if (prob < .65 && prob < probability(strip, 0) - .02) return 'poor-visibility';
        if (origin && origin !== 'motor') {
          // A taper may start inside the same non-motor polygon. Only
          // allow movement directly towards a known nearby carriageway.
          if (!spans.some(([a]) => a.d >= distance && a.d < 4)) return 'non-motor';
        }
      }
    }
  }
}

function separation(e, r) {
  if (!r) return true;
  const n = Math.ceil(e.len);
  for (let i = 0; i <= n; i++) {
    const p = at(e, 0, i, n), q = projectFittedLane(r, 0, p.x, p.z, 0, r.len, {});
    if ((p.x-q.x)*q.dz - (p.z-q.z)*q.dx < 1.82) return false;
  }
  return true;
}

function proposals(row, paving, bins) {
  const { e, before } = row, accepted = [], rejected = [];
  function evaluate(cm) {
    const fittedLanes = profiledLanes(e, [cm]);
    if (!fittedLanes || fittedLanes[0].curv > .15) return 'bend';
    const candidate = { ...e, fittedLanes };
    const after = support(row, candidate, paving, bins);
    const gain = after.support - before.support, added = after.motor - before.motor;
    if (after.maxShift < .2 || gain < .01 || after.photo < before.photo || after.side < before.side ||
        added < 0 || after.score < before.score) return 'no-gain';
    const changed = [], n = after.samples-1;
    for (let i = 0; i <= n; i++) {
      const p = at(e, 0, i, n), q = at(candidate, 0, i, n);
      const d = lateral(p, q);
      if (Math.abs(d) < .2) continue;
      const flank = offset => Math.min(probability(row.probes[i], offset-.8), probability(row.probes[i], offset+.8));
      changed.push({ p: probability(row.probes[i], d), old: probability(row.probes[i], 0),
        clearance: flank(d) - flank(0), within: inCorridor(e, q),
        on: !!paving.at(q.x, q.z, 'motor') });
    }
    if (changed.length < 5) return 'short-change';
    const local = mean(changed.map(v => v.p));
    const consensus = added >= 3 && changed.filter(v => v.on).length >= .7*changed.length;
    if (consensus) {
      if (after.score < .5 || local < .8 ||
          after.score < .75 && (local < .9 || after.motor < .6*after.samples)) return 'low-confidence';
    } else {
      // In a coverage gap, require both better centres and better support
      // on the less certain vehicle flank. Limit the shift to within the
      // mapped corridor when using OSM as the second source.
      if (changed.length < 8 || local < .9 || local - mean(changed.map(v => v.old)) < .025 ||
          mean(changed.map(v => v.clearance)) < .05) return 'low-confidence';
      if (after.score < .9 && !(row.osm && after.score >= .75 && after.maxShift <= 1.25 &&
          changed.every(v => v.on || v.within)))
        return 'low-confidence';
    }
    const reason = safety(row, candidate, paving);
    if (reason) return reason;
    after.localSupport = round(local);
    after.evidence = consensus ? 'photo+bgt' : after.score >= .9 ? 'photo' : 'photo+osm';
    accepted.push({ candidate, cm, after, value: gain + added/after.samples - .005*after.maxShift });
  }
  for (const threshold of [.5, .75, .9]) for (const limit of [false, true]) {
    const full = shifts(row, paving, threshold, limit);
    if (!full.some(d => Math.abs(d) >= 20)) continue;
    for (const shape of [full, visibleRuns(row, full, paving)]) {
      for (const f of [1, .8, .6]) rejected.push(evaluate(shape.map(d => Math.round(d*f))));
    }
  }
  row.reason = accepted.length ? 'opposing-lane' :
    rejected.find(r => !['no-gain', 'low-confidence', 'short-change', 'bend'].includes(r)) ??
    ['low-confidence', 'no-gain', 'short-change', 'bend'].find(r => rejected.includes(r)) ?? 'no-stable-profile';
  return accepted;
}

function fit(roads, paving, protectedRoad, bins) {
  const groups = [], done = new Set();
  for (const row of roads.values()) {
    const { e } = row;
    if (done.has(e)) continue;
    const r = e.to.out.find(o => o.to === e.from && o.layer === e.layer);
    const group = r ? [e, r] : [e];
    if (group.some(road => protectedRoad(road) || road.wayId !== e.wayId || road.lanes.length !== 1 ||
        road.laneDefinition.totalCount !== group.length)) {
      row.reason = 'protected-or-complex';
      continue;
    }
    const options = group.map(road => {
      done.add(road);
      const item = roads.get(key(road) + '/0');
      const list = [];
      if (item) {
        if (road.len < 12) item.reason = 'short';
        else list.push(...proposals(item, paving, bins));
      }
      list.push({ candidate: road, cm: null, value: 0 });
      return list;
    });
    let best, value = 0;
    for (const first of options[0]) for (const second of options[1] ?? [{ value: 0 }]) {
      const pair = first.value + second.value;
      if (pair <= value || !separation(first.candidate, second.candidate) ||
          second.candidate && !separation(second.candidate, first.candidate)) continue;
      best = [first, second];
      value = pair;
    }
    if (!best) continue;
    groups.push(group.map((road, i) => {
      const { cm, after } = best[i];
      if (cm) {
        const item = roads.get(key(road) + '/0');
        item.reason = 'corrected';
        item.after = after;
      }
      return [key(road), profileAnchor(road), cm ? [cm] : null];
    }));
  }
  return groups;
}

function build(work, out) {
  const { network, paving, protectedRoad } = baseline();
  const edges = new Map(network.edges.map(e => [key(e), e]));
  const issues = targets(JSON.parse(readFileSync(join(work, 'before.json'))));
  const { metadata, roads } = JSON.parse(readFileSync(join(work, 'inference.json')));
  const { bins } = metadata;
  if (metadata.step !== step || metadata.radius !== radius) throw Error('Unexpected image sampling');
  const records = new Map();
  for (const { key: name, anchor, lane, probes } of roads) {
    const id = name + '/' + lane, e = edges.get(name);
    if (records.has(id) || !issues.has(id) || !e || JSON.stringify(profileAnchor(e)) !== JSON.stringify(anchor)
        || probes.length !== Math.ceil(e.len)+1 || probes.some(a => a.length !== 2*radius/step+1 ||
          a.some(x => !Number.isInteger(x) || x < 0 || x > 255))) throw Error('Invalid probes for ' + id);
    const row = { e, lane, probes, osm: issues.get(id).some(f => f.surface === 'OSM fallback') };
    row.before = row.after = support(row, e, paving, bins);
    records.set(id, row);
  }
  if (records.size !== issues.size) throw Error('Incomplete aerial coverage');
  const groups = fit(records, paving, protectedRoad, bins);
  const review = [...records].map(([id, { e, lane, reason, before, after }]) => ({
    key: key(e), lane, road: e.roadName || e.roadRef || '', reason,
    flags: issues.get(id).map(({ category, surface }) => ({ category, surface })), before, after,
  }));
  const counts = Object.fromEntries([...Map.groupBy(review, r => r.reason)].map(([k, v]) => [k, v.length]));
  console.log(counts);
  const changed = review.filter(r => r.reason === 'corrected');
  const paths = changed.map(r => {
    const e = edges.get(r.key), cm = groups.flat().find(([k]) => k === r.key)[2];
    const updated = { ...e, fittedLanes: profiledLanes(e, cm) };
    const n = r.after.samples-1;
    const line = edge => Array.from({ length: n+1 }, (_, i) => {
      const p = at(edge, r.lane, i, n);
      return [round(p.x), round(p.z)];
    });
    return { key: r.key, before: line(e), after: line(updated) };
  });
  writeFileSync(join(work, 'paths.json'), JSON.stringify(paths));
  if (!changed.length) throw Error('No safe automatic corrections');
  writeFileSync(join(work, 'review.json'), JSON.stringify({ metadata, counts, review }, null, 2) + '\n');
  writeFileSync(out, gzipSync(JSON.stringify({ version: 1, groups }), { level: 9 }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) build(...process.argv.slice(2));
