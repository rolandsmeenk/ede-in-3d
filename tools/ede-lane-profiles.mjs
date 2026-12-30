// Local corrections on streets where whole-edge fits cannot follow a
// narrowing or where the mapped bend departs from the straight chord.
import { fittedLanePoint, profileAnchor, profiledLanes, projectFittedLane } from '../js/ede-lane-geometry.js';
import { streetRoadKey } from '../js/ede-street-features.js';
import { motorSpans } from './ede-lane-repairs.mjs';

const percentile40 = values => values.sort((a, b) => a - b)[Math.floor(values.length * 0.4)];

// Probe in 25 cm steps, at most 5 m on either side. Use the exact BGT
// interval for the stop condition so even sub-step holes block the probe.
export function measureRoad(paving, x, z, dx, dz) {
  const spans = motorSpans(paving, x, z, dx, dz, 0, 5, 1e-6);
  const own = spans.find(([a, b]) => a.d <= 0 && b.d >= 0);
  if (!own) return;
  const [a, b] = own;
  if (b.d - a.d < 1.8) return;
  // At a side street one boundary often turns across the cut. The
  // carriageway still exists but its full width is unreliable there.
  if (!a.parallel || !b.parallel || b.d - a.d > 11) return { flare: true, left: -a.d, right: b.d };
  const probe = d => Math.min(20, Math.ceil(d * 4)) / 4;
  return { left: probe(-a.d), right: probe(b.d) };
}

function measurements(edge, paving, lane) {
  const n = Math.ceil(edge.len / 3), offset = edge.lanes[lane];
  const cuts = Array.from({ length: n + 1 }, (_, i) => {
    const p = fittedLanePoint(edge, lane, edge.len * i / n, {});
    return measureRoad(paving, p.x + p.dz * offset, p.z - p.dx * offset, p.dx, p.dz);
  });
  return cuts.map((cut, i) => {
    if (!cut) return;
    const reliable = c => c && !c.flare;
    if (cut.flare && (![cuts[i - 1], cuts[i - 2]].some(reliable) ||
        ![cuts[i + 1], cuts[i + 2]].some(reliable))) return;
    const window = cuts.slice(Math.max(0, i - 3), i + 4).filter(reliable);
    if (window.length < 3) return;
    const left = percentile40(window.map(c => c.left));
    const right = percentile40(window.map(c => c.right));
    return { cut, width: left + right, centre: (right - left) / 2 };
  });
}

function displacements(edge, sections, lane, separation) {
  const n = sections.length - 1, offset = edge.lanes[lane];
  const count = edge.laneDefinition.totalCount;
  // Number all lanes from the left edge of the entire carriageway.
  const rank = (count + 1) / 2 - edge.lanes.length + lane;
  const result = sections.map(section => {
    if (!section) return 0;
    const { cut, width, centre } = section;
    const target = centre + rank * Math.min(3.5, Math.max(separation, width / count));
    const delta = target - offset;
    if (width > count * 4.5 + 1 || width < count * 0.95 || Math.abs(delta) > 4 ||
        target < -cut.left || target > cut.right) return 0;
    return Math.round(delta * 100);
  });
  // Reduce the shift towards missing pavement and side streets.
  const limit = Math.floor(25 * edge.len / n);
  for (const direction of [1, -1]) {
    for (let i = direction > 0 ? 1 : n - 1; i >= 0 && i <= n; i += direction) {
      const bound = Math.abs(result[i - direction]) + limit;
      if (Math.abs(result[i]) > bound) result[i] = Math.sign(result[i]) * bound;
    }
  }
  return result;
}

// On sharp tapers a narrow cross section can bring opposing curves too
// close. Retry with a little more separation and a smoother transition.
function smooth(row) {
  return row.map((d, i) => Math.round(((row[i - 1] ?? d) + 2 * d + (row[i + 1] ?? d)) / 4));
}

function* proposals(group, paving) {
  const sections = group.map(e => e.lanes.map((_, lane) => measurements(e, paving, lane)));
  const shifts = separation => group.map((e, i) => sections[i].map((row, j) => displacements(e, row, j, separation)));
  const direct = shifts(1.94);
  if (!direct.some(rows => rows.some(row => row.some(d => Math.abs(d) >= 15)))) return;
  yield direct;
  const gradual = shifts(2.06).map(rows => rows.map(row => smooth(smooth(row))));
  yield gradual;
  // With asymmetric verges, move part of the way if the full adjustment
  // would cost clearance on the opposite side.
  for (const shape of [direct, gradual]) yield shape.map(rows => rows.map(row => row.map(d => Math.round(d * 0.7))));
}

