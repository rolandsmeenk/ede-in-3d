// Second pass for persistent misses. Compare against the same BGT classes
// and stations as the overlay audit, then validate at one-metre intervals.
import { buildRoadNetwork } from '../js/road-network.js';
import { bindEdeFittedLanes, fittedLanePoint, profileAnchor, projectFittedLane, sectionLanes } from '../js/ede-lane-geometry.js';
import { streetRoadKey } from '../js/ede-street-features.js';
import { pavingCuts } from '../js/ede-path-paving.js';

function coverage(e, paving, interval) {
  const n = Math.ceil(e.len / interval);
  let outside = 0, missing = 0, longest = 0, run = 0;
  for (let i = 0; i <= n; i++) {
    const p = fittedLanePoint(e, 0, e.len * i / n, {});
    if (paving.at(p.x, p.z, 'motor')) {
      run = 0;
      continue;
    }
    longest = Math.max(longest, ++run);
    if ([-6, -4, -2, 2, 4, 6].some(o => paving.at(p.x - p.dz * o, p.z + p.dx * o, 'motor'))) outside++;
    else missing++;
  }
  return { misses: outside + missing, longest, flagged:
    outside >= 3 && outside * 2 >= n + 1 - missing || missing >= 3 && missing * 2 >= n + 1 };
}

export function motorSpans(paving, x, z, dx, dz, ref, radius, gap = 0.04) {
  const spans = [];
  for (const poly of paving.nearby(x - dz * ref, z + dx * ref, radius)) {
    if (poly.use !== 'motor') continue;
    const cuts = pavingCuts(poly.rings, x, z, dx, dz);
    for (let i = 1; i < cuts.length; i += 2) spans.push([cuts[i - 1], cuts[i]]);
  }
  const merged = [];
  for (const [a, b] of spans.sort(([a], [b]) => a.d - b.d)) {
    const prev = merged.at(-1);
    if (!prev || a.d > prev[1].d + gap) merged.push([a, b]);
    else if (b.d > prev[1].d) prev[1] = b;
  }
  return merged;
}

export function crossSection(e, s, paving, count, repair = false) {
  const x = e.sx + e.dx * s, z = e.sz + e.dz * s;
  const p = fittedLanePoint(e, 0, s, {});
  const ref = (p.x - x) * e.rx + (p.z - z) * e.rz - e.lanes[0];
  const merged = motorSpans(paving, x, z, e.dx, e.dz, ref, repair ? 7 : 6);
  const inside = repair && merged.filter(([a, b]) => a.d < ref && b.d > ref);
  const reach = repair ? 3.5 : 2;
  const near = inside?.length ? inside : merged.filter(([a, b]) => a.d <= ref + reach && b.d >= ref - reach);
  if (near.length !== 1) return;
  const [[a, b]] = near, width = b.d - a.d, centre = (a.d + b.d) / 2;
  if (!a.parallel || !b.parallel || Math.abs(centre - ref) > (repair ? 5.5 : 4.5) ||
      width < (count === 1 ? 2.4 : repair ? 1.78 : 3.2) || width > (count === 1 ? 5 : 8) + (repair ? 0.5 : 0)) return;
  return { centre, width };
}

const round = x => Math.round(x * 100) / 100;
const median = a => a.sort((a, b) => a - b)[Math.floor(a.length / 2)];

