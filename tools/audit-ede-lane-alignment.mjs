// Offline comparison of the paths drawn by Traffic lanes with the shipped
// pavement and paint. These are review candidates, not a clearance test.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildRoadNetwork } from '../js/road-network.js';
import { setEdeMotorwayLanes } from '../js/ede-motorway-lanes.js';
import { prepareEdeBusPaths } from '../js/ede-bus-traffic.js';
import { bindApeldoornsewegCurves, bindEdeFittedLanes, fittedLanePoint, projectFittedLane } from '../js/ede-lane-geometry.js';
import { streetRoadKey } from '../js/ede-street-features.js';
import { containsPavingRing } from '../js/ede-road-surfaces.js';
import { EDE_DRIVING_CONTROL_EVIDENCE } from '../js/ede-driving-control-evidence.js';
import { EDE_DATA } from '../js/ede-geodata.js';
import { indexPathPaving } from '../js/ede-path-paving.js';

function load(name, packed = true) {
  const data = readFileSync(new URL('../assets/ede-' + name + '.json' + (packed ? '.gz' : ''), import.meta.url));
  return JSON.parse(packed ? gunzipSync(data) : data);
}
setEdeMotorwayLanes(load('motorway-lanes', false));
const grade = load('grade', false);
grade.sites.push(...load('motorway-grades', false).sites);
const network = buildRoadNetwork([], [], [], grade);
const asset = load('fitted-lanes');
if (!process.argv.includes('--without-fallbacks')) Object.assign(asset, load('lane-fallbacks'));
if (process.argv.includes('--before-repairs') || process.argv.includes('--before-profiles')) delete asset.profiles;
if (process.argv.includes('--before-repairs')) delete asset.repairs;
if (asset.profiles && !process.argv.includes('--before-ai')) asset.aiProfiles = load('lane-ai').groups;
if (asset.aiProfiles && !process.argv.includes('--before-markings')) asset.markings = load('markings');
const stats = bindEdeFittedLanes(network, asset, streetRoadKey);
if (asset.markings && (stats.markings.roads !== asset.markings.corrections.length ||
    stats.markings.turns !== asset.markings.turns.length || stats.markings.tapers !== asset.markings.tapers.length))
  throw Error('Stale 1GIS data ' + JSON.stringify(stats.markings));
if (asset.aiProfiles && stats.aerial !== asset.aiProfiles.flat().filter(row => row[2]).length)
  throw Error('Stale AI profiles: ' + JSON.stringify(stats));
if (stats.rejectedEdges || stats.rejectedConnectors) throw Error(JSON.stringify(stats));
bindApeldoornsewegCurves(network, streetRoadKey);

// By default check even unused lanes. Optionally restrict to the same lanes
// as the nearby traffic overlay, including scheduled buses.
const visible = new Map();
if (process.argv.includes('--debug-only')) {
  for (const e of network.edges) visible.set(e, new Set([...e.ambientLanes, ...e.vanLanes, ...e.refuseLanes]));
  const paths = prepareEdeBusPaths(load('bus-routes', false), network.edges, network.alternateBusMove);
  for (const { legs } of paths.values()) for (const { road, lane } of legs) visible.get(road).add(lane);
}
const included = (edge, lane) => !visible.size || !edge.unmodeledTunnel && visible.get(edge).has(lane);
const rings = new Set(EDE_DRIVING_CONTROL_EVIDENCE.roundabouts);
const marks = Map.groupBy(load('1gis-detail').features.filter(f =>
  f.type === 'marking' && /^(3 - 9 |9 - 3 |Blok)/.test(f.sourceType)), f => f.wayId);
const packs = ['road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving'].map(name => load(name));
const surfaces = packs.flatMap(pack => pack.surfaces);
const paving = indexPathPaving(surfaces, true);
const roads = new Map(EDE_DATA.roads.map(road => [road.id, road]));
const functions = new Map(surfaces.flatMap(s => s.polygons.map(p => [p, s.function])));
function paved(x, z) {
  return paving.at(x, z, 'motor');
}