// Check the actual segment between the two positions, including on bends.
// Always cut in the same orientation so both directions agree at polygon
// vertices on the ends of flares (the ring test uses half-open intervals).
function sameCarriageway(paving, p, q) {
  const dx = q.z - p.z, dz = p.x - q.x;
  const distance = Math.hypot(dx, dz);
  if (distance < 0.01) return true;
  const d = dx < 0 || !dx && dz < 0 ? -distance : distance;
  const spans = motorSpans(paving, p.x, p.z, dx / d, dz / d, 0, 5, 1e-6);
  return spans.some(([a, b]) => a.d <= Math.min(0, d) && b.d >= Math.max(0, d));
}

function check(edge, candidate, opposite, paving) {
  const n = Math.ceil(edge.len);
  let gain = 0;
  for (const lane of edge.lanes.keys()) {
    let before = 0, after = 0, oldSides = 0, newSides = 0;
    const paved = p => paving.at(p.x, p.z, 'motor');
    const off = (p, d) => !paving.at(p.x - d * p.dz, p.z + d * p.dx, 'motor');
    for (let i = 0; i <= n; i++) {
      const s = i * edge.len / n;
      const p = fittedLanePoint(edge, lane, s, {}), q = fittedLanePoint(candidate, lane, s, {});
      if (p.dx * q.dx + p.dz * q.dz < 0.94) return;
      const onRoad = paved(p);
      if (!onRoad) before++;
      if (!paved(q)) {
        if (onRoad) return;
        after++;
      } else if (onRoad && !sameCarriageway(paving, p, q)) return;
      for (const d of [-0.8, 0.8]) {
        if (off(p, d)) oldSides++;
        if (off(q, d)) newSides++;
      }
      if (lane) {
        const r = fittedLanePoint(candidate, lane - 1, s, {});
        if ((q.z - r.z) * q.dx - (q.x - r.x) * q.dz < 2.2) return;
      } else if (opposite) {
        const r = projectFittedLane(opposite, 0, q.x, q.z, 0, opposite.len, {});
        if ((q.x - r.x) * r.dz - (q.z - r.z) * r.dx < 1.82) return;
      }
    }
    if (newSides > oldSides) return;
    // The overlay uses a different, coarser set of stations. Keep all
    // previously supported centres there too, including partial fits.
    const steps = Math.ceil(edge.len / 4);
    for (let k = 1; k < steps; k++) {
      const s = k * edge.len / steps;
      if (paved(fittedLanePoint(edge, lane, s, {})) && !paved(fittedLanePoint(candidate, lane, s, {}))) return;
    }
    gain += 3 * (before - after) + oldSides - newSides;
  }
  return gain;
}

export function buildProfiles(network, paving, eligible) {
  const profiles = [];
  let checked = 0;
  for (const e of network.edges) {
    if (!eligible(e) || e.len < 12 || e.sharedApproach) continue;
    const reverse = e.to.out.find(o => o.to === e.from && o.layer === e.layer);
    if (reverse && (reverse.id < e.id || reverse.wayId !== e.wayId || !eligible(reverse) ||
        reverse.sharedApproach || reverse.len < 12)) continue;
    const group = reverse ? [e, reverse] : [e];
    const total = e.lanes.length + (reverse?.lanes.length ?? 0);
    if (group.some(r => r.laneDefinition.totalCount !== total || r.laneDefinition.bikes.some(b => b.kind === 'lane'))) continue;
    checked += group.length;
    for (const shifts of proposals(group, paving)) {
      const candidates = group.map((r, i) => ({ ...r, fittedLanes: profiledLanes(r, shifts[i]) }));
      if (candidates.some(c => !c.fittedLanes || c.fittedLanes.some(path => path.curv > 0.15))) continue;
      const gains = group.map((r, i) => check(r, candidates[i], candidates[1 - i], paving));
      if (gains.some(g => g == null) || gains.reduce((a, b) => a + b) < 4) continue;
      profiles.push(group.map((r, i) => [streetRoadKey(r), profileAnchor(r), shifts[i]]));
      break;
    }
  }
  console.log(checked, 'directions measured,', profiles.flat().length, 'corrected from local profiles');
  return profiles;
}
