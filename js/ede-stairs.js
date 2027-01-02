import * as THREE from 'three/webgpu';
import { CivicBatch } from './ede-civic-landmarks.js';
import { readMapAsset } from './ede-geodata.js';
import { edePoints, edePolygonGeometry, edeSurfaceCuts, EDE_RENDER_CELL } from './ede-geometry.js';
import { gradeCuts, gradeDeckAt, gradeProfileAt, structureGradeAt } from './ede-grade.js';
import { getExpansionTerrain, getTerrain, setStairTerrain, terrainHeightAt } from './terrain.js';

const REEHORST = 'G0228.fe246f2d87b5d6d6e0400a0a35020533';
const PALETTE = {
  'beton element': 0xaaa79f, betonstraatstenen: 0x98948d, cementbeton: 0xa4a49f,
  tegels: 0xb3ada2, 'gebakken klinkers': 0x995f4a, 'half verhard': 0x97836a,
  'open verharding': 0xa09a8e, 'gesloten verharding': 0x888886,
};
const clamp = THREE.MathUtils.clamp;
export const loadEdeStairs = () => readMapAsset(new URL('../assets/ede-stairs.json.gz', import.meta.url));

// The native AHN grid resolves stairs that the 5/12 m game terrain smooths
// away. Fit the first and last tread to the adjoining walkways, retaining
// the measured rise where possible and keeping a positive riser in between.
function flightProfile({ id, line, midY, rise, treads, layer, outline, support, approachDeck }, access, structures) {
  const [ax, az, bx, bz] = line, count = treads.length;
  const length = Math.hypot(bx - ax, bz - az);
  const nx = (az - bz) / length, nz = (bx - ax) / length;
  const across = (x, z) => (x - ax) * nx + (z - az) * nz;
  const offsets = edePoints(outline[0]).map(p => across(p.x, p.z));
  const left = Math.min(...offsets), right = Math.max(...offsets);
  const ground = (x, z) => terrainHeightAt(x, z) + 0.065;
  const a = ground(ax, az), b = ground(bx, bz);
  let low = midY - rise / 2 + rise / count, high = midY + rise / 2;
  let fall = 0;
  if (layer === 0) {
    // Broad stairways follow the crossfall of their frontage.
    const side = t => ground((ax + bx) / 2 + nx * t, (az + bz) / 2 + nz * t);
    if (right - left > 3) fall = clamp((side(right) - side(left)) / (right - left), -0.06, 0.06);
    const relief = rise * (count - 1) / count;
    const span = clamp(relief, Math.max(0, b - a - 0.18), Math.max(0, b - a + 0.32));
    const delta = count === 1 ? 0 : clamp(span, Math.min(0.10, relief), (count - 1) * 0.21);
    const center = (a + b) / 2;
    const shift = clamp(midY - center, -0.04, 0.04);
    low = center + shift - delta / 2 + (count === 1 ? 0.08 : 0.025);
    high = low + delta;
    const approach = structures?.deckProfiles.get(approachDeck);
    if (approach) {
      low = Math.max(low, approach(ax, az) + 0.075);
      high = Math.max(high, low + 0.08);
      fall = 0;
    } else if (access) {
      low = access.y + rise / count;
      high = b + 0.06;
    } else if (id === REEHORST) {
      high = -1.64; // Revolving door landing in ede-venue-landmarks.js.
      low = Math.min(a + 0.12, high - 0.08);
      fall = 0;
    }
  } else if (id.startsWith('L0004.')) {
    // The railway survey describes the upper level. Don't excavate through
    // the passenger tunnel or use its floor as a platform elevation.
    const slab = structures?.platforms.find(p => p.id === support);
    const deck = (x, z) => Math.max(ground(x, z), structureGradeAt(x, z, 'raised-platform') ?? -Infinity,
      slab?.renderedHeight?.(x, z) ?? -Infinity);
    // A flight through a gap in the platform can start below the rail level.
    const start = slab ? deck(ax, az) : ground(ax, az), end = deck(bx, bz);
    low = Math.max(low, start + Math.max(0, end - start) / count + 0.04);
    high = Math.max(high, end + 0.04, low + 0.08);
    // The fitted station crossing can start part-way along a flight.
    // Raise the intersecting treads and distribute the rise back down.
    const levels = treads.map((_, i) => {
      const t = (i + 0.5) / count;
      const crossing = gradeDeckAt(ax + (bx - ax) * t, az + (bz - az) * t);
      return Math.max(low + (high - low) * i / Math.max(1, count - 1), (crossing ?? -Infinity) + 0.08);
    });
    for (let i = 1; i < count; i++) levels[i] = Math.max(levels[i], levels[i - 1] + 0.05);
    for (let i = count - 2; i >= 0; i--) levels[i] = Math.max(levels[i], levels[i + 1] - 0.20);
    return i => levels[i];
  } else {
    const span = structures?.platforms.find(p => p.id === support);
    if (span) {
      low = a + 0.10;
      high = span.height(bx, bz);
    } else {
      const deck = structures?.deckProfiles.get(support);
      low = Math.max(low, a + 0.08, (deck?.(ax, az) ?? -Infinity) + 0.045);
      high = Math.max(high, low + 0.10);
    }
  }
  return (i, x, z) => low + (high - low) * i / Math.max(1, count - 1) + fall * across(x, z);
}

