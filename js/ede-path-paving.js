import { containsPavingRing } from './ede-road-surfaces.js';

// Only ground-level paving has an unambiguous height without a structure profile.
function pavingUse(name) {
  if (name === 'voetpad' || name === 'voetgangersgebied') return 'foot';
  if (name === 'fietspad') return 'bikes';
  if (name === 'verkeerseiland') return 'island';
  if (name === 'inrit' || name === 'parkeervlak') return 'access';
  if (/^(rijbaan |verbindingsweg$|ov-baan$|overweg$|verkeersdrempel$|woonerf$)/.test(name)) return 'motor';
}

const CELL = 32;
const key = (x, z) => x * 100000 + z;
const empty = [];

// The fitter needs only the two path classes and traffic islands. The debug
// overlay also indexes carriageways, parking and entrances on demand.
export function indexPathPaving(surfaces, all = false) {
  const cells = new Map();
  for (const surface of surfaces) {
    if (surface.layer) continue;
    const use = pavingUse(surface.function);
    if (!use || !all && use !== 'foot' && use !== 'bikes' && use !== 'island') continue;
    for (const rings of surface.polygons) {
      const outer = rings[0];
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      for (let i = 0; i < outer.length; i += 2) {
        left = Math.min(left, outer[i]); right = Math.max(right, outer[i]);
        top = Math.min(top, outer[i + 1]); bottom = Math.max(bottom, outer[i + 1]);
      }
      const polygon = { use, rings, left, right, top, bottom };
      // Include the complete lateral search in one cell lookup per station.
      const pad = all ? 0 : 4;
      for (let x = Math.floor((left - pad) / CELL); x <= Math.floor((right + pad) / CELL); x++) {
        for (let z = Math.floor((top - pad) / CELL); z <= Math.floor((bottom + pad) / CELL); z++) {
          const id = key(x, z);
          if (!cells.has(id)) cells.set(id, []);
          cells.get(id).push(polygon);
        }
      }
    }
  }
  function local(x, z) {
    return cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? empty;
  }
  function at(x, z, use) {
    for (const p of local(x, z)) {
      if (use && p.use !== use || x < p.left || x > p.right || z < p.top || z > p.bottom) continue;
      if (containsPavingRing(p.rings[0], x, z) &&
          !p.rings.some((ring, i) => i && containsPavingRing(ring, x, z))) return p.use;
    }
  }
  function nearby(x, z, radius) {
    const polygons = new Set();
    for (let i = Math.floor((x - radius) / CELL); i <= Math.floor((x + radius) / CELL); i++) {
      for (let j = Math.floor((z - radius) / CELL); j <= Math.floor((z + radius) / CELL); j++) {
        for (const p of cells.get(key(i, j)) ?? empty) {
          if (p.right >= x - radius && p.left <= x + radius && p.bottom >= z - radius && p.top <= z + radius) polygons.add(p);
        }
      }
    }
    return polygons;
  }
  return { local, at, nearby };
}

// Intersect a normal to the route with each ring. Even/odd intervals exclude
// holes. Also used offline to measure the width of motor carriageways.
export function pavingCuts(rings, x, z, ux, uz) {
  const cuts = [];
  for (const ring of rings) {
    let ax = ring.at(-2) - x, az = ring.at(-1) - z, a = ax * ux + az * uz;
    for (let i = 0; i < ring.length; i += 2) {
      const bx = ring[i] - x, bz = ring[i + 1] - z, b = bx * ux + bz * uz;
      if ((a > 0) !== (b > 0)) {
        const dx = bx - ax, dz = bz - az, f = a / (a - b);
        cuts.push({ d: (az + f * dz) * ux - (ax + f * dx) * uz,
          parallel: (a - b) ** 2 > 0.45 * (dx * dx + dz * dz) });
      }
      ax = bx; az = bz; a = b;
    }
  }
  return cuts.sort((a, b) => a.d - b.d);
}

