import { EDER_KUIL_TERRAIN } from './ede-kuil-terrain.js';

// PDOK AHN DTM samples on the existing Oude Kerk scene grid.
// The binary stores centimetres NAP. World Y is relative to the origin's NAP height.
let terrain = null, patches = [], expansion = null;

export function decodeTerrain(buffer, compact = false) {
  const data = new DataView(buffer);
  const invalid = () => new Error('Invalid AHN terrain asset');
  if (data.byteLength < 28) throw invalid();
  const magic = data.getUint32(0, true), delta = magic === 0x324e4841;
  if (magic !== 0x314e4841 && !delta) throw invalid();
  const columns = data.getUint32(4, true), rows = data.getUint32(8, true);
  const minX = data.getFloat32(12, true), minZ = data.getFloat32(16, true);
  const step = data.getFloat32(20, true), napOrigin = data.getFloat32(24, true);
  if (columns < 2 || rows < 2 || step <= 0 || ![minX, minZ, step, napOrigin].every(Number.isFinite)
      || data.byteLength !== 28 + columns * rows * 2) throw invalid();
  const heights = compact ? new Int16Array(columns * rows) : new Float32Array(columns * rows);
  const datum = Math.round(napOrigin * 100);
  let minY = Infinity, maxY = -Infinity, raw = 0;
  for (let row = 0, i = 0; row < rows; row++) for (let column = 0; column < columns; column++, i++) {
    const value = data.getInt16(28 + i * 2, true);
    raw = delta && column > 0 ? ((raw + value) << 16) >> 16 : value;
    const height = (raw - datum) / 100;
    heights[i] = compact ? raw : height;
    minY = Math.min(minY, height);
    maxY = Math.max(maxY, height);
  }
  return {
    columns, rows, minX, minZ, step, napOrigin, heights, minY, maxY, datum: compact ? datum : undefined,
    maxX: minX + (columns - 1) * step, maxZ: minZ + (rows - 1) * step
  };
}

const expansionDirectory = new URL('../assets/ede-terrain-tiles/', import.meta.url);
const GINKEL_BOUNDS = [4000, 1000, 4500, 1250];

async function loadGinkelDetail(load, tiles) {
  if (!tiles['250_4000_1000'] || !tiles['250_4250_1000']) return null;
  try {
    const detail = await load(new URL('ginkel-detail.bin?v=20261123-municipal', expansionDirectory));
    if (detail.step !== 1.25 || Math.abs(detail.napOrigin - 22.54) > 0.001
        || [detail.minX, detail.minZ, detail.maxX, detail.maxZ].some((value, i) => value !== GINKEL_BOUNDS[i])) {
      throw new Error('Invalid Ginkelse Heide terrain patch');
    }
    return detail;
  } catch (error) {
    console.warn('[AHN Ginkelse Heide] using the 5 m terrain grid:', error);
    return null;
  }
}