function buildFlight(batch, stair, platforms, access, structures) {
  const { id, treads, layer } = stair;
  const y = flightProfile(stair, access, structures);
  const color = new THREE.Color(PALETTE[stair.material] ?? 0x98968f);
  const riser = color.clone().multiplyScalar(0.64);
  const edge = color.clone().lerp(new THREE.Color(0xf1ebda), 0.25);
  const at = (p, h) => [p.x, h, p.z];
  const sides = new Map();
  for (const [i, parts] of treads.entries()) {
    const height = (x, z) => y(i, x, z);
    for (const part of parts) {
      const [outer, ...holes] = part.map(edePoints);
      const rings = [outer, ...holes];
      platforms.push({ id: 'stair-' + id + '-' + i, outer, holes, height });
      batch.polygon(rings.map(ring => ring.map(p => at(p, height(p.x, p.z)))), color);
      if (layer) batch.polygon(rings.map(ring => ring.map(p => at(p, height(p.x, p.z) - 0.22))), riser);
      // An edge shared with the previous course needs just one riser.
      for (const ring of rings) for (let j = 0; j < ring.length; j++) {
        const a = ring[j], b = ring[(j + 1) % ring.length];
        const from = a.x + '/' + a.z, to = b.x + '/' + b.z;
        const key = from < to ? from + '/' + to : to + '/' + from;
        const below = sides.get(key);
        if (!below) {
          sides.set(key, { a, b, height });
          continue;
        }
        sides.delete(key);
        const ay = height(a.x, a.z), by = height(b.x, b.z);
        const baseA = below.height(a.x, a.z), baseB = below.height(b.x, b.z);
        if (layer) batch.quad(at(a, ay - 0.22), at(b, by - 0.22), at(b, baseB - 0.22), at(a, baseA - 0.22), riser);
        const lip = Math.min(0.023, (ay - baseA) * 0.35);
        batch.quad(at(b, by), at(a, ay), at(a, ay - lip), at(b, by - lip), edge);
        batch.quad(at(b, by - lip), at(a, ay - lip), at(a, baseA), at(b, baseB), riser);
      }
    }
  }
  // Close the entire outline, including holes, to the cut terrain. Subdivide
  // long sides so the skirt follows the slope between the two corners.
  for (const { a, b, height } of sides.values()) {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.8);
    // Close the sides of a tunnel entrance up to the retaining wall.
    // Keep the transverse edge at the foot of the stairs open.
    const [ax, az, bx, bz] = stair.line;
    const cheek = access && Math.abs((b.x - a.x) * (bx - ax) + (b.z - a.z) * (bz - az)) >
      0.5 * Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(bx - ax, bz - az);
    const section = t => {
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const path = access && gradeProfileAt(x, z, 'foot', undefined, access.y, access.id);
      const h = height(x, z), ground = terrainHeightAt(x, z);
      const rim = cheek ? ground + 0.22 : (path?.y ?? ground) + 0.015;
      return [[x, layer ? h : Math.max(h, rim), z],
        [x, layer ? h - 0.22 : Math.min(h, (path?.y ?? ground) - 0.15), z]];
    };
    let [top, bottom] = section(0);
    for (let i = 1; i <= n; i++) {
      const [next, base] = section(i / n);
      batch.quad(next, top, bottom, base, riser);
      top = next;
      bottom = base;
    }
  }
}

export function buildEdeStairs(scene, asset, structures) {
  if (asset?.version !== 1 || !Array.isArray(asset.stairs)) throw new Error('Invalid BGT stair asset');
  const group = new THREE.Group(), platforms = [], cuts = [], batches = new Map();
  group.name = 'Ede BGT stairs';
  const town = getTerrain(), expanded = getExpansionTerrain();
  // Leave the surveyed tracks, bridges and underpasses on their fitted grades.
  const terrainCells = setStairTerrain(asset.approaches, (x, z) => gradeCuts({
    minX: x - 0.35, maxX: x + 0.35, minZ: z - 0.35, maxZ: z + 0.35,
  }).some(cut => cut.planes.every(([nx, nz, c]) => nx * x + nz * z >= c - 0.35 * Math.hypot(nx, nz))));
  const ids = new Set();
  let treads = 0;
  for (const stair of asset.stairs) {
    const [x, z] = stair.line;
    if (!expanded && (x < town.minX || x > town.maxX || z < town.minZ || z > town.maxZ)) continue;
    let access;
    if (!stair.layer) {
      const lower = gradeProfileAt(x, z, 'foot', undefined, stair.midY - stair.rise / 2);
      if (lower?.kind === 'underpass') access = lower;
      const [outer, ...holes] = stair.outline.map(edePoints);
      const shape = edePolygonGeometry(outer, holes);
      for (const cut of edeSurfaceCuts(shape)) {
        if (access) cut.tunnelAccess = true;
        cuts.push(cut);
      }
      shape.dispose();
    }
    const key = Math.floor(x / EDE_RENDER_CELL) + '/' + Math.floor(z / EDE_RENDER_CELL);
    if (!batches.has(key)) batches.set(key, new CivicBatch());
    buildFlight(batches.get(key), stair, platforms, access, structures);
    ids.add(stair.id);
    treads += stair.treads.length;
  }
  let material;
  for (const batch of batches.values()) {
    const mesh = batch.mesh();
    if (material) {
      mesh.material.dispose();
      mesh.material = material;
    } else {
      material = mesh.material;
      material.side = THREE.DoubleSide;
    }
    mesh.name = 'Ede stair tile';
    group.add(mesh);
  }
  group.userData.counts = { flights: ids.size, treads };
  scene.add(group);
  return { group, cuts, terrainCells, platforms, ids };
}
