import { woodlandTreeSpecies } from './ede-tree-data.js?v=20261122-safari-cache';

const base = new URL('../assets/ede-lidar-trees/', import.meta.url);
const TILE = 512;
const key = (tx, tz) => tx * 65536 + tz;

async function request(name, signal) {
  const response = await fetch(new URL(name, base), { signal });
  if (!response.ok) throw new Error(`AHN6 trees ${name} returned HTTP ${response.status}`);
  return response;
}

// Heights are encoded in 20 cm steps, crown diameters in 10 cm steps.
function validSize(view, offset) {
  const height = view.getUint8(offset), width = view.getUint8(offset + 1);
  return height >= 20 && height <= 225 && width >= 25 && width <= 190;
}

export function enrichTreeSizes(records, buffer, count) {
  const view = new DataView(buffer);
  if (view.byteLength !== 4 + 10 * count || view.getUint32(0) !== 0x454c5331) {
    throw new Error('Invalid AHN6 tree measurements');
  }
  // Coordinates use the existing inventory's 20 cm grid. A reordering cannot move a measurement.
  const offsets = new Map();
  for (let i = 4; i < view.byteLength; i += 10) {
    const x = view.getInt32(i, true), z = view.getInt32(i + 4, true);
    if (Math.abs(x) > 200000 || Math.abs(z) > 200000 || !validSize(view, i + 8)) {
      throw new Error('Invalid AHN6 tree dimensions');
    }
    offsets.set(x * 1000000 + z, i);
  }
  let applied = 0;
  for (const tree of records) {
    if (tree.height || tree.crownWidth || (tree.sources & 8)) continue;
    const id = Math.round(tree.x * 5) * 1000000 + Math.round(tree.z * 5);
    const i = offsets.get(id);
    if (i === undefined) continue;
    offsets.delete(id);
    tree.height = view.getUint8(i + 8) / 5;
    tree.crownWidth = view.getUint8(i + 9) / 10;
    tree.sources |= 64;
    applied++;
  }
  return applied;
}

export function decodeLidarTile(buffer, tx, tz, count) {
  const view = new DataView(buffer);
  if (view.byteLength !== 12 + count * 6 || view.getUint32(0) !== 0x454c5431 ||
      view.getInt16(4, true) !== tx || view.getInt16(6, true) !== tz || view.getUint32(8, true) !== count) {
    throw new Error('Invalid AHN6 tree tile');
  }
  for (let i = 12; i < view.byteLength; i += 6) {
    if (view.getUint16(i, true) >= TILE * 10 || view.getUint16(i + 2, true) >= TILE * 10 ||
        !validSize(view, i + 4)) {
      throw new Error('Invalid AHN6 tree record');
    }
  }
  return view;
}

export async function loadLidarTrees() {
  try {
    const [manifest, sizes] = await Promise.all([
      request('manifest.json').then(r => r.json()), request('sizes.bin').then(r => r.arrayBuffer())
    ]);
    if (manifest.version !== 1 || manifest.tileMeters !== TILE || !Array.isArray(manifest.tiles) ||
        !manifest.tiles.every(row => row.length === 3 && row.every(Number.isSafeInteger) && row[2] > 0) ||
        manifest.tiles.reduce((n, row) => n + row[2], 0) !== manifest.count) {
      throw new Error('Invalid AHN6 tree manifest');
    }
    return { manifest, sizes };
  } catch (error) {
    console.warn('[AHN6 trees] keeping inventory and generated woodland:', error);
    return null;
  }
}

export function lidarSeed(x, z) {
  return (Math.imul(Math.round(x * 10), 73856093) ^ Math.imul(Math.round(z * 10), 19349663)) >>> 0;
}

export function lidarTreeFamily(x, z, cover, random = lidarSeed(x, z)) {
  const shape = ((random >>> 4) & 65535) / 65536;
  return woodlandTreeSpecies(cover, x, z, shape < 0.58 ? 0 : shape < 0.8 ? 1 : 2);
}

export function lidarTreePrediction(cover, predictions, scores, n) {
  if (scores && cover !== 2 && cover !== 4 && scores[n * 2 + 1] >= predictions.threshold) {
    return predictions.accepted[scores[n * 2]];
  }
}