// Keep the raw BGT audit unchanged. Explain missing samples separately
// using the game's own same-way fallback rectangles and coverage masks.
function evidence(edge, { x, z }) {
  for (const poly of paving.local(x, z)) {
    if (x < poly.left || x > poly.right || z < poly.top || z > poly.bottom) continue;
    const [outer, ...holes] = poly.rings;
    if (!containsPavingRing(outer, x, z) || holes.some(h => containsPavingRing(h, x, z))) continue;
    return functions.get(poly.rings);
  }
  const road = roads.get(edge.wayId);
  if (!road?.pts || road.layer || road.bridge || road.tunnel) return 'unverified';
  const pts = road.pts, half = (road.bgtWidth ?? road.bgt?.width ?? road.width ?? 6) / 2;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const dx = pts[i + 2] - pts[i], dz = pts[i + 3] - pts[i + 1], length = Math.hypot(dx, dz);
    if (length < 0.8 || packs.some(pack => pack.covered[road.id]?.includes(i / 2))) continue;
    const u = x - pts[i], v = z - pts[i + 1], s = (u * dx + v * dz) / length;
    if (s >= 0 && s <= length && Math.abs(v * dx - u * dz) <= half * length) return 'OSM fallback';
  }
  return 'unverified';
}

// Intersect the local lane normal with longitudinal dashed and block stripes.
// Ignore nearby ramps and other levels, and count only comparable stations.
function stripeDistance(edge, p) {
  let distance = Infinity;
  for (const mark of marks.get(edge.wayId) ?? []) {
    if (mark.level !== edge.layer) continue;
    for (let i = 1; i < mark.points.length; i++) {
      const [x, z] = mark.points[i - 1], dx = mark.points[i][0] - x, dz = mark.points[i][1] - z;
      const along = dx * p.dx + dz * p.dz;
      if (Math.abs(along) <= Math.hypot(dx, dz) * 0.95) continue;
      const t = ((p.x - x) * p.dx + (p.z - z) * p.dz) / along;
      if (t >= 0 && t <= 1) distance = Math.min(distance, Math.hypot(x + dx * t - p.x, z + dz * t - p.z));
    }
  }
  return distance;
}