// Ignore flared junctions, transverse paths and competing parallel paths.
function section(index, use, t, s, limit) {
  const { ux, uz } = t, x = t.ax + ux * s, z = t.az + uz * s;
  let best, distance = Infinity, second = Infinity;
  for (const p of index.local(x, z)) {
    if (p.use !== use || x + limit < p.left || x - limit > p.right ||
        z + limit < p.top || z - limit > p.bottom) continue;
    const cuts = pavingCuts(p.rings, x, z, ux, uz);
    for (let i = 1; i < cuts.length; i += 2) {
      const lo = cuts[i - 1], hi = cuts[i], width = hi.d - lo.d;
      if (!lo.parallel || !hi.parallel || width < 0.85 || width > (use === 'foot' ? 5 : 6.5)) continue;
      const d = (lo.d + hi.d) / 2;
      if (Math.abs(d) > limit || t.offset && (t.offset + d) * Math.sign(t.offset) < 0.6) continue;
      if (best && Math.abs(best.d - d) < 0.1) continue; // overlapping map packs
      if (Math.abs(d) < distance) {
        second = distance;
        distance = Math.abs(d);
        best = { d };
      } else second = Math.min(second, Math.abs(d));
    }
  }
  return second - distance < 0.7 ? undefined : best;
}

function samples(index, use, t) {
  if (t.structure || t.layer || t.crossing || t.noSpawn || t.mountain || t.len < 0.5) return;
  if (use === 'foot' && !/^(footway|sidewalk|pedestrian|cycleway|path)$/.test(t.kind)) return;
  const limit = use === 'foot' ? 3.8 : t.kind === 'lane' ? 1.2 : 2.2;
  const n = Math.max(2, Math.ceil(t.len / 3)), step = t.len / n;
  const values = [];
  let matches = 0;
  for (let i = 0; i <= n; i++) {
    const s = i * step + (i === 0 ? 1 : i === n ? -1 : 0) * Math.min(0.35, step / 3);
    const value = section(index, use, t, s, limit);
    values.push(value);
    if (value) matches++;
  }
  if (matches < 2) return;
  // Two consecutive, consistent cross sections are required to move a point.
  const compatible = (a, b) => a && b && Math.abs(a.d - b.d) < 0.3 + step * 0.45;
  const offsets = values.map((v, i) => compatible(v, values[i - 1]) || compatible(v, values[i + 1]) ? v.d : null);
  // A normal can coincide with a seam between two polygons or meet a flared
  // end. Keep the adjacent offset only if it still lands on matching paving.
  for (let i = 0; i <= n; i++) {
    if (offsets[i] !== null) continue;
    const left = offsets[i - 1], right = offsets[i + 1];
    const d = left != null && right != null ? (left + right) / 2 : left ?? right;
    const s = i * step;
    offsets[i] = d && index.at(t.ax + t.ux * s - t.uz * d, t.az + t.uz * s + t.ux * d, use) ? d : 0;
  }
  if (!offsets.some(d => Math.abs(d) > 0.12)) return;
  return { t, offsets, step };
}