function trace(e, paving) {
  const count = e.laneDefinition.totalCount;
  const n = Math.max(4, Math.ceil(e.len / 2)), step = e.len / n;
  const cuts = Array.from({ length: n + 1 }, (_, i) =>
    crossSection(e, Math.max(0.1, Math.min(e.len - 0.1, i * step)), paving, count, true));
  const rows = [];
  for (let i = 0; i <= n; i++) {
    const cut = cuts[i];
    if (!cut) continue;
    const local = cuts.slice(Math.max(0, i - 2), i + 3).filter(Boolean);
    if (local.length < 2 || Math.abs(cut.width - median(local.map(v => v.width))) > 0.8 ||
        Math.abs(cut.centre - median(local.map(v => v.centre))) > 0.65) continue;
    const last = rows.at(-1), gap = last && (i - last.i) * step;
    if (last && Math.abs(last.centre - cut.centre) > 0.32 * gap + 0.25) continue;
    if (gap > 32) return;
    rows.push({ i, ...cut });
  }
  if (rows.length < (n + 1) * 0.55 || rows[0].i * step > 10 || (n - rows.at(-1).i) * step > 10) return;
  const knots = [];
  for (const [j, row] of rows.entries()) {
    // Smooth only along this road. Side roads and parking bays should
    // not pull a traffic lane into a flare at a junction.
    const local = rows.slice(Math.max(0, j - 2), j + 3).filter(v => Math.abs(v.i - row.i) <= 2);
    const centre = (row.centre + local.reduce((sum, v) => sum + v.centre, 0)) / (1 + local.length);
    const width = median(local.map(v => v.width));
    const offset = count === 1 ? 0 : Math.max(0.95, Math.min(1.7, width / 4));
    knots.push({ t: j === 0 ? 0 : j === rows.length - 1 ? 100 : row.i * 100 / n, centre, offset });
  }
  return knots;
}

function profile(e, knots, reverse, pinned, taper) {
  const rows = (reverse ? knots.toReversed() : knots).map(k =>
    [reverse ? 100 - k.t : k.t, k.offset + (reverse ? -k.centre : k.centre)]);
  for (const end of [0, 1]) {
    const s = e.len * end, p = fittedLanePoint(e, 0, s, {});
    const old = (p.x - e.sx) * e.rx + (p.z - e.sz) * e.rz;
    const fixed = end ? pinned?.end : pinned?.start;
    const shift = (fixed ? e.lanes[0] : old) - rows.at(end ? -1 : 0)[1];
    if (!fixed && !taper && Math.abs(shift) <= 3.5) continue;
    const reach = Math.min(e.len * 0.48, Math.max(6, Math.abs(shift) * 6));
    for (const row of rows) {
      const t = Math.min(1, Math.abs(end - row[0] / 100) * e.len / reach);
      row[1] += shift * (1 - t * t * (3 - 2 * t));
    }
  }
  return rows.map(([t, d]) => [round(t), round(d)]);
}

// The road graph sometimes merges nearby junctions. Keep the original
// inset and tangent there, blending back to the measured section along
// the carriageway rather than extending it to the merged node.
function preserveEnds(e, rows, pinned) {
  const offset = (p, s) => (p.x - e.sx) * e.dx + (p.z - e.sz) * e.dz - s;
  const start = pinned?.start ? 0 : round(offset(fittedLanePoint(e, 0, 0, {}), 0));
  const end = pinned?.end ? 0 : round(offset(fittedLanePoint(e, 0, e.len, {}), e.len));
  const span = e.len + end - start;
  if (span < 18 || Math.max(Math.abs(start), Math.abs(end)) > 11) return;
  const measured = { ...e, fittedLanes: sectionLanes(e, rows, pinned) };
  if (!measured.fittedLanes) return;
  const n = Math.ceil(span / 2), result = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, d = Math.min(t, 1 - t) * span;
    const a = fittedLanePoint(e, 0, t * e.len, {});
    const b = fittedLanePoint(measured, 0, Math.min(e.len, Math.max(0, start + t * span)), {});
    const u = Math.max(0, Math.min(1, (d - 2) / Math.min(14, span / 2 - 2)));
    const w = u * u * (3 - 2 * u);
    const x = a.x - e.sx + w * (b.x - a.x), z = a.z - e.sz + w * (b.z - a.z);
    result.push([round(t * 100), round(x * e.rx + z * e.rz)]);
  }
  return { start, end, rows: result };
}

