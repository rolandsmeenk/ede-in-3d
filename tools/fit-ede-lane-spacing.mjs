// Run after baking the lane assets. A good centre-pavement score can
// still hide two opposing paths on the same side of a road.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { load } from './ede-1gis-network.mjs';
import { repairLanes } from './ede-lane-repairs.mjs';
import { buildRoadNetwork } from '../js/road-network.js';
import { bindEdeFittedLanes } from '../js/ede-lane-geometry.js';
import { laneSections } from '../js/ede-lane-sections.js';
import { setEdeMotorwayLanes } from '../js/ede-motorway-lanes.js';
import { streetRoadKey as key } from '../js/ede-street-features.js';
import { indexPathPaving } from '../js/ede-path-paving.js';

const grade = load('grade', false);
grade.sites.push(...load('motorway-grades', false).sites);
setEdeMotorwayLanes(load('motorway-lanes', false));
const extra = load('lane-fallbacks'), markings = load('markings');
const asset = { ...load('fitted-lanes'), ...extra, aiProfiles: load('lane-ai').groups, markings };
const paving = indexPathPaving(['road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving']
  .flatMap(name => load(name).surfaces), true);

function fitted() {
  const graph = buildRoadNetwork([], [], [], grade);
  const stats = bindEdeFittedLanes(graph, asset, key);
  if (stats.rejectedEdges || stats.rejectedConnectors || stats.profiled !== extra.profiles.flat().length ||
      stats.aerial !== asset.aiProfiles.flat().filter(p => p[2]).length ||
      stats.markings.roads !== markings.corrections.length || stats.markings.tapers !== markings.tapers.length ||
      stats.markings.turns !== markings.turns.length) throw Error(JSON.stringify(stats));
  return graph;
}

const protectedKeys = new Set([
  ...Object.keys(laneSections), ...Object.keys(asset.edges), ...Object.keys(extra.repairs),
  ...[...extra.profiles, ...asset.aiProfiles].flat().map(([k]) => k),
  ...markings.corrections.map(c => c.key), ...markings.tapers.flatMap(t => [t.from, t.to]),
  ...markings.turns.flatMap(([from, , to]) => [from, to]),
]);
const network = fitted();
const eligible = e => e.ambientLanes.length && e.driveLanes?.length === 1 && e.laneDefinition.totalCount === 2 &&
  !e.stopBar && !e.layer && !e.bridge && !e.underpass && !e.laneDefinition.fast && !protectedKeys.has(key(e));
const adjusted = repairLanes(network, asset, grade, paving, eligible, { spacing: true });
for (const [k, rows] of Object.entries(adjusted)) {
  if (extra.fallbacks[k]) extra.fallbacks[k] = rows;
  else extra.repairs[k] = rows;
}
fitted();
const names = new Set(network.edges.filter(e => adjusted[key(e)]).map(e => e.roadName).filter(Boolean));
console.log(names.size, 'named streets with improved separation');
if (process.argv.includes('--write')) {
  writeFileSync(new URL('../assets/ede-lane-fallbacks.json.gz', import.meta.url),
    gzipSync(JSON.stringify(extra), { level: 9 }));
}
