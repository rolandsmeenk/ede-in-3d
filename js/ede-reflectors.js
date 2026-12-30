// NWB distances increase on Re, decrease on Li. Unsplit N roads have one
// chain of points for both directions, including at the existing signs.
const ROUTES = new Set(['A12', 'A30', 'N224', 'N304', 'N310', 'N781']);

function intervals(a, b, distance) {
  const [ax, az] = a.roadTangent, [bx, bz] = b.roadTangent;
  const angle = Math.atan2(Math.abs(ax * bz - az * bx), ax * bx + az * bz);
  const radius = distance / angle;
  // Approximate CROW table 1.1 with equal divisions between hectometres.
  if (radius > 600) return 2;
  const spacing = radius > 400 ? 35 : radius > 300 ? 30 : radius > 200 ? 20 : 15;
  return Math.ceil(100 / spacing);
}

export function reflectorStations(records) {
  const chains = new Map(), stations = [];
  for (const f of records) {
    if (f.type !== 'hecto' || !ROUTES.has(f.wegnummer) || f.hecto_lttr || f.weglet || !f.roadTangent) continue;
    const key = f.wegnummer + '/' + f.pos_tv_wol;
    if (!chains.has(key)) chains.set(key, new Map());
    const chain = chains.get(key);
    const number = Number(f.hectometer.replace(',', ''));
    // An ambiguous point near a split must not seed two runs.
    chain.set(number, chain.has(number) ? null : f);
  }
  const anchors = new Set();
  for (const chain of chains.values()) {
    for (const [number, a] of chain) {
      const b = chain.get(number + 1);
      if (!a || !b) continue;
      const dx = b.x - a.x, dz = b.z - a.z, distance = Math.hypot(dx, dz);
      if (distance < 75 || distance > 125 || [a, b].some(f =>
        dx * f.roadTangent[0] + dz * f.roadTangent[1] < distance * 0.8)) continue;
      const count = intervals(a, b, distance);
      const sign = a.pos_tv_wol === 'Li' ? -1 : 1;
      for (let i = 0; i <= count; i++) {
        const hecto = i === 0 ? a : i === count ? b : null;
        if (hecto && anchors.has(hecto)) continue;
        if (hecto) anchors.add(hecto);
        const t = i / count;
        // Hermite interpolation keeps the seed on the right carriageway in bends.
        const offset = (axis, delta) => t * (1 - t) * (
          (1 - t) * (distance * a.roadTangent[axis] - delta) -
          t * (distance * b.roadTangent[axis] - delta));
        stations.push({
          x: hecto?.x ?? a.x + dx * t + offset(0, dx), z: hecto?.z ?? a.z + dz * t + offset(1, dz),
          ux: sign * dx / distance, uz: sign * dz / distance,
          route: a.wegnummer, divided: Boolean(a.pos_tv_wol), hecto,
        });
      }
    }
  }
  return stations;
}

export function reflectorApproach(station, edges) {
  const { x, z, route, divided } = station;
  let best, reach = 12;
  for (const edge of edges) {
    const { road, a, ux, uz, len } = edge;
    if (road.tunnel || (road.kind !== 'primary' && road.kind !== 'motorway') ||
        !road.ref?.split(/[;\s]+/).includes(route)) continue;
    const direction = ux * station.ux + uz * station.uz;
    if (Math.abs(direction) < 0.8 || road.oneway && (road.reverse ? direction > 0 : direction < 0)) continue;
    const along = Math.max(0, Math.min(len, (x - a.x) * ux + (z - a.z) * uz));
    const px = a.x + along * ux, pz = a.z + along * uz;
    const distance = Math.hypot(x - px, z - pz);
    if (distance >= reach) continue;
    reach = distance;
    const sign = Math.sign(direction);
    best = { road, x: px, z: pz, ux: sign * ux, uz: sign * uz };
  }
  if (!best || !(best.road.limits?.speed >= 80) || Boolean(best.road.oneway) !== divided) return;
  return best;
}

export function placeReflectors(station, approach, snap, blocked) {
  const { x, z, ux, uz } = approach;
  const markers = [];
  for (const side of station.divided ? [1] : [1, -1]) {
    const hit = snap({ type: 'reflector', pos_tv_wol: side === 1 ? 'Re' : 'Li' }, x, z, approach, blocked);
    if (!hit) continue;
    // Local +Z is red. Its back is white only where there is opposing traffic.
    markers.push({ ...hit, yaw: Math.atan2(-ux * side, -uz * side),
      twoWay: !station.divided, hecto: side === 1 ? station.hecto : null });
  }
  return markers;
}