function validate(e, candidate, paving, joined = false) {
  if (!candidate.fittedLanes || candidate.fittedLanes[0].curv > 0.15) return false;
  const before = coverage(e, paving, 1), after = coverage(candidate, paving, 1);
  if (after.misses > before.misses || after.longest > Math.max(4, e.len * 0.12) ||
      after.misses > Math.max(3, e.len * 0.16) || coverage(candidate, paving, 4).flagged) return false;
  const n = Math.ceil(e.len);
  for (let i = 0; i <= n; i++) {
    const s = e.len * i / n;
    const a = fittedLanePoint(e, 0, s, {}), b = fittedLanePoint(candidate, 0, s, {});
    if (Math.abs((a.x - b.x) * e.rx + (a.z - b.z) * e.rz) > 5.5) return false;
    if (!joined && (!i || i === n) && Math.hypot(a.x - b.x, a.z - b.z) > 11) return false;
    if (!paving.at(b.x, b.z, 'motor') && paving.at(a.x, a.z, 'motor')) return false;
  }
  return true;
}

function separated(e, opposite) {
  const n = Math.ceil(e.len);
  for (let i = 0; i <= n; i++) {
    const p = fittedLanePoint(e, 0, e.len * i / n, {});
    const q = projectFittedLane(opposite, 0, p.x, p.z, 0, opposite.len, {});
    if ((p.x - q.x) * q.dz - (p.z - q.z) * q.dx < 1.82) return false;
  }
  return true;
}

