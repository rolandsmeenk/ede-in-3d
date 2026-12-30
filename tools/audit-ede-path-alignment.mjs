// Compare the same access graph with and without the shipped BGT paving.
// No scene obstacles. A path can legitimately share another surface class.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { EDE_DATA } from '../js/ede-geodata.js';
import { buildEdeActiveTravel } from '../js/ede-active-travel.js';
import { indexPathPaving } from '../js/ede-path-paving.js';

const read = name => readFileSync(new URL('../assets/ede-' + name, import.meta.url));
const grade = JSON.parse(read('grade.json'));
const packs = ['road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving'];
const surfaces = packs.flatMap(name => JSON.parse(gunzipSync(read(name + '.json.gz'))).surfaces);
const paving = indexPathPaving(surfaces, true);
const radius = Math.max(...EDE_DATA.meta.travelBounds.map(Math.abs)) * Math.SQRT2;
const areas = [['Full map', 0, 0, radius], ['Rembrandtlaan', -1301.3, 3225.3, 50]];
const rows = [];
for (const [fit, data] of [['before', []], ['after', surfaces]]) {
  const graph = buildEdeActiveTravel(EDE_DATA, grade, { surfaces: data });
  for (const [area, x, z, reach] of areas) for (const mode of ['foot', 'bikes']) {
    const tracks = [];
    graph[mode](x, z, reach, tracks);
    const row = { area, mode, fit, samples: 0, foot: 0, bikes: 0, motor: 0, island: 0, access: 0,
      unknown: 0, crossings: 0, deadEnds: 0 };
    for (const t of tracks) {
      for (const end of [0, 1]) if (t.allowed[1 - end] && !t.links[end].length) row.deadEnds++;
      if (t.crossing) row.crossings++;
      if (t.crossing || t.layer || t.structure || t.noSpawn) continue;
      if (mode === 'foot' && !['sidewalk', 'cycleway', 'path', 'footway', 'pedestrian'].includes(t.kind)) continue;
      for (let s = 0.5; s < t.len; s++) {
        const px = t.ax + t.ux * s, pz = t.az + t.uz * s;
        if ((px - x) ** 2 + (pz - z) ** 2 > reach ** 2) continue;
        row.samples++;
        row[paving.at(px, pz) ?? 'unknown']++;
      }
    }
    row.onTarget = (100 * row[mode] / row.samples).toFixed(1) + '%';
    rows.push(row);
  }
}
console.table(rows);