// Keep the original links, including turns, dead ends and controlled crossings.
// Adjacent segments vote on one position for their common vertex. Endpoints
// touching a crossing, a connector or an unfitted route stay fixed.
export function alignPathTracks(index, use, tracks, { trackBetween, connect, clear, motorCrossings }) {
  const fits = new Map(), joints = new Map();
  function joint(x, z) {
    const id = Math.round(x * 1000) + '/' + Math.round(z * 1000);
    if (!joints.has(id)) joints.set(id, { x, z, dx: 0, dz: 0, fits: [] });
    return joints.get(id);
  }
  for (const t of tracks) {
    const fit = samples(index, use, t);
    if (!fit) continue;
    fits.set(t, fit);
    fit.ends = [joint(t.ax, t.az), joint(t.ax + t.len * t.ux, t.az + t.len * t.uz)];
    for (const [i, end] of fit.ends.entries()) {
      const d = i ? fit.offsets.at(-1) : fit.offsets[0];
      const dx = -t.uz * d, dz = t.ux * d;
      if (!d || end.fits.length && Math.hypot(dx - end.dx / end.fits.length, dz - end.dz / end.fits.length) > 2) end.fixed = true;
      end.dx += dx; end.dz += dz;
      end.fits.push(fit);
    }
  }
  // Inspect incoming as well as outgoing links, including one-way connectors.
  const linked = new Set(tracks);
  for (const t of linked) for (const [i, paths] of t.links.entries()) {
    const end = fits.get(t)?.ends[i];
    for (const path of paths) {
      const { track, dir } = path.at(-1);
      const other = fits.get(track)?.ends[dir < 0 ? 1 : 0];
      if (path.length > 1 || end !== other) {
        if (end) end.fixed = true;
        if (other) other.fixed = true;
      }
      if (track.kind === 'connector') linked.add(track);
    }
  }
  for (const end of joints.values()) {
    end.dx /= end.fits.length;
    end.dz /= end.fits.length;
  }

  function propose({ t, ends, offsets, step }) {
    const [a, b] = ends, n = offsets.length - 1;
    const point = end => end.fixed ? [end.x, end.z] : [end.x + end.dx, end.z + end.dz];
    const start = point(a), finish = point(b);
    const lateral = ([x, z]) => (z - t.az) * t.ux - (x - t.ax) * t.uz;
    const ds = offsets.slice();
    ds[0] = lateral(start);
    ds[n] = lateral(finish);
    // Taper into fixed crossings or gaps in survey coverage over several metres.
    const clamp = (d, near) => Math.max(near - step * 0.5, Math.min(near + step * 0.5, d));
    for (let i = 1; i < n; i++) ds[i] = clamp(ds[i], ds[i - 1]);
    for (let i = n - 1; i > 0; i--) ds[i] = clamp(ds[i], ds[i + 1]);
    if (a.fixed && b.fixed && !ds.some(d => Math.abs(d) > 0.38)) return [];
    // A parallel path on the other side of a street may look like a good fit.
    // Check the lateral displacement too, even if the new path never intersects
    // that road and the two ends of the route move together.
    for (let i = 0; i <= n; i++) {
      if (Math.abs(ds[i]) < 0.5) continue;
      const x = t.ax + t.ux * i * step, z = t.az + t.uz * i * step;
      const move = trackBetween([x, z], [x - t.uz * ds[i], z + t.ux * ds[i]], t);
      if (motorCrossings(move).length) return null;
    }
    const parts = [];
    let coverage = 0;
    // Simplify in longitudinal/lateral coordinates, leaving long straights intact.
    function span(i, j, from, to) {
      let split = 0, error = 0.38;
      for (let k = i + 1; k < j; k++) {
        const delta = Math.abs(ds[k] - (ds[i] + (ds[j] - ds[i]) * (k - i) / (j - i)));
        if (delta > error) { split = k; error = delta; }
      }
      if (split) {
        const s = split * step, d = ds[split];
        const mid = [t.ax + t.ux * s - t.uz * d, t.az + t.uz * s + t.ux * d];
        return span(i, split, from, mid) && span(split, j, mid, to);
      }
      const part = trackBetween(from, to, t);
      if (!part || part.ux * t.ux + part.uz * t.uz < 0.8 || !clear(part) || motorCrossings(part).length) return false;
      // Check the final chords, including tapers. Do not lose existing coverage
      // to a bend, polygon hole or an averaged position at a junction.
      const count = Math.ceil((j - i) * step);
      for (let k = 0; k < count; k++) {
        const f = (k + 0.5) / count, s = (i + (j - i) * f) * step;
        const before = index.at(t.ax + t.ux * s, t.az + t.uz * s);
        const after = index.at(part.ax + part.ux * part.len * f, part.az + part.uz * part.len * f);
        if (after === 'island' && before !== 'island') return false;
        if (before === use) coverage--;
        if (after === use) coverage++;
      }
      parts.push(part);
      return true;
    }
    return span(0, n, start, finish) && coverage >= 0 ? parts : null;
  }

  const pending = new Set(fits.values());
  for (const fit of pending) {
    pending.delete(fit);
    fit.parts = propose(fit);
    if (fit.parts) continue;
    // Recheck affected neighbors if a movement would cut across an obstacle.
    for (const end of fit.ends) if (!end.fixed) {
      end.fixed = true;
      for (const neighbor of end.fits) pending.add(neighbor);
    }
  }
  // Reverse arrivals enter the last piece of a subdivided link. Retarget
  // them before installing the new internal links.
  for (const t of linked) for (const paths of t.links) {
    for (const path of paths) {
      const leg = path.at(-1);
      const parts = fits.get(leg.track)?.parts;
      if (leg.dir < 0 && parts?.length > 1) leg.track = parts.at(-1);
    }
  }
  for (const { t, parts } of fits.values()) {
    if (!parts?.length) continue;
    const first = parts[0], last = parts.at(-1);
    first.links[0] = t.links[0];
    last.links[1] = t.links[1];
    Object.assign(t, first);
    if (parts.length === 1) continue;
    parts[0] = t;
    tracks.push(...parts.slice(1));
    for (let i = 1; i < parts.length; i++) {
      connect(parts[i - 1], 1, parts[i], 0);
      connect(parts[i], 0, parts[i - 1], 1);
    }
  }
}
