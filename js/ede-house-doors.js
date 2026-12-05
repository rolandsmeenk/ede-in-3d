// A BAG verblijfsobject locates a dwelling. Its registered point can be anywhere
// inside the pand. Project it onto a free ground-floor bay on each exposed side.
const HOUSE_KINDS = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'farm']);

export function fallbackHouseUnits(source, x, z) {
  if (!source || source.part || source.bagUse && source.bagUse !== 'home') return;
  if (HOUSE_KINDS.has(source.kind)) return [{ x, z }];
}

// Coordinates in the offline join are integer decimetres in the Ede scene.
export function applyHouseUnits(data, asset) {
  if (asset?.version !== 1 || !Array.isArray(asset.pands)) return;
  const byPand = new Map(), byOsm = new Map();
  for (const [pand, osm, footprint, addresses, , groundEligible] of asset.pands) {
    if (!addresses.length) continue;
    const ring = footprint.length ? footprint.map(n => n / 10) : undefined;
    const anchor = ([, x, z, unitFootprint]) => ({
      x: x / 10, z: z / 10, ring: unitFootprint?.length ? unitFootprint.map(n => n / 10) : ring
    });
    const units = groundEligible ? addresses.map(anchor) : [];
    byPand.set(pand, units);
    if (!osm) continue;
    // A block of flats gets a shared entrance. Its individual flats can sit
    // above one another and their BAG points do not establish private gardens.
    const entrances = groundEligible ? units : [{ ...anchor(addresses[0]), shared: true }];
    const previous = byOsm.get(osm);
    byOsm.set(osm, previous ? previous.concat(entrances) : entrances);
  }
  data.houseUnitsByPand = byPand;
  for (const building of data.buildings) {
    const units = byOsm.get(building.id);
    if (units && !building.part) building.houseUnits = units;
  }
}

function exposedBays(walls, blockedAt) {
  const bays = [];
  for (const wall of walls) {
    const dx = wall.bx - wall.ax, dz = wall.bz - wall.az;
    const length = Math.hypot(dx, dz);
    if (wall.bays < 1 || length / wall.bays < 1.15) continue;
    const tx = dx / length, tz = dz / length;
    for (let index = 0; index < wall.bays; index++) {
      const t = (index + 0.5) / wall.bays;
      const x = wall.ax + t * dx, z = wall.az + t * dz;
      const px = x + wall.nx * 0.65, pz = z + wall.nz * 0.65;
      if (blockedAt && (blockedAt(px, pz) || blockedAt(px - tx * 0.45, pz - tz * 0.45)
        || blockedAt(px + tx * 0.45, pz + tz * 0.45))) continue;
      bays.push({ wall, index, x, z, tx, tz });
    }
  }
  return bays;
}

function frontDirection(unit, roadAt) {
  if (unit.frontDirection) return unit.frontDirection;
  const road = roadAt?.(unit.x, unit.z);
  if (!road || road.bridge || road.road?.tunnel || /^(motorway|trunk)/.test(road.road?.kind)) return;
  const dx = road.x - unit.x, dz = road.z - unit.z;
  const length = Math.hypot(dx, dz);
  if (length > 0.1) return { x: dx / length, z: dz / length };
}

function withinPand(bay, ring) {
  if (!ring?.length) return true;
  // A single OSM outline can span several BAG pands. Keep each opening within
  // its own pand frontage even if a VBO point lies close to a party wall.
  let low = Infinity, high = -Infinity, edgeDistanceSquared = Infinity;
  for (let i = 0, prev = ring.length - 2; i < ring.length; prev = i, i += 2) {
    const x = ring[i], z = ring[i + 1];
    const along = (x - bay.x) * bay.tx + (z - bay.z) * bay.tz;
    low = Math.min(low, along);
    high = Math.max(high, along);
    const dx = ring[prev] - x, dz = ring[prev + 1] - z;
    const t = Math.max(0, Math.min(1, ((bay.x - x) * dx + (bay.z - z) * dz) / (dx * dx + dz * dz || 1)));
    edgeDistanceSquared = Math.min(edgeDistanceSquared, (x + t * dx - bay.x) ** 2 + (z + t * dz - bay.z) ** 2);
  }
  // Also check the depth. The street and rear may belong to different pands
  // on a back-to-back block. Allow for small BAG/OSM tracing differences.
  return low < -0.15 && high > 0.15 && edgeDistanceSquared <= 1.5 ** 2;
}

function selectBay(bays, taken, roles, unit, direction, role, minFacing = 0.35, rearward = false) {
  let best, bestScore = Infinity;
  for (const bay of bays) {
    if (taken.has(bay) || roles.has(bay.wall) && roles.get(bay.wall) !== role) continue;
    const facing = direction ? bay.wall.nx * direction.x + bay.wall.nz * direction.z : 1;
    if (facing < minFacing || !withinPand(bay, unit.ring)) continue;
    const dx = bay.x - unit.x, dz = bay.z - unit.z;
    if (rearward && dx * direction.x + dz * direction.z < 0.5) continue;
    const lateral = Math.abs(dx * bay.tx + dz * bay.tz);
    const score = 1.6 * lateral + 0.3 * Math.hypot(dx, dz) + 10 * (1 - facing);
    if (score < bestScore) { best = bay; bestScore = score; }
  }
  if (best) {
    taken.add(best);
    roles.set(best.wall, role);
  }
  return best;
}

// Returns [first bay, bit mask or negative count, last bay, role] per wall.
// A float represents all 24 mask bits exactly. Longer terrace runs use their
// two end bays and the number of registered dwellings. Indices follow shader U.
export function planHouseDoors(walls, units, { roadAt, blockedAt } = {}) {
  const plans = new Map();
  if (!units?.length || !walls.length) return plans;
  const bays = exposedBays(walls, blockedAt);
  const taken = new Set(), roles = new Map();
  const rear = [];
  for (const unit of units) {
    const direction = frontDirection(unit, roadAt);
    const front = !unit.hasFrontDoor && (selectBay(bays, taken, roles, unit, direction, 1)
      ?? selectBay(bays, taken, roles, unit, direction, 1, -1));
    const facing = front ? { x: front.wall.nx, z: front.wall.nz } : direction;
    if (facing && !unit.shared && !unit.hasGardenDoor) rear.push([unit, { x: -facing.x, z: -facing.z }]);
  }
  for (const [unit, direction] of rear) {
    // When the back is attached, an exposed side bay toward the back of the
    // house can still open into its garden. Keep the street end of the side clear.
    selectBay(bays, taken, roles, unit, direction, 2)
      ?? selectBay(bays, taken, roles, unit, direction, 2, -0.2, true);
  }
  const indices = new Map();
  for (const { wall, index } of taken) {
    if (!indices.has(wall)) indices.set(wall, []);
    indices.get(wall).push(index);
  }
  for (const [wall, selected] of indices) {
    const first = Math.min(...selected), last = Math.max(...selected);
    const mask = last - first < 24
      ? selected.reduce((bits, bay) => bits + 2 ** (bay - first), 0) : -selected.length;
    plans.set(wall, [first, mask, last, roles.get(wall)]);
  }
  return plans;
}
