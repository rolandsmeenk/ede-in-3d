// Bake small corrections for ordinary ground-level streets where a nominal
// lane width or a bend in the mapped axis puts traffic on the verge.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { buildRoadNetwork } from '../js/road-network.js';
import { setEdeMotorwayLanes } from '../js/ede-motorway-lanes.js';
import { bindEdeFittedLanes, fittedLanePoint, sectionLanes } from '../js/ede-lane-geometry.js';
import { laneSections } from '../js/ede-lane-sections.js';
import { streetRoadKey } from '../js/ede-street-features.js';
import { indexPathPaving } from '../js/ede-path-paving.js';
import { crossSection, repairLanes } from './ede-lane-repairs.mjs';
import { buildProfiles } from './ede-lane-profiles.mjs';
import { EDE_DRIVING_CONTROL_EVIDENCE } from '../js/ede-driving-control-evidence.js';

function load(name, packed = true) {
  const data = readFileSync(new URL('../assets/ede-' + name + '.json' + (packed ? '.gz' : ''), import.meta.url));
  return JSON.parse(packed ? gunzipSync(data) : data);
}
setEdeMotorwayLanes(load('motorway-lanes', false));
const network = buildRoadNetwork([], [], [], load('grade', false));
const asset = load('fitted-lanes');
const stats = bindEdeFittedLanes(network, asset, streetRoadKey);
if (stats.rejectedEdges || stats.rejectedConnectors) throw Error(JSON.stringify(stats));
const pinned = new Set(Object.entries(asset.connectors).flatMap(([from, to]) => [from, ...Object.keys(to)]));
const avoid = new Set([...EDE_DRIVING_CONTROL_EVIDENCE.roundabouts,
  ...load('1gis-detail').features.filter(f => f.type === 'marking').map(f => f.wayId)]);
const paving = indexPathPaving(['road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving']
  .flatMap(name => load(name).surfaces), true);

function eligible(e, repair = false) {
  const key = streetRoadKey(e);
  return e.wayId && e.driveLanes && !e.layer && !e.underpass && !e.bridge && !e.stopBar &&
    !e.laneDefinition.fast && e.roadName !== 'Apeldoornseweg' && (repair || e.len >= 10) &&
    !avoid.has(e.wayId) && !asset.edges[key] && !laneSections[key] && (repair || !pinned.has(key));
}

const round = x => Math.round(x * 100) / 100;
function strictProfiles(e, reverse) {
  const n = Math.ceil(e.len / 3.5), step = e.len / n;
  const cuts = Array.from({ length: n + 1 }, (_, i) =>
    crossSection(e, Math.max(0.25, Math.min(e.len - 0.25, i * step)), paving, reverse ? 2 : 1));
  const rows = [];
  for (let i = 0; i <= n; i++) {
    const cut = cuts[i];
    if (!cut) continue;
    const local = cuts.slice(Math.max(0, i - 1), i + 2).filter(c => c &&
      Math.abs(c.width - cut.width) < 1 && Math.abs(c.centre - cut.centre) < step * 0.35);
    if (local.length < 2) continue;
    const start = rows.at(-1);
    if (start && (i - start.i > 4 || Math.abs(cut.centre - start.centre) > (i - start.i) * step * 0.35)) return;
    const mean = field => (cut[field] + local.reduce((sum, c) => sum + c[field], 0)) / (1 + local.length);
    rows.push({ i, centre: local.length === 3 ? mean('centre') : cut.centre,
      offset: reverse ? Math.min(1.7, mean('width') / 4) : 0 });
  }
  if (rows.length < (n + 1) * 0.7 || rows[0].i > 2 || rows.at(-1).i < n - 2) return;
  rows[0].i = 0;
  rows.at(-1).i = n;
  // Drop redundant knots along straights. Check each local change on
  // both sides, then validate the resulting cubic paths below.
  for (let i = 1; i < rows.length - 1; i++) {
    const a = rows[i - 1], b = rows[i], c = rows[i + 1];
    const t = (b.i - a.i) / (c.i - a.i);
    const error = key => Math.abs(b[key] - a[key] - t * (c[key] - a[key]));
    if (error('centre') + error('offset') < 0.035 && c.i - a.i <= 5) rows.splice(i--, 1);
  }
  const forward = rows.map(r => [round(100 * r.i / n), round(r.centre + r.offset)]);
  const pair = [[e, forward]];
  if (reverse) pair.push([reverse, rows.reverse().map(r => [round(100 * (n - r.i) / n), round(r.offset - r.centre)])]);
  return pair;
}