const totals = {}, flags = [];
function record(category, edge, hits, samples, lane, points) {
  const row = totals[category] ??= { hits: 0, samples: 0, flagged: 0 };
  row.hits += hits;
  row.samples += samples;
  if (hits < 3 || hits < samples * 0.5) return;
  row.flagged++;
  let surface;
  if (points) {
    const bySurface = Map.groupBy(points, p => evidence(edge, p));
    const [name, group] = [...bySurface].sort((a, b) => b[1].length - a[1].length)[0];
    surface = group.length >= 0.8 * hits ? name : 'mixed';
  }
  flags.push({ category, road: edge.roadName || edge.roadRef, key: streetRoadKey(edge), lane, hits, samples, surface });
}
function pavement(edge, lane, length, pointAt, circulating) {
  const n = Math.max(1, Math.ceil(length / (circulating ? 1 : 4)));
  const outside = [], unknown = [];
  for (let i = 0; i <= n; i++) {
    const p = pointAt(length * i / n);
    if (paved(p.x, p.z)) continue;
    if ([-6, -4, -2, 2, 4, 6].some(o => paved(p.x - p.dz * o, p.z + p.dx * o))) outside.push(p);
    else unknown.push(p);
  }
  record(circulating ? 'roundabout' : 'beside motor pavement', edge, outside.length, n + 1 - unknown.length, lane, outside);
  record('no nearby motor pavement', edge, unknown.length, n + 1, lane, unknown);
}
// With --spacing check each two-way segment once, even when both lanes
// are paved. Keep the sign to detect paths crossing to the wrong side.
function checkSpacing(edge) {
  if (edge.layer || edge.bridge || edge.underpass || edge.lanes.length !== 1 || !edge.ambientLanes.length) return;
  const reverse = edge.to.out.find(o => o.to === edge.from && o.wayId === edge.wayId && o.layer === edge.layer);
  if (!reverse || edge.id >= reverse.id || reverse.lanes.length !== 1 || !reverse.ambientLanes.length) return;
  const category = 'opposing car lanes below 1.82 m';
  const row = totals[category] ??= { hits: 0, samples: 0, flagged: 0, pairs: 0 };
  const n = Math.max(1, Math.ceil(edge.len / 2));
  let minimum = Infinity, hits = 0;
  for (let i = 0; i <= n; i++) {
    const p = fittedLanePoint(edge, 0, edge.len * i / n, {});
    const q = projectFittedLane(reverse, 0, p.x, p.z, 0, reverse.len, {});
    const gap = (p.x - q.x) * q.dz - (p.z - q.z) * q.dx;
    if (gap < 1.82) hits++;
    minimum = Math.min(minimum, gap);
  }
  row.pairs++;
  row.samples += n + 1;
  row.hits += hits;
  if (!hits) return;
  row.flagged++;
  flags.push({ category, road: edge.roadName || edge.roadRef, key: streetRoadKey(edge), lane: 0,
    hits, samples: n + 1, minimum: +minimum.toFixed(3) });
}
const spacing = process.argv.includes('--spacing');
for (const edge of network.edges) {
  if (spacing) checkSpacing(edge);
  const ring = rings.has(edge.wayId);
  const reverse = edge.to.out.find(other => other.to === edge.from && other.layer === edge.layer);
  if (reverse && reverse.id > edge.id && included(edge, 0) && included(reverse, 0)) {
    let close = 0;
    for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
      const p = fittedLanePoint(edge, 0, t * edge.len, {});
      const q = projectFittedLane(reverse, 0, p.x, p.z, 0, reverse.len, {});
      if (Math.hypot(p.x - q.x, p.z - q.z) < 1) close++;
    }
    record('opposing lanes below 1 m', edge, close, 5, 0);
  }
  for (const lane of edge.lanes.keys()) {
    if (!included(edge, lane)) continue;
    const sample = s => fittedLanePoint(edge, lane, s, {});
    if (!edge.layer && !edge.bridge && !edge.underpass) pavement(edge, lane, edge.len, sample, ring);
    if (!marks.has(edge.wayId)) continue;
    const n = Math.max(1, Math.ceil(edge.len / 5));
    let close = 0, checked = 0;
    for (let i = 0; i <= n; i++) {
      const d = stripeDistance(edge, sample(edge.len * i / n));
      if (d < 8) checked++;
      if (d < 0.6) close++;
    }
    record((edge.motorway ? edge.roadRef : 'other') + ' stripe below 0.6 m', edge, close, checked, lane);
  }
  if (ring) for (const move of edge.ambientMoves) if (rings.has(move.to.wayId)) {
    for (const [i, j] of move.out.entries()) if (j >= 0) {
      const curve = network.connector(edge, i, move.to, j);
      if (curve.len > 0) pavement(edge, i, curve.len, s => network.curvePoint(curve, s, {}), true);
    }
  }
}
console.table(totals);
if (process.argv.includes('--report')) {
  const path = process.argv[process.argv.indexOf('--report') + 1];
  writeFileSync(path, JSON.stringify({ totals, flags }, null, 2) + '\n');
}
for (const [category, rows] of Map.groupBy(flags, f => f.category)) {
  const sorted = rows.sort((a, b) => b.hits - a.hits);
  console.log(category);
  if (rows[0].surface) console.log(Object.fromEntries([...Map.groupBy(rows, r => r.surface)].map(([k, v]) => [k, v.length])));
  console.table(process.argv.includes('--all') ? sorted : sorted.slice(0, 8));
}
