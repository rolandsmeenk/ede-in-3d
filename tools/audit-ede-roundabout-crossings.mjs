// Compare the pedestrian graph and vehicle yielding controls with the street
// survey. Multiple records can describe one crossing over a divided approach.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { EDE_DATA } from '../js/ede-geodata.js';
import { buildRoadNetwork } from '../js/road-network.js';
import { getEdeRoadSurfaces } from '../js/ede-road-surfaces.js';
import { setEdeMotorwayLanes } from '../js/ede-motorway-lanes.js';
import { indexStreetFeatures } from '../js/ede-street-features.js';
import { createEdeDrivingControls } from '../js/ede-driving-controls.js';
import { roundaboutSites } from '../js/ede-roundabout-crossings.js';

const read = name => readFileSync(new URL('../assets/ede-' + name, import.meta.url));
const packed = name => JSON.parse(gunzipSync(read(name + '.json.gz')));
const packs = ['road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving'];
getEdeRoadSurfaces().surfaces = packs.flatMap(name => packed(name).surfaces);
setEdeMotorwayLanes(JSON.parse(read('motorway-lanes.json')));
const features = indexStreetFeatures(packed('street-features'));
const network = buildRoadNetwork([], [], [], JSON.parse(read('grade.json')), features.signs, features.crossings);
const controls = createEdeDrivingControls(features, network);
const sites = roundaboutSites(EDE_DATA.roads, features.crossings);
const tracks = [], existing = new Set(), linked = new Map(), directions = new Map();
network.activeTravel.foot(0, 0, Math.SQRT2 * Math.max(...EDE_DATA.meta.travelBounds.map(Math.abs)), tracks);
for (const t of tracks) {
  for (const links of t.links) for (const path of links) for (const { track, dir } of path) {
    if (track.crossing?.featureIds) directions.set(track, (directions.get(track) ?? 0) | (dir > 0 ? 1 : 2));
  }
  if (!t.crossing) continue;
  for (const id of controls.pathCrossings(t, 1)) {
    if (!controls.pathCrossings(t, -1).includes(id)) continue;
    if (t.crossing.featureIds) linked.set(id, t);
    else existing.add(id);
  }
}
for (const track of tracks) for (const id of track.crossing?.featureIds ?? []) {
  if (directions.get(track) !== 3 || linked.get(id) !== track || existing.has(id)) {
    throw Error('Missing approach, duplicate or unbound zebra ' + id);
  }
}
const unresolved = [];
const report = sites.map(({ roads, crossings }) => {
  const points = roads.flatMap(r => r.pts);
  const center = k => {
    const values = points.filter((_, i) => i % 2 === k);
    return Math.round((Math.min(...values) + Math.max(...values)) / 2);
  };
  const ids = crossings.map(c => c.id);
  const added = ids.filter(id => linked.has(id));
  const pending = crossings.filter(c => !linked.has(c.id) && !existing.has(c.id));
  for (const c of pending) unresolved.push({ id: c.id, street: c.street, match: c.match, x: c.x, z: c.z });
  return { x: center(0), z: center(1), streets: [...new Set(crossings.map(c => c.street).filter(Boolean))].join(', '),
    records: ids.length, existing: ids.filter(id => existing.has(id)).length, addedRecords: added.length,
    newPaths: new Set(added.map(id => linked.get(id))).size, pending: pending.length };
});
console.table(report);
console.log({ roundabouts: sites.length, withRecords: report.filter(s => s.records).length,
  withNewPaths: report.filter(s => s.newPaths).length, newPaths: directions.size, addedRecords: linked.size,
  pending: unresolved.length });
if (process.argv.includes('--all')) console.table(unresolved);
