// Run after changing the tree inventory, AI, woodland or canopy assets.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { decodeEdeTrees, decodeEdeTreeTypes, decodeEdeWoodland, registeredTreeSite,
  treeDisplayPosition, woodlandSampleSite } from '../js/ede-tree-data.js';
import { decodeStreetClearance } from '../js/ede-street-clearance.js';
import { decodeTreeInventoryAI, decodeTreeLidarAI } from '../js/ede-tree-ai.js';
import { decodeLidarTile, enrichTreeSizes, lidarTreeFamily, lidarTreePrediction } from '../js/ede-lidar-trees.js';
import { regionalTreeProfiles, treeModelResolver } from '../js/ede-tree-types.js';
import { NO_CROWNS, packCanopySeason, PROFILE_COUNT } from '../js/ede-canopy-seasons.js';

const asset = path => new URL('../assets/' + path, import.meta.url);
function read(path) {
  const bytes = readFileSync(asset(path));
  return path.endsWith('.gz') ? gunzipSync(bytes) : bytes;
}
const binary = path => new Uint8Array(read(path)).buffer;
const json = path => JSON.parse(read(path));
const { cover: { bounds }, northernTreeSamples } = json('ede-forest-canopy/manifest.json');
const { tiles, audit, tileMeters, count } = json('ede-lidar-trees/manifest.json');
const { coverAt } = decodeEdeWoodland(binary('ede-woodland.bin.gz'));
const types = decodeEdeTreeTypes(json('ede-tree-types.json.gz'));
const clearance = decodeStreetClearance(json('ede-street-clearance.json.gz'));
const inventory = decodeEdeTrees(binary('ede-trees-expanded.bin'));
enrichTreeSizes(inventory, binary('ede-lidar-trees/sizes.bin'), audit.enriched);
const ai = decodeTreeInventoryAI(binary('ede-tree-ai/inventory.bin.gz'));
const predictions = decodeTreeLidarAI(binary('ede-tree-ai/lidar.bin.gz'));
const profiles = regionalTreeProfiles();
const models = treeModelResolver(profiles);

const [west, north, east, south] = bounds, step = 10;
const width = (east - west) / step + 1, height = (south - north) / step + 1;
const grid = new Uint8Array(width * height);
const ratios = new Uint8Array(Math.ceil(grid.length / 4));
const weights = new Float32Array(grid.length * PROFILE_COUNT);
const counts = { inventory: 0, north: 0, samples: 0, lidar: 0, ai: 0, points: 0, mixed: 0 };
// Distribute projected crown area over the four surrounding grid vertices.
// All canopy tile levels share this lattice, including vertices on tile boundaries.
function add(x, z, diameter, group, source, predicted) {
  if (x < west || z < north || x > east || z > south) return;
  const u = (x - west) / step, v = (z - north) / step;
  const col = Math.min(width - 2, Math.floor(u)), row = Math.min(height - 2, Math.floor(v));
  const dx = u - col, dz = v - row, area = diameter ** 2;
  const i = (row * width + col) * PROFILE_COUNT + group;
  weights[i] += area * (1 - dx) * (1 - dz);
  weights[i + PROFILE_COUNT] += area * dx * (1 - dz);
  weights[i + width * PROFILE_COUNT] += area * (1 - dx) * dz;
  weights[i + (width + 1) * PROFILE_COUNT] += area * dx * dz;
  counts[source]++;
  if (predicted) counts.ai++;
}

function addSite(site, source) {
  const { sp, seasonProfile, predicted } = models.site(site);
  const diameter = site.crownWidth || site.height * profiles[sp].crownRatio;
  add(site.x, site.z, diameter, seasonProfile, source, predicted !== undefined);
}

const northTrees = json('ede-north-v1.json.gz').trees.map(({ x, z, h }) => ({ x, z, height: h, species: 255 }));
for (const rows of [inventory, northTrees]) {
  for (const tree of rows) {
    const verge = treeDisplayPosition(tree, clearance);
    if (verge === null) continue;
    const site = registeredTreeSite(tree, 0, types, ai, coverAt);
    if (verge) [site.x, site.z] = verge;
    addSite(site, rows === inventory ? 'inventory' : 'north');
  }
}
for (const [x, z, h] of northernTreeSamples) {
  if (h >= 4 && h <= 40) addSite(woodlandSampleSite(x, z, h, 0, ai, coverAt), 'samples');
}

if (predictions.count !== count) throw new Error('Rebuild AHN6 predictions first');
for (const [tx, tz, n] of tiles) {
  const view = decodeLidarTile(binary(`ede-lidar-trees/${tx}_${tz}.bin`), tx, tz, n);
  const scores = predictions.scores(tx, tz, view);
  if (!scores) throw new Error(`Stale AHN6 predictions in ${tx}_${tz}`);
  for (let k = 0, i = 12; k < n; k++, i += 6) {
    const x = tx * tileMeters + view.getUint16(i, true) / 10;
    const z = tz * tileMeters + view.getUint16(i + 2, true) / 10;
    const h = view.getUint8(i + 4) / 5, diameter = view.getUint8(i + 5) / 10;
    const cover = coverAt(x, z);
    const model = lidarTreePrediction(cover, predictions, scores, k);
    const sp = models.lidar(lidarTreeFamily(x, z, cover), x, z, h, diameter, model);
    add(x, z, diameter, profiles[sp].seasonProfile, 'lidar', model);
  }
}

for (let i = 0; i < grid.length; i++) {
  const code = packCanopySeason(weights, i * PROFILE_COUNT);
  grid[i] = code & 255;
  ratios[i >> 2] |= (code >> 8) << ((i & 3) * 2);
  if (code === NO_CROWNS) continue;
  counts.points++;
  if ((code & 15) !== ((code >> 4) & 15)) counts.mixed++;
}
const header = Buffer.from(JSON.stringify({ version: 2, bounds, step, counts }));
const size = Buffer.alloc(4);
size.writeUInt32LE(header.length);
const result = gzipSync(Buffer.concat([size, header, grid, ratios]), { level: 9 });
const file = asset('ede-forest-canopy/seasons.bin.gz');
if (process.argv.includes('--check')) {
  if (!read('ede-forest-canopy/seasons.bin.gz').equals(gunzipSync(result))) throw new Error('Stale canopy seasons');
} else writeFileSync(file, result);
console.log({ counts, bytes: result.length });