export function repairLanes(network, asset, grade, paving, eligible, { spacing = false } = {}) {
  const pins = new Map(), repairs = {}, groups = new Map(), alternatives = new Map();
  for (const [from, destinations] of Object.entries(asset.connectors)) {
    pins.set(from, { ...pins.get(from), end: true });
    for (const to of Object.keys(destinations)) pins.set(to, { ...pins.get(to), start: true });
  }
  const flagged = new Set(network.edges.filter(e => {
    if (!eligible(e)) return false;
    if (!spacing) return coverage(e, paving, 4).flagged;
    const reverse = e.to.out.find(o => o.to === e.from && o.wayId === e.wayId && o.layer === e.layer);
    return reverse?.lanes.length === 1 && !separated(e, reverse);
  }));
  // Prefer a matched pair. If changing the good side would introduce
  // a miss, try fitting only the flagged side against the existing path.
  for (const single of [false, true]) for (const edge of flagged) {
    if (groups.has(edge.id)) continue;
    const other = edge.to.out.find(o => o.to === edge.from && o.layer === edge.layer);
    if (other && (other.wayId !== edge.wayId || other.lanes.length !== 1 ||
        Math.abs(other.len - edge.len) > 0.01 ||
        Math.hypot(other.sx - edge.sx - edge.dx * edge.len, other.sz - edge.sz - edge.dz * edge.len) > 0.01)) continue;
    const roads = [edge];
    if (single && (!other || !eligible(other) || flagged.has(other))) continue;
    if (!single && other && eligible(other)) roads.push(other);
    const knots = trace(edge, paving);
    if (!knots) continue;
    // At a narrow section that opens suddenly, keep the same separation
    // through the flare if following the full width would miss a lane.
    const narrow = knots.map(k => ({ ...k, offset: Math.min(k.offset, 0.96) }));
    // Two passing vehicles share the same centreline through flares.
    // A close pair can be wholly on pavement, so the miss audit alone
    // cannot detect it. Try a constant spacing before the narrower fit.
    const offset = Math.max(1.08, median(knots.map(k => k.offset)));
    const first = spacing ? knots.map(k => ({ ...k, offset })) : knots;
    for (const [shape, mode] of [[first, 'direct'], [first, 'taper'], [narrow, 'direct'], [narrow, 'taper'],
      [first, 'join'], [narrow, 'join']]) {
      let profiles = roads.map((e, i) => profile(e, shape, i, pins.get(streetRoadKey(e)), mode === 'taper'));
      if (other && roads.length === 1) {
        for (const row of profiles[0]) {
          const s = row[0] * edge.len / 100;
          const x = edge.sx + s * edge.dx, z = edge.sz + s * edge.dz;
          const p = projectFittedLane(other, 0, x, z, 0, other.len, {});
          row[1] = Math.max(row[1], round((p.x - x) * edge.rx + (p.z - z) * edge.rz + 1.96));
        }
      }
      if (mode === 'join') {
        profiles = profiles.map((rows, i) => preserveEnds(roads[i], rows, pins.get(streetRoadKey(roads[i]))));
        if (profiles.some(p => !p)) continue;
      }
      const proposed = roads.map((e, i) => ({ ...e, fittedLanes: sectionLanes(e, profiles[i], pins.get(streetRoadKey(e))) }));
      if (!roads.every((e, i) => validate(e, proposed[i], paving))) continue;
      if (other && !separated(proposed[0], proposed[1] ?? other)) continue;
      if (groups.has(edge.id)) {
        if (mode !== 'direct') {
          const list = alternatives.get(roads) ?? [];
          list.push(profiles);
          alternatives.set(roads, list);
          if (mode === 'join') break;
        }
        continue;
      }
      for (const [i, e] of roads.entries()) {
        repairs[streetRoadKey(e)] = profiles[i];
        groups.set(e.id, roads);
      }
    }
  }

  // Rebuild using the real junctions, including pinned turns and extra bend
  // insets. Retry tight joins with the original endpoints before reverting.
  while (true) {
    const result = buildRoadNetwork([], [], [], grade);
    // The spacing pass can refine an existing strict fit, which has
    // precedence over repairs in the runtime. Validate the actual override.
    const data = spacing ? { ...asset, fallbacks: { ...asset.fallbacks, ...repairs } } : { ...asset, repairs };
    bindEdeFittedLanes(result, data, streetRoadKey);
    const rejected = new Set();
    for (const e of result.edges) {
      const group = groups.get(e.id);
      if (group) {
        const original = network.edges[e.id];
        const reverse = e.to.out.find(o => o.to === e.from && o.layer === e.layer);
        if (!validate(original, e, paving, true) || reverse && !separated(e, reverse)) rejected.add(group);
      }
      for (const { to, out } of e.moves) {
        const next = groups.get(to.id);
        if (!group && !next) continue;
        // Bend trimming also moves an adjacent, otherwise untouched edge.
        // Never introduce a flag on that neighbour or undo a strict fit.
        if (!group || !next) {
          const neighbour = group ? to : e;
          const original = network.edges[neighbour.id];
          // A changed bend inset can invalidate a profile or a surveyed
          // turn outside the pair. Do not disturb protected neighbours.
          if (spacing && !eligible(original) && profileAnchor(original).join() !== profileAnchor(neighbour).join()) {
            rejected.add(group ?? next);
          }
          if (neighbour.lanes.length === 1 && (coverage(neighbour, paving, 4).flagged &&
              !coverage(original, paving, 4).flagged || asset.fallbacks[streetRoadKey(neighbour)] &&
              coverage(neighbour, paving, 1).misses)) rejected.add(group ?? next);
        }
        for (const [i, j] of out.entries()) {
          if (j < 0) continue;
          const curve = result.connector(e, i, to, j);
          const old = network.connector(network.edges[e.id], i, network.edges[to.id], j);
          // Some merged junctions move the logical end several metres
          // along the road. Guard against the new join cutting a corner.
          let worse = false;
          if (Math.abs(curve.len - old.len) > 3) {
            const misses = (graph, c) => {
              let outside = 0;
              const n = Math.ceil(c.len);
              for (let k = 0; k <= n; k++) {
                const p = graph.curvePoint(c, c.len * k / n, {});
                if (!paving.at(p.x, p.z, 'motor')) outside++;
              }
              return outside;
            };
            worse = misses(result, curve) > misses(network, old) + 1;
          }
          if (!worse && (curve.curv <= 0.65 || curve.curv <= old.curv + 0.05)) continue;
          if (group) rejected.add(group);
          if (next) rejected.add(next);
        }
      }
    }
    if (!rejected.size) break;
    for (const group of rejected) {
      const retry = alternatives.get(group)?.shift();
      for (const [i, e] of group.entries()) {
        if (retry) repairs[streetRoadKey(e)] = retry[i];
        else {
          delete repairs[streetRoadKey(e)];
          groups.delete(e.id);
        }
      }
      if (!retry) alternatives.delete(group);
    }
  }
  console.log(groups.size, 'adjusted directions including', [...flagged].filter(e => groups.has(e.id)).length,
    'flagged lanes across the full graph');
  return repairs;
}
