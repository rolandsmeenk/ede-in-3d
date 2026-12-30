// Sample the same fitted, directed paths as traffic before adding municipal 1GIS corrections.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildRoadNetwork } from '../js/road-network.js';
import { setEdeMotorwayLanes } from '../js/ede-motorway-lanes.js';
import { streetRoadKey as key } from '../js/ede-street-features.js';
import { bindEdeFittedLanes, bindApeldoornsewegCurves, fittedLanePoint } from '../js/ede-lane-geometry.js';
import { laneSections } from '../js/ede-lane-sections.js';

export function load(name, packed = true) {
  const data = readFileSync(new URL('../assets/ede-' + name + '.json' + (packed ? '.gz' : ''), import.meta.url));
  return JSON.parse(packed ? gunzipSync(data) : data);
}

export function networkWith(markings) {
  setEdeMotorwayLanes(load('motorway-lanes', false));
  const graph = buildRoadNetwork([], [], [], load('grade', false));
  const asset = { ...load('fitted-lanes'), ...load('lane-fallbacks'), aiProfiles: load('lane-ai').groups, markings };
  const stats = bindEdeFittedLanes(graph, asset, key);
  if (stats.rejectedEdges || stats.rejectedConnectors) throw Error(JSON.stringify(stats));
  if (markings && (stats.markings.roads !== markings.corrections.length ||
      stats.markings.turns !== markings.turns.length || stats.markings.tapers !== markings.tapers.length))
    throw Error('Stale 1GIS data ' + JSON.stringify(stats.markings));
  bindApeldoornsewegCurves(graph, key);
  return graph;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const graph = networkWith();
  const roads = graph.edges.filter(e => e.wayId && !e.unmodeledTunnel).map(e => {
    const n = Math.ceil(e.len / 1.5);
    return { key: key(e), way: e.wayId, name: e.roadName || e.roadRef, level: e.layer, len: e.len,
      bridge: !!e.bridge, tunnel: !!e.underpass, signal: !!e.to.signal && !e.to.shape,
      fixed: !!(e.stopBar || laneSections[key(e)]), fast: e.laneDefinition.fast,
      lanes: e.lanes.map((_, lane) => Array.from({ length: n+1 }, (_, i) => {
        const p = fittedLanePoint(e, lane, i*e.len/n, {});
        return [+p.x.toFixed(3), +p.z.toFixed(3)];
      })) };
  });
  writeFileSync(process.argv[2], JSON.stringify(roads));
}