async function loadExpansion(load, compact = false) {
  const response = await fetch(new URL('manifest.json?v=20261123-municipal', expansionDirectory));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Terrain manifest HTTP ${response.status}`);
  const manifest = await response.json();
  const bounds = value => Array.isArray(value) && value.length === 4 && value.every(Number.isFinite)
    && value[0] < value[2] && value[1] < value[3];
  if (![1, 2].includes(manifest.version) || !bounds(manifest.bounds) || manifest.napOrigin !== 22.54
      || !Array.isArray(manifest.roots) || !manifest.roots.length || !manifest.tiles) {
    throw new Error('Invalid terrain quadtree manifest');
  }
  const buffered = manifest.version === 2;
  const visited = new Set();
  const check = (id, parent) => {
    if (visited.has(id) || typeof id !== 'string' || !/^[-_a-zA-Z0-9]+$/.test(id)) return false;
    visited.add(id);
    const tile = manifest.tiles[id];
    if (!tile || !bounds(tile.bounds) || !Number.isFinite(tile.error) || tile.error < 0 || tile.bytes !== 51 * 51 * 5) return false;
    if (buffered && (!Array.isArray(tile.range) || tile.range.length !== 2
        || !tile.range.every(Number.isInteger) || tile.range[0] > tile.range[1]
        || (!parent && !(Number.isFinite(tile.overviewError) && tile.overviewError >= 0)))) return false;
    const [w, n, e, s] = tile.bounds;
    if (e - w !== s - n || ![250, 500, 1000, 2000, 4000].includes(e - w)) return false;
    if (parent && (w < parent[0] || n < parent[1] || e > parent[2] || s > parent[3]
        || (e - w) * 2 !== parent[2] - parent[0])) return false;
    return tile.children === undefined || (Array.isArray(tile.children) && tile.children.length <= 4
      && tile.children.every(child => check(child, tile.bounds)));
  };
  if (!manifest.roots.every(id => check(id))) throw new Error('Invalid terrain hierarchy');
  const collisionBounds = buffered ? manifest.collisionBounds : manifest.bounds;
  if (!bounds(collisionBounds) || buffered && manifest.collisionFile !== 'collision.bin.gz') {
    throw new Error('Invalid terrain collision bounds');
  }
  const useOverviewCollision = buffered && compact;
  const [collisionField, detail, overviewField, rootSamples] = await Promise.all([
    useOverviewCollision ? null : load(new URL(buffered ? manifest.collisionFile : 'collision.bin', expansionDirectory), buffered),
    compact ? null : loadGinkelDetail(load, manifest.tiles),
    buffered && load(new URL('overview.bin?v=20261123-municipal', expansionDirectory), true),
    buffered && fetch(new URL('roots.bin?v=20261123-municipal', expansionDirectory)).then(response => {
      if (!response.ok) throw new Error(`Terrain root overview HTTP ${response.status}`);
      return response.arrayBuffer();
    }),
  ]);
  const field = useOverviewCollision ? overviewField : collisionField;
  if ((!useOverviewCollision && field.step !== 5) || Math.abs(field.napOrigin - manifest.napOrigin) > 0.001
      || !coversBounds(field, collisionBounds)) throw new Error('Invalid terrain collision field');
  if (buffered && (!coversBounds(overviewField, manifest.bounds)
      || Math.abs(overviewField.napOrigin - field.napOrigin) > 0.001
      || rootSamples.byteLength !== manifest.roots.length * 13 ** 2 * 2)) {
    throw new Error('Invalid terrain overview');
  }
  if (detail) {
    // Restore the unrounded coarse interpolation at every shared edge vertex.
    for (let row = 0; row < detail.rows; row++) {
      const z = detail.minZ + row * detail.step;
      const full = row === 0 || row === detail.rows - 1;
      for (let col = 0; col < detail.columns; col += full ? 1 : detail.columns - 1) {
        detail.heights[row * detail.columns + col] = sampleTerrain(field, detail.minX + col * detail.step, z);
      }
    }
  }
  return { manifest, field, directory: expansionDirectory, detail, overviewField, rootSamples };
}

export async function loadTerrain({ expanded = false, compact = false } = {}) {
  const load = async (url, compactField = false) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`AHN terrain request failed: ${response.status}`);
    let buffer = await response.arrayBuffer();
    if (url.pathname.endsWith('.gz') && buffer.byteLength >= 2 && new DataView(buffer).getUint16(0) === 0x1f8b) {
      const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
      buffer = await new Response(stream).arrayBuffer();
    }
    return decodeTerrain(buffer, compactField);
  };
  const optionalPatch = (file, label) => load(new URL(file, import.meta.url)).catch(error => {
    console.warn(`Using the town terrain grid for ${label}:`, error);
    return null;
  });
  const [town, edition, ...localPatches] = await Promise.all([
    load(new URL('../assets/ede-ahn.bin', import.meta.url)),
    expanded ? loadExpansion(load, compact).catch(error => {
      console.warn('[AHN terrain tiles] using the Ede town grid:', error);
      return null;
    }) : null,
    optionalPatch('../assets/ede-a12-embankment.bin', 'the A12 embankment'),
    optionalPatch('../assets/ede-wvede-terrain.bin', 'the WVEde circuit'),
    optionalPatch('../assets/ede-a12-lukkien.bin', 'the A12 at Lukkien'),
    ...['maanderbroek', 'a30-galvanistraat', 'a12-ede-east', 'a12-wageningen'].map(site =>
      optionalPatch(`../assets/ede-motorway-${site}.bin.gz`, site)),
  ]);
  terrain = town;
  stairCells.clear();
  outerStairCells.clear();
  expansion = edition;
  patches = town.step === 12 ? [EDER_KUIL_TERRAIN, ...localPatches.filter(Boolean)] : [];
  return terrain;
}

export const getTerrain = () => terrain;
export const getExpansionTerrain = () => expansion;
export const TERRAIN_RIM_EDGE = 16000;

function coversBounds(field, [w, n, e, s]) {
  return field.minX <= w && field.minZ <= n && field.maxX >= e && field.maxZ >= s;
}

export function sampleTerrain(field, x, z) {
  if (!field) return 0;
  const { minX, minZ, step, columns, rows, heights } = field;
  const cx = Math.max(0, Math.min(columns - 1, (x - minX) / step));
  const cz = Math.max(0, Math.min(rows - 1, (z - minZ) / step));
  const col = Math.min(columns - 2, Math.floor(cx)), row = Math.min(rows - 2, Math.floor(cz));
  const u = cx - col, v = cz - row;
  const stride = field.stride ?? columns;
  const i = (row - (field.rowOffset ?? 0)) * stride + col - (field.columnOffset ?? 0);
  const a = heights[i], b = heights[i + 1], c = heights[i + stride], d = heights[i + stride + 1];
  // Same diagonal as the terrain mesh, so physics and rendered ground coincide.
  const height = u + v <= 1 ? a + (b - a) * u + (c - a) * v
    : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  return field.datum === undefined ? height : (height - field.datum) / 100;
}

// Each refined AHN cell inherits the original triangle diagonal and edge
// heights. Share updated edge samples with every neighbour, even at corners.
const stairCells = new Map(), outerStairCells = new Map();
const stairCellKey = (x, z, span) => Math.floor(x / span) * 65536 + Math.floor(z / span);

export function setStairTerrain(samples, protectedPoint) {
  stairCells.clear();
  outerStairCells.clear();
  if (terrain?.step !== 12 || !samples?.length) return [];
  for (const [x, z, y, weight] of samples) {
    const town = x > terrain.minX && x < terrain.maxX && z > terrain.minZ && z < terrain.maxZ;
    const field = town ? terrain : expansion?.field;
    if (!town && (field?.step !== 5 || !coversBounds(field, [x - 5, z - 5, x + 5, z + 5]) ||
        (expansion.detail && coversBounds(expansion.detail, [x, z, x, z])))) continue;
    const cells = town ? stairCells : outerStairCells;
    const span = field.step, step = span / 8, size = 9;
    if (!Number.isInteger(x / step) || !Number.isInteger(z / step)) continue;
    if (patches.some(p => x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) || protectedPoint(x, z)) continue;
    const base = sampleTerrain(field, x, z);
    if (Math.abs(base - y) > 3.5) continue;
    for (let u = Math.floor(x / span) * span; u >= x - span; u -= span) {
      for (let v = Math.floor(z / span) * span; v >= z - span; v -= span) {
        const key = stairCellKey(u, v, span);
        let patch = cells.get(key);
        if (!patch) {
          const heights = Float32Array.from({ length: size * size }, (_, i) =>
            sampleTerrain(field, u + i % size * step, v + Math.floor(i / size) * step));
          patch = { columns: size, rows: size, step, minX: u, minZ: v, maxX: u + span, maxZ: v + span, heights };
          cells.set(key, patch);
        }
        patch.heights[((z - v) * size + x - u) / step] = base + (y - base) * weight;
      }
    }
  }
  // The town mesh already skips refined cells. The streamed outer tiles
  // need explicit cutouts for these same cells, separate from paving cuts.
  return Array.from(outerStairCells.values(), ({ minX, minZ, maxX, maxZ }) => ({
    minX, minZ, maxX, maxZ, planes: [[1, 0, minX], [-1, 0, -maxX], [0, 1, minZ], [0, -1, -maxZ]],
  }));
}

export const getTerrainPatches = () => [...patches, ...stairCells.values(), ...outerStairCells.values()];

export function getTerrainPatch(x, z, candidates = patches) {
  if (candidates === patches && stairCells.size) {
    const cell = stairCells.get(stairCellKey(x, z, 12));
    if (cell) return cell;
  }
  for (const patch of candidates) {
    if (x >= patch.minX && x < patch.maxX && z >= patch.minZ && z < patch.maxZ) return patch;
  }
}

export function expansionSeamOffset(x, z, town = terrain, field = expansion?.field) {
  if (!field) return 0;
  const edgeX = Math.max(town.minX, Math.min(town.maxX, x));
  const edgeZ = Math.max(town.minZ, Math.min(town.maxZ, z));
  const blend = Math.max(0, 1 - Math.hypot(x - edgeX, z - edgeZ) / 5);
  return blend ? blend * (sampleTerrain(town, edgeX, edgeZ) - sampleTerrain(field, edgeX, edgeZ)) : 0;
}

export function getExpansionTerrainPatch(x, z, detail = expansion?.detail, candidates = patches) {
  if (detail && x >= detail.minX && x < detail.maxX && z >= detail.minZ && z < detail.maxZ) return detail;
  if (candidates === patches) return outerStairCells.get(stairCellKey(x, z, 5));
  return getTerrainPatch(x, z, candidates);
}

export function terrainHeightAt(x, z, context) {
  const town = context ? context.terrain : terrain;
  const localPatches = context ? context.patches : patches;
  const localExpansion = context ? context.expansion : expansion;
  const field = localExpansion?.field;
  if (field && (x < town.minX || x > town.maxX || z < town.minZ || z > town.maxZ)) {
    const detail = getExpansionTerrainPatch(x, z, localExpansion.detail ?? null, localPatches);
    if (detail) return sampleTerrain(detail, x, z);
    const sampler = localExpansion.overviewField && !coversBounds(field, [x, z, x, z]) ? localExpansion.overviewField : field;
    return sampleTerrain(sampler, x, z) + expansionSeamOffset(x, z, town, field);
  }
  return sampleTerrain(getTerrainPatch(x, z, localPatches) ?? town, x, z);
}

export function terrainRimHeightAt(grid, x, z, heightAt = (x, z) => sampleTerrain(grid, x, z)) {
  const { minX, maxX, minZ, maxZ, columns, rows, minY, step } = grid;
  const edge = TERRAIN_RIM_EDGE;
  function side(t, along, start, count, edgeHeightAt) {
    if (t <= 0 || t > 1) return undefined;
    const inner = 1 - t;
    const first = start * inner - edge * t;
    const stride = step * inner + 2 * edge * t / (count - 1);
    const alongIndex = (along - first) / stride;
    if (alongIndex < 0 || alongIndex > count - 1) return undefined;
    const index = Math.min(count - 2, Math.floor(alongIndex));
    const here = edgeHeightAt(start + index * step), next = edgeHeightAt(start + (index + 1) * step);
    // The diagonal joins the next inner point to the current outer point.
    const weight = Math.min(inner, (alongIndex - index) * stride / step);
    return here * inner + (next - here) * weight + minY * t;
  }
  return side((minZ - z) / (minZ + edge), x, minX, columns, u => heightAt(u, minZ)) ??
    side((x - maxX) / (edge - maxX), z, minZ, rows, u => heightAt(maxX, u)) ??
    side((z - maxZ) / (edge - maxZ), -x, -maxX, columns, u => heightAt(-u, maxZ)) ??
    side((minX - x) / (minX + edge), -z, -maxZ, rows, u => heightAt(minX, -u));
}

export function renderedTerrainHeightAt(x, z) {
  if (terrain && !expansion && !coversBounds(terrain, [x, z, x, z])) {
    const rim = terrainRimHeightAt(terrain, x, z, terrainHeightAt);
    if (rim !== undefined) return rim;
  }
  return terrainHeightAt(x, z);
}

function cropTerrain(field, [west, north, east, south], smoothGround) {
  if (!field) return null;
  const { columns, rows, minX, minZ, step, heights } = field;
  const padding = smoothGround ? step / 2 : 0;
  const start = (value, origin, count) => Math.min(count - 2, Math.max(0, Math.floor((value - origin) / step)));
  const end = (value, origin, count) => start(value, origin, count) + 1;
  const columnOffset = start(west - padding, minX, columns), rowOffset = start(north - padding, minZ, rows);
  const columnEnd = end(east + padding, minX, columns), rowEnd = end(south + padding, minZ, rows);
  const stride = columnEnd - columnOffset + 1;
  const plain = Array.isArray(heights);
  const HeightArray = plain ? Float64Array : heights.constructor;
  const local = new HeightArray(stride * (rowEnd - rowOffset + 1));
  for (let row = rowOffset; row <= rowEnd; row++) {
    const index = row * columns + columnOffset;
    const samples = plain ? heights.slice(index, index + stride) : heights.subarray(index, index + stride);
    local.set(samples, (row - rowOffset) * stride);
  }
  return { ...field, columnOffset, rowOffset, stride, heights: local };
}

export function captureTerrainContext(bounds, smoothGround = false) {
  const [west, north, east, south] = bounds;
  const seamBounds = [west - 5, north - 5, east + 5, south + 5];
  const overlaps = field => field && field.minX <= east && field.maxX >= west && field.minZ <= south && field.maxZ >= north;
  return {
    terrain: cropTerrain(terrain, seamBounds, smoothGround),
    patches: getTerrainPatches().filter(overlaps).map(patch => cropTerrain(patch, bounds, smoothGround)),
    expansion: expansion ? {
      field: cropTerrain(expansion.field, seamBounds, smoothGround),
      detail: overlaps(expansion.detail) ? cropTerrain(expansion.detail, bounds, smoothGround) : null,
      overviewField: cropTerrain(expansion.overviewField, bounds, smoothGround),
    } : null,
  };
}

export function createTerrainSampler(context) {
  const { terrain: town, patches: localPatches, expansion: localExpansion } = context;
  return {
    getTerrain: () => town,
    getExpansionTerrain: () => localExpansion,
    getTerrainPatch: (x, z) => getTerrainPatch(x, z, localPatches),
    getExpansionTerrainPatch: (x, z) => getExpansionTerrainPatch(x, z, localExpansion?.detail ?? null, localPatches),
    terrainHeightAt: (x, z) => terrainHeightAt(x, z, context),
    expansionSeamOffset: (x, z) => expansionSeamOffset(x, z, town, localExpansion?.field ?? null),
  };
}