// Keep the packed data near the camera only. Missing or pending tiles leave the original woodland intact.
export function createLidarStream(source, records, heightAt, coverAt, read = request) {
  const { manifest, sizes, predictions } = source;
  const stats = { total: manifest.count, enriched: 0, resident: 0, pending: 0, visible: 0, dropped: 0, aiVisible: 0, unmatchedTiles: 0 };
  try {
    stats.enriched = enrichTreeSizes(records, sizes, manifest.audit.enriched);
  } catch (error) {
    console.warn('[AHN6 trees] keeping inventory sizes:', error);
  }
  const tiles = new Map(manifest.tiles.map(([tx, tz, count]) => [key(tx, tz), { tx, tz, count }]));
  const active = new Set();
  let revision = 0, lastX = Infinity, lastZ = Infinity, retryAt = Infinity;

  function start(tile) {
    const { tx, tz, count } = tile;
    const controller = new AbortController();
    tile.controller = controller;
    active.add(tile);
    stats.pending++;
    read(`${tx}_${tz}.bin`, controller.signal).then(r => r.arrayBuffer()).then(buffer => {
      if (controller.signal.aborted) return;
      tile.view = decodeLidarTile(buffer, tx, tz, count);
      tile.scores = predictions?.scores(tx, tz, tile.view);
      if (predictions && !tile.scores) stats.unmatchedTiles++;
      tile.ground = new Float32Array(count).fill(NaN);
      stats.resident++;
      revision++;
    }).catch(error => {
      if (controller.signal.aborted) return;
      active.delete(tile);
      retryAt = tile.retry = performance.now() + 15000;
      console.warn('[AHN6 trees]', tx, tz, error);
    }).finally(() => {
      stats.pending--;
      if (controller === tile.controller) tile.controller = null;
      lastX = Infinity;
    });
  }

  function update(x, z) {
    const now = performance.now();
    if (Math.hypot(x - lastX, z - lastZ) < 32 && now < retryAt) return revision;
    lastX = x;
    lastZ = z;
    retryAt = Infinity;
    const wanted = [];
    for (let tx = Math.floor((x - 700) / TILE); tx <= Math.floor((x + 700) / TILE); tx++) {
      for (let tz = Math.floor((z - 700) / TILE); tz <= Math.floor((z + 700) / TILE); tz++) {
        const tile = tiles.get(key(tx, tz));
        if (!tile) continue;
        if (tile.retry > now) {
          retryAt = Math.min(retryAt, tile.retry);
          continue;
        }
        tile.distance = Math.hypot(x - (tx + 0.5) * TILE, z - (tz + 0.5) * TILE);
        wanted.push(tile);
      }
    }
    for (const tile of active) {
      if (wanted.includes(tile)) continue;
      tile.controller?.abort();
      if (tile.view) {
        stats.resident--;
        revision++;
        tile.view = tile.ground = tile.scores = null;
      }
      active.delete(tile);
    }
    for (const tile of wanted.sort((a, b) => a.distance - b.distance)) {
      if (stats.pending >= 3) break;
      if (!active.has(tile)) start(tile);
    }
    return revision;
  }

  function covers(x, z) {
    return !!tiles.get(key(Math.floor(x / TILE), Math.floor(z / TILE)))?.view;
  }

  function visit(position, direction, cosine, density, clear, draw) {
    stats.visible = stats.dropped = stats.aiVisible = 0;
    for (const { view, ground, tx, tz, count, scores } of active) {
      if (!view) continue;
      for (let n = 0, i = 12; n < count; n++, i += 6) {
        if (ground[n] === Infinity) continue;
        const x = tx * TILE + view.getUint16(i, true) / 10;
        const z = tz * TILE + view.getUint16(i + 2, true) / 10;
        const dx = x - position.x, dz = z - position.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 600 * 600) continue;
        const height = view.getUint8(i + 4) / 5;
        if (Number.isNaN(ground[n])) {
          const y = heightAt(x, z);
          ground[n] = clear(x, y, z, height) ? y : Infinity;
          if (ground[n] === Infinity) continue;
        }
        const dy = ground[n] + height * 0.5 - position.y;
        const distance = Math.sqrt(d2 + dy * dy);
        if (distance > 90 && direction &&
            dx * direction.x + dy * direction.y + dz * direction.z < distance * cosine - 35) continue;
        const random = lidarSeed(x, z);
        const fraction = (random & 65535) / 65536;
        if (distance > 500 + ((random >>> 8) & 65535) * (100 / 65536) ||
            fraction > density + (1 - density) * Math.max(0, (500 - distance) / 350)) continue;
        const cover = coverAt?.(x, z);
        const species = lidarTreeFamily(x, z, cover, random);
        const model = lidarTreePrediction(cover, predictions, scores, n);
        const drawn = draw(x, ground[n], z, height, view.getUint8(i + 5) / 10, species, distance, model);
        if (drawn) {
          stats.visible++;
          if (model) stats.aiVisible++;
        } else if (drawn === false) stats.dropped++;
      }
    }
  }

  return { stats, update, covers, visit };
}
