// Bake the long-range part of ambient lighting and the distance to natural
// shores once. Both maps use the same metre grid as the AHN and OSM assets.
import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { EDE_DATA } from '../js/ede-geodata.js';
import { loadTerrain, terrainHeightAt } from '../js/terrain.js';
import { loadEdePondLevels, FRANKENENG_GAUGES } from '../js/ede-water-levels.js';

globalThis.fetch = async url => new Response(await readFile(url));
const [, levels] = await Promise.all([loadTerrain({ expanded: true }), loadEdePondLevels()]);
const SIDE = 32, STRIDE = SIDE + 2;
const [west, north, east, south] = EDE_DATA.meta.travelBounds;

// Each occupied tile has a one-texel gutter sampled from the adjacent
// tile's world coordinates. Page (0,0) is reserved for open space.
async function bake(name, step, channels, populate, render) {
  const span = step * SIDE;
  const x0 = Math.floor(west / span) - 1, z0 = Math.floor(north / span) - 1;
  const cols = Math.ceil(east / span) - x0 + 1, rows = Math.ceil(south / span) - z0 + 1;
  const tiles = new Map();
  populate((minX, minZ, maxX, maxZ, feature) => {
    for (let z = Math.max(z0, Math.floor(minZ / span)); z <= Math.min(z0 + rows - 1, Math.floor(maxZ / span)); z++) {
      for (let x = Math.max(x0, Math.floor(minX / span)); x <= Math.min(x0 + cols - 1, Math.floor(maxX / span)); x++) {
        const key = (z - z0) * cols + x - x0;
        if (!tiles.has(key)) tiles.set(key, { x: x * span, z: z * span, features: [] });
        tiles.get(key).features.push(feature);
      }
    }
  });
  const index = Buffer.alloc(cols * rows * 2);
  const across = Math.ceil(Math.sqrt(tiles.size + 1));
  if (across > 240) throw Error('Surface atlas exceeds 8192 pixels');
  const width = across * STRIDE;
  const atlas = Buffer.alloc(width * width * channels);
  let slot = 0;
  for (const [key, tile] of tiles) {
    const data = render(tile, step);
    if (!data) continue;
    slot++;
    const u = slot % across, v = Math.floor(slot / across);
    index[2 * key] = u;
    index[2 * key + 1] = v;
    const stride = STRIDE * channels;
    for (let j = 0; j < STRIDE; j++) {
      atlas.set(data.subarray(j * stride, (j + 1) * stride), ((v * STRIDE + j) * width + u * STRIDE) * channels);
    }
  }
  const header = Buffer.from(new Int32Array([1, step * 100, x0, z0, cols, rows, width, channels]).buffer);
  const packed = gzipSync(Buffer.concat([header, index, atlas]), { level: 9 });
  await writeFile(new URL('../assets/ede-' + name + '.bin.gz', import.meta.url), packed);
  console.log(name, slot, 'tiles', width, 'px', atlas.length, 'bytes;', packed.length, 'compressed');
}

function inside(ring, x, z) {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const a = ring[i + 1], b = ring[j + 1];
    if ((a > z) !== (b > z) && x < ring[i] + (z - a) * (ring[j] - ring[i]) / (b - a)) hit = !hit;
  }
  return hit;
}

const reach = 36;
const rays = Array.from({ length: 16 }, (_, i) => {
  const angle = i * Math.PI / 8;
  return [1, 2, 3, 4, 6, 8, 11].map(d => {
    const dx = Math.round(d * Math.cos(angle)), dz = Math.round(d * Math.sin(angle));
    return { dx, dz, distance: Math.hypot(dx, dz) * 3 };
  });
});
await bake('sky-view', 3, 2, add => {
  for (const b of EDE_DATA.buildings) {
    if (!(b.h > 1) || b.kind === 'roof') continue;
    const xs = b.ring.filter((_, i) => i % 2 === 0), zs = b.ring.filter((_, i) => i % 2);
    const x = Math.min(...xs), z = Math.min(...zs), X = Math.max(...xs), Z = Math.max(...zs);
    add(x - reach, z - reach, X + reach, Z + reach, { b, x, z, X, Z,
      top: terrainHeightAt((x + X) / 2, (z + Z) / 2) + b.h });
  }
}, ({ x, z, features }, step) => {
  const pad = reach / step, size = STRIDE + 2 * pad;
  const left = x - (pad + 0.5) * step, top = z - (pad + 0.5) * step;
  const roofs = new Float32Array(size * size).fill(-Infinity);
  for (const f of features) {
    const first = Math.max(0, Math.ceil((f.x - left) / step));
    for (let j = Math.max(0, Math.ceil((f.z - top) / step)); j < size && top + j * step <= f.Z; j++) {
      for (let i = first; i < size && left + i * step <= f.X; i++) {
        const px = left + i * step, pz = top + j * step;
        if (inside(f.b.ring, px, pz) && !f.b.holes?.some(h => inside(h, px, pz))) {
          roofs[j * size + i] = Math.max(roofs[j * size + i], f.top);
        }
      }
    }
  }
  const data = new Uint8Array(STRIDE * STRIDE * 2);
  let covered = false;
  for (let j = 0; j < STRIDE; j++) for (let i = 0; i < STRIDE; i++) {
    const k = (j + pad) * size + i + pad;
    const ground = terrainHeightAt(x + (i - 0.5) * step, z + (j - 0.5) * step);
    let blocked = 0;
    for (const ray of rays) {
      let slope = 0;
      for (const sample of ray) {
        const roof = roofs[k + sample.dz * size + sample.dx];
        slope = Math.max(slope, (roof - ground - 0.75) / sample.distance);
      }
      // Cosine-weighted blocked fraction of a horizontal hemisphere.
      blocked += slope * slope / (1 + slope * slope);
    }
    const p = 2 * (j * STRIDE + i);
    data[p] = Math.round(blocked / rays.length * 63) * 4;
    data[p + 1] = Math.max(0, Math.min(255, Math.round((ground + 32) * 2)));
    if (data[p]) covered = true;
  }
  return covered ? data : null;
});

await bake('pond-edges', 0.75, 1, add => {
  for (const w of EDE_DATA.water) {
    if (!levels.has(w.id) || !['water', 'lake', 'pond'].includes(w.kind) ||
        FRANKENENG_GAUGES.some(g => g.waterId === w.id)) continue;
    for (const ring of [w.ring, ...(w.holes || [])]) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const x = ring[i], z = ring[i + 1], X = ring[j], Z = ring[j + 1];
        add(Math.min(x, X) - 5, Math.min(z, Z) - 5, Math.max(x, X) + 5, Math.max(z, Z) + 5, { x, z, X, Z });
      }
    }
  }
}, ({ x, z, features }, step) => {
  const data = new Uint8Array(STRIDE * STRIDE);
  for (const edge of features) {
    const dx = edge.X - edge.x, dz = edge.Z - edge.z, len2 = dx * dx + dz * dz || 1;
    for (let j = 0; j < STRIDE; j++) for (let i = 0; i < STRIDE; i++) {
      const u = x + (i - 0.5) * step - edge.x, v = z + (j - 0.5) * step - edge.z;
      const t = Math.max(0, Math.min(1, (u * dx + v * dz) / len2));
      const distance = Math.sqrt((u - dx * t) ** 2 + (v - dz * t) ** 2);
      const k = j * STRIDE + i;
      data[k] = Math.max(data[k], Math.round(255 * (1 - distance / 4)));
    }
  }
  return data.some(Boolean) ? data : null;
});
