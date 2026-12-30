// Sample the exact pre-AI traffic geometry for photo selection and calibration.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildRoadNetwork } from '../js/road-network.js';
import { setEdeMotorwayLanes } from '../js/ede-motorway-lanes.js';
import { bindApeldoornsewegCurves, bindEdeFittedLanes, fittedLanePoint, profileAnchor } from '../js/ede-lane-geometry.js';
import { streetRoadKey as key } from '../js/ede-street-features.js';
import { indexPathPaving } from '../js/ede-path-paving.js';
import { EDE_DRIVING_CONTROL_EVIDENCE } from '../js/ede-driving-control-evidence.js';
import { laneSections } from '../js/ede-lane-sections.js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function baseline() {
  function load(name, packed = true) {
    const data = readFileSync(new URL('../assets/ede-' + name + '.json' + (packed ? '.gz' : ''), import.meta.url));
    return JSON.parse(packed ? gunzipSync(data) : data);
  }
  setEdeMotorwayLanes(load('motorway-lanes', false));
  const network = buildRoadNetwork([], [], [], load('grade', false));
  const asset = { ...load('fitted-lanes'), ...load('lane-fallbacks') };
  const stats = bindEdeFittedLanes(network, asset, key);
  // The graph binder isolates stale surveyed junctions. Every target must
  // still match its inference anchor before it can enter the AI pass.
  if (stats.rejectedEdges || stats.rejectedConnectors) throw Error('Stale lane fit: ' + JSON.stringify(stats));
  if (stats.profiled !== asset.profiles.flat().length) console.warn('Superseded BGT profiles',
    asset.profiles.flat().length - stats.profiled);
  bindApeldoornsewegCurves(network, key);
  const surfaces = ['road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving']
    .flatMap(name => load(name).surfaces);
  const paving = indexPathPaving(surfaces, true);
  const avoid = new Set([...EDE_DRIVING_CONTROL_EVIDENCE.roundabouts,
    ...load('1gis-detail').features.filter(f => f.type === 'marking').map(f => f.wayId)]);
  function protectedRoad(e) {
    return e.layer || e.bridge || e.underpass || e.stopBar || e.sharedApproach || e.laneDefinition.fast ||
      avoid.has(e.wayId) || e.roadName === 'Apeldoornseweg' || laneSections[key(e)] || asset.edges[key(e)] ||
      e.laneDefinition.bikes.some(b => b.kind === 'lane') || e.fittedLanes?.some(p => p && !p.mapped);
  }
  return { network, paving, protectedRoad };
}

export function targets(report) {
  const flags = report.flags.filter(f => ['beside motor pavement', 'no nearby motor pavement'].includes(f.category));
  return Map.groupBy(flags, f => f.key + '/' + f.lane);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [report, out] = process.argv.slice(2);
  const { network, paving, protectedRoad } = baseline();
  const issues = targets(JSON.parse(readFileSync(report)));
  const roads = [], controls = [];
  for (const e of network.edges) {
    const name = key(e);
    function point(lane, s) {
      const { x, z, dx, dz } = fittedLanePoint(e, lane, s, {});
      return [x, z, dx, dz].map(x => +x.toFixed(5));
    }
    for (const lane of e.lanes.keys()) {
      if (!issues.has(name + '/' + lane)) continue;
      const n = Math.ceil(e.len);
      roads.push({ key: name, lane, anchor: profileAnchor(e),
        points: Array.from({ length: n + 1 }, (_, i) => point(lane, e.len * i / n)) });
    }
    // One direction per physical stretch. Only use controls with known pavement.
    if (protectedRoad(e) || e.len < 16 || e.lanes.length !== 1 || issues.has(name + '/0') ||
        e.to.out.some(r => r.to === e.from && r.layer === e.layer && r.id < e.id)) continue;
    const steps = Math.ceil(e.len / 2);
    const points = Array.from({ length: steps + 1 }, (_, i) => point(0, e.len * i / steps));
    if (points.every(([x, z]) => paving.at(x, z, 'motor'))) controls.push(points);
  }
  if (!roads.length || roads.length !== issues.size) throw Error('Incomplete or ambiguous target set');
  console.log(roads.length, 'targets,', controls.length, 'control lanes');
  writeFileSync(out, JSON.stringify({ roads, controls }));
}