// Compare the actual interpolated paths, including both ends, at metre
// intervals. Keep both directions or neither. No new centre misses, no
// swapping sides and no new abrupt bends at road junctions.
function improves(pair) {
  const candidates = pair.map(([edge, sections]) => ({ ...edge, fittedLanes: sectionLanes(edge, sections) }));
  if (candidates.some(e => !e.fittedLanes || e.fittedLanes[0].curv > 0.1)) return false;
  const n = Math.ceil(pair[0][0].len);
  let gain = 0;
  for (const [i, candidate] of candidates.entries()) {
    const [e] = pair[i];
    let before = 0, after = 0;
    for (let k = 0; k <= n; k++) {
      const s = k * e.len / n;
      const p = fittedLanePoint(e, 0, s, {}), q = fittedLanePoint(candidate, 0, s, {});
      const lateral = (p.x - q.x) * e.rx + (p.z - q.z) * e.rz;
      if (Math.abs(lateral) > 5 || (!k || k === n) && Math.hypot(p.x - q.x, p.z - q.z) > 2.25) return false;
      if (!paving.at(q.x, q.z, 'motor')) return false;
      if (!paving.at(p.x, p.z, 'motor')) before += 3;
      for (const d of [-0.8, 0.8]) {
        if (!paving.at(p.x - p.dz * d, p.z + p.dx * d, 'motor')) before++;
        if (!paving.at(q.x - q.dz * d, q.z + q.dx * d, 'motor')) after++;
      }
      if (!i && candidates[1]) {
        const r = fittedLanePoint(candidates[1], 0, e.len - s, {});
        if ((q.x - r.x) * e.rx + (q.z - r.z) * e.rz < 1.5) return false;
      }
    }
    if (after > before) return false;
    gain += before - after;
  }
  return gain >= Math.max(3, 0.15 * n);
}

const fallbacks = {}, pairs = new Map();
for (const e of network.edges) {
  if (!eligible(e) || e.lanes.length !== 1) continue;
  const reverse = e.to.out.find(o => o.to === e.from && o.layer === e.layer);
  if (e.laneDefinition.totalCount !== (reverse ? 2 : 1)) continue;
  if (reverse && (reverse.id < e.id || e.wayId !== reverse.wayId || reverse.lanes.length !== 1 ||
      !eligible(reverse) || Math.abs(reverse.len - e.len) > 0.01 ||
      Math.hypot(reverse.sx - e.sx - e.dx * e.len, reverse.sz - e.sz - e.dz * e.len) > 0.01)) continue;
  const pair = strictProfiles(e, reverse);
  if (!pair || !improves(pair)) continue;
  for (const [edge, sections] of pair) {
    fallbacks[streetRoadKey(edge)] = sections;
    pairs.set(edge.id, pair);
  }
}

// Two individually valid fits may introduce a kink between them. Check the
// final joins in a fresh graph. If either end fails, revert both directions
// of the affected street and recheck the neighbouring joins.
let fitted;
while (true) {
  fitted = buildRoadNetwork([], [], [], load('grade', false));
  bindEdeFittedLanes(fitted, { ...asset, fallbacks }, streetRoadKey);
  const reject = new Set();
  for (const e of fitted.edges) {
    if (pairs.has(e.id)) {
      const n = Math.ceil(e.len);
      for (let k = 0; k <= n; k++) {
        const p = fittedLanePoint(e, 0, e.len * k / n, {});
        if (!paving.at(p.x, p.z, 'motor')) reject.add(e.id);
      }
    }
    for (const { to: f, out } of e.moves) {
      if (!pairs.has(e.id) && !pairs.has(f.id)) continue;
      for (const [i, j] of out.entries()) {
        if (j < 0) continue;
        const curve = fitted.connector(e, i, f, j);
        const old = network.connector(network.edges[e.id], i, network.edges[f.id], j);
        if (curve.curv <= 0.65 || curve.curv <= old.curv + 0.05) continue;
        reject.add(e.id);
        reject.add(f.id);
      }
    }
  }
  if (!reject.size) break;
  for (const id of reject) for (const [edge] of pairs.get(id) ?? []) {
    delete fallbacks[streetRoadKey(edge)];
    pairs.delete(edge.id);
  }
}
const roads = new Set([...pairs.keys()].map(id => network.edges[id].roadName).filter(Boolean));
console.log(pairs.size, 'directed sections on', roads.size, 'distinct named roads plus unnamed roads');
const repairs = repairLanes(fitted, { ...asset, fallbacks }, load('grade', false), paving, e =>
  eligible(e, true) && e.lanes.length === 1 && e.laneDefinition.totalCount <= 2 && !fallbacks[streetRoadKey(e)]);
const base = buildRoadNetwork([], [], [], load('grade', false));
bindEdeFittedLanes(base, { ...asset, fallbacks, repairs }, streetRoadKey);
const profiles = buildProfiles(base, paving, e =>
  eligible(e, true) && !fallbacks[streetRoadKey(e)] && !repairs[streetRoadKey(e)]);
writeFileSync(new URL('../assets/ede-lane-fallbacks.json.gz', import.meta.url),
  gzipSync(JSON.stringify({ fallbacks, repairs, profiles }), { level: 9 }));
