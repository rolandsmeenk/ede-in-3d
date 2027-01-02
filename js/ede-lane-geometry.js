import { EDE_DRIVING_CONTROL_EVIDENCE } from './ede-driving-control-evidence.js';
import { cycleBorders, junctionGuides, junctionInsets, laneSections } from './ede-lane-sections.js';

// Geometry is baked in scene metres. Stations remain in the existing directed edge frame.
const STRIDE = 5;
const POINT_EPSILON = 0.08;
const ROUNDABOUTS = new Set(EDE_DRIVING_CONTROL_EVIDENCE.roundabouts);

async function loadGeometry(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Ede lane geometry HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = new Response(bytes);
  return (bytes[0] === 31 && bytes[1] === 139
    ? new Response(body.body.pipeThrough(new DecompressionStream('gzip'))) : body).json();
}

export async function loadEdeFittedLanes() {
  const [asset, extra, aerial, markings] = await Promise.all([
    loadGeometry(new URL('../assets/ede-fitted-lanes.json.gz?v=20261230-lane-spacing', import.meta.url)),
    loadGeometry(new URL('../assets/ede-lane-fallbacks.json.gz?v=20261230-lane-spacing', import.meta.url))
      .catch(error => console.warn('Ede fallback lanes unavailable', error)),
    loadGeometry(new URL('../assets/ede-lane-ai.json.gz?v=20261229-aerial', import.meta.url))
      .catch(error => console.warn('Ede aerial lane profiles unavailable', error)),
    loadGeometry(new URL('../assets/ede-markings.json.gz?v=20261230-lane-spacing', import.meta.url))
      .catch(error => console.warn('Ede road markings unavailable', error)),
  ]);
  if (asset.version !== 1 || !asset.edges || Array.isArray(asset.edges)) throw new Error('Invalid Ede lane geometry');
  asset.fallbacks = extra?.fallbacks ?? extra;
  asset.repairs = extra?.repairs;
  asset.profiles = extra?.profiles;
  if (extra?.profiles && aerial?.version === 1) asset.aiProfiles = aerial.groups;
  if (asset.aiProfiles && markings?.version === 1) asset.markings = markings;
  return asset;
}

function compile(samples, length, ring = false) {
  if (!Array.isArray(samples) || samples.length < 2 * STRIDE || samples.length % STRIDE ||
      samples[0] !== 0 || Math.abs(samples.at(-STRIDE) - length) > POINT_EPSILON) return null;
  let previousStation = -1, previousDistance = -1;
  const size = samples.length / STRIDE;
  const tangent = new Float32Array(size * 2);
  let curv = 0;
  for (let i = 0; i < size; i++) {
    const n = i * STRIDE;
    const s = samples[n], x = samples[n + 1], z = samples[n + 2], d = samples[n + 3], width = samples[n + 4];
    if (!Number.isFinite(s) || !Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(d) ||
        !Number.isFinite(width) || s <= previousStation || d <= previousDistance || width <= 0) return null;
    const a = Math.max(0, n - STRIDE), b = Math.min(samples.length - STRIDE, n + STRIDE);
    let dx = samples[b + 1] - samples[a + 1], dz = samples[b + 2] - samples[a + 2];
    // Ring spans have at least three equal steps. A one-sided derivative
    // keeps the chord error out of the very short joins between spans.
    if (ring && (i === 0 || i === size - 1)) {
      const step = i === 0 ? STRIDE : -STRIDE;
      dx = 3 * dx - Math.sign(step) * (samples[n + 2 * step + 1] - samples[n + step + 1]);
      dz = 3 * dz - Math.sign(step) * (samples[n + 2 * step + 2] - samples[n + step + 2]);
    }
    const len = Math.hypot(dx, dz);
    if (!(len > 0.001) || (i && Math.hypot(x - samples[n - STRIDE + 1], z - samples[n - STRIDE + 2]) <= 0.001)) return null;
    tangent[i * 2] = dx / len;
    tangent[i * 2 + 1] = dz / len;
    if (i) {
      const cross = tangent[i * 2 - 2] * tangent[i * 2 + 1] - tangent[i * 2 - 1] * tangent[i * 2];
      const dot = tangent[i * 2 - 2] * tangent[i * 2] + tangent[i * 2 - 1] * tangent[i * 2 + 1];
      curv = Math.max(curv, Math.abs(Math.atan2(cross, dot)) / (d - previousDistance));
    }
    previousStation = s;
    previousDistance = d;
  }
  return { samples: Float32Array.from(samples), tangent, curv, len: length };
}

function pointOn(path, s, out, extend = false) {
  const { samples, tangent } = path;
  let lo = 0, hi = samples.length / STRIDE - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid * STRIDE] <= s) lo = mid;
    else hi = mid;
  }
  const a = lo * STRIDE, b = hi * STRIDE;
  const scale = (samples[b] - samples[a]) / (samples[b + 3] - samples[a + 3]);
  const t = Math.max(0, Math.min(1, (s - samples[a]) / (samples[b] - samples[a])));
  const dx = tangent[lo * 2] * (1 - t) + tangent[hi * 2] * t;
  const dz = tangent[lo * 2 + 1] * (1 - t) + tangent[hi * 2 + 1] * t;
  const norm = Math.hypot(dx, dz) || 1;
  out.dx = dx / norm;
  out.dz = dz / norm;
  const extra = extend ? s - Math.min(samples.at(-STRIDE), Math.max(0, s)) : 0;
  out.x = samples[a + 1] * (1 - t) + samples[b + 1] * t + out.dx * extra / scale;
  out.z = samples[a + 2] * (1 - t) + samples[b + 2] * t + out.dz * extra / scale;
  out.width = samples[a + 4] * (1 - t) + samples[b + 4] * t;
  out.stationScale = scale;
  return out;
}

export function fittedBikeBorderPoint(edge, station, out) {
  return pointOn(edge.bikeBorder, station + (edge.fittedStationOffset ?? 0), out, true);
}

export function fittedLanePoint(edge, lane, station, out) {
  const geometry = edge.fittedLanes?.[lane];
  if (geometry) return pointOn(geometry, station + (edge.fittedStationOffset ?? 0), out, true);
  out.x = edge.sx + edge.dx * station + edge.rx * edge.lanes[lane];
  out.z = edge.sz + edge.dz * station + edge.rz * edge.lanes[lane];
  out.dx = edge.dx;
  out.dz = edge.dz;
  out.stationScale = 1;
  out.width = edge.driveLanes?.[lane]?.width ?? 3.4;
  return out;
}

export function projectFittedLane(edge, lane, x, z, from, to, out) {
  const path = edge.fittedLanes?.[lane];
  const cap = s => Math.max(from, Math.min(to, s));
  let station = cap((x - edge.sx) * edge.dx + (z - edge.sz) * edge.dz);
  if (path) {
    let best = Infinity;
    const { samples } = path;
    const offset = edge.fittedStationOffset ?? 0;
    for (let i = STRIDE; i < samples.length; i += STRIDE) {
      const a = i - STRIDE;
      const span = samples[i] - samples[a], ax = samples[a + 1], az = samples[a + 2];
      const dx = samples[i + 1] - ax, dz = samples[i + 2] - az;
      const low = Math.max(a ? 0 : -Infinity, (from + offset - samples[a]) / span);
      const high = Math.min(i < samples.length - STRIDE ? 1 : Infinity, (to + offset - samples[a]) / span);
      if (low > high) continue;
      const raw = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
      const t = Math.max(low, Math.min(high, raw));
      const error = (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2;
      if (error < best) { best = error; station = samples[a] + span * t - offset; }
    }
  }
  fittedLanePoint(edge, lane, station, out);
  out.station = station;
  return out;
}

// Map the original road shape onto the existing traffic edge and stop-line stations.
export function mappedRoadPath(edge, ring = false) {
  if ((!edge.paintPath && !ring) || edge.bridge || edge.underpass || edge.layer) return;
  const source = !edge.paintPath ? [edge.from, edge.to] : edge.direction ? edge.paintPath.toReversed() : edge.paintPath;
  const first = source[0], last = source.at(-1);
  const length = Math.hypot(last.x - first.x, last.z - first.z);
  if (!length) return;
  const x1 = edge.x0 + edge.dx * edge.span, z1 = edge.z0 + edge.dz * edge.span;
  const endShift = Math.max(Math.hypot(first.x - edge.x0, first.z - edge.z0), Math.hypot(last.x - x1, last.z - z1));
  const curved = source.some(({ x, z }) =>
    Math.abs((x - first.x) * (last.z - first.z) - (z - first.z) * (last.x - first.x)) > length * 0.75);
  if (!ring && !curved && (endShift <= 1.5 || edge.stopBar)) return;
  const points = ring || endShift > 1.5 && !edge.stopBar
    ? source
    : [{ x: edge.x0, z: edge.z0 }, ...source.slice(1, -1), { x: x1, z: z1 }];
  const sections = [];
  let distance = 0;
  for (const point of points) {
    const previous = sections.at(-1);
    if (previous) {
      const span = Math.hypot(point.x - previous.x, point.z - previous.z);
      if (span < 0.03) continue;
      previous.nx = (previous.z - point.z) / span;
      previous.nz = (point.x - previous.x) / span;
      distance += span;
    }
    sections.push({ ...point, distance });
  }
  if (sections.length < 2) return;
  const setback = (edge.sx - edge.x0) * edge.dx + (edge.sz - edge.z0) * edge.dz;
  return sections.map((point, i) => {
    const before = sections[Math.max(0, i - 1)], after = i + 1 === sections.length ? before : point;
    const miter = Math.max(0.6, 1 + before.nx * after.nx + before.nz * after.nz);
    return { x: point.x, z: point.z, station: point.distance / distance * edge.span - setback,
      nx: (before.nx + after.nx) / miter, nz: (before.nz + after.nz) / miter };
  });
}

export function mappedRoadPoint(path, station, offset) {
  const right = path.findIndex(point => point.station >= station);
  const i = right < 0 ? path.length - 1 : Math.max(1, right);
  const a = path[i - 1], b = path[i];
  const t = (station - a.station) / (b.station - a.station);
  return [a.x + (b.x - a.x) * t + (a.nx + (b.nx - a.nx) * t) * offset,
    a.z + (b.z - a.z) * t + (a.nz + (b.nz - a.nz) * t) * offset];
}

// On a ring even an entry or exit node is part of the continuous bend.
// Average only the two circulating headings, never the approach heading.
function ringTangent(edge, end, point) {
  const neighbors = end ? edge.to.out : edge.from.in;
  let heading, best = -0.5;
  for (const other of neighbors) {
    if (!ROUNDABOUTS.has(other.wayId) || other.layer !== edge.layer) continue;
    const h = other.headings[end ? 0 : 1];
    const dot = point.nz * h[0] - point.nx * h[1];
    if (dot > best) { best = dot; heading = h; }
  }
  if (!heading) return;
  const dx = point.nz + heading[0], dz = -point.nx + heading[1];
  const length = Math.hypot(dx, dz);
  if (length < 1) return;
  point.nx = -dz / length;
  point.nz = dx / length;
}

// Interpolate the offset way between its mapped vertices. Limit the influence
// of the bend tangents on long straights, and keep the original stop stations.
function mappedLane(edge, path, lane, ring, pinned) {
  const offset = edge.lanes[lane], width = edge.driveLanes[lane].width;
  // Two one-way branches can share a node at the tip of a median. A bike
  // strip can push the motor lane left of the branch axis (Zandlaan).
  const opposite = !ring && edge.lanes.length === 1 && edge.to.out.find(other =>
    other.to === edge.from && other.layer === edge.layer && other.wayId !== edge.wayId &&
    other.lanes.length === 1 && other.fittedLanes?.[0] && !other.fittedLanes[0].mapped);
  const samples = [];
  let distance = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const start = Math.max(a.station, 0), end = Math.min(b.station, edge.len);
    if (end <= start) continue;
    const x0 = a.x + a.nx * offset, z0 = a.z + a.nz * offset;
    const dx = b.x + b.nx * offset - x0, dz = b.z + b.nz * offset - z0;
    const span = Math.hypot(dx, dz);
    if (span < 0.01 || dx * (b.x - a.x) + dz * (b.z - a.z) <= 0) return null;
    const scale = Math.min(span, 8);
    const tangent = point => scale / Math.hypot(point.nx, point.nz);
    const ta = tangent(a), tb = tangent(b);
    const steps = ring ? Math.max(3, Math.ceil((end - start) / 0.5))
      : Math.min(12, Math.max(2, Math.ceil((end - start) / 2)));
    for (let k = samples.length ? 1 : 0; k <= steps; k++) {
      const s = start + (end - start) * k / steps;
      const t = (s - a.station) / (b.station - a.station), u = 1 - t;
      // Cubic Hermite with the long-span component left linear.
      const along = t + u * t * (t - u) * scale / span;
      let x = x0 + along * dx + u * t * (u * ta * a.nz - t * tb * b.nz);
      let z = z0 + along * dz - u * t * (u * ta * a.nx - t * tb * b.nx);
      if (opposite) {
        const q = projectFittedLane(opposite, 0, x, z, 0, opposite.len, {});
        const separation = (x - q.x) * q.dz - (z - q.z) * q.dx;
        const shift = Math.max(0, q.width / 2 - separation);
        x += q.dz * shift;
        z -= q.dx * shift;
      }
      if (pinned) {
        // A surveyed connector can end on an otherwise unfitted lane.
        const reach = Math.min(12, edge.len / 3);
        const p = Math.min(1, pinned.start ? s / reach : 1, pinned.end ? (edge.len - s) / reach : 1);
        const weight = 1 - p * p * (3 - 2 * p);
        x += (edge.sx + edge.dx * s + edge.rx * offset - x) * weight;
        z += (edge.sz + edge.dz * s + edge.rz * offset - z) * weight;
      }
      if (samples.length) {
        const step = Math.hypot(x - samples.at(-4), z - samples.at(-3));
        if (step < 0.25 * (s - samples.at(-5)) || step > 2.5 * (s - samples.at(-5))) return null;
        distance += step;
      }
      samples.push(s, x, z, distance, width);
    }
  }
  const result = compile(samples, edge.len, ring);
  if (result) result.mapped = true;
  return result;
}

// Position fallback lanes across the surveyed carriageway at each station.
// Use slope-limited cubic interpolation so straight sections stay straight
// and widening turn pockets leave a shared approach without overshoot.
export function sectionLanes(edge, profile, pinned) {
  // A merged junction can have an inset along the road as well as a
  // lateral offset. Preserve the logical station used by traffic and signs.
  const sections = profile?.rows ?? profile;
  const startInset = profile?.start ?? 0, endInset = profile?.end ?? 0;
  if (!Number.isFinite(startInset) || !Number.isFinite(endInset) || edge.len + endInset <= startInset) return;
  if (!Array.isArray(sections) || sections.length < 2 || sections[0]?.[0] !== 0 || sections.at(-1)?.[0] !== 100 ||
      sections.some((row, i) => !Array.isArray(row) || row.length !== edge.lanes.length + 1 ||
        !row.every(Number.isFinite) || i && row[0] <= sections[i - 1][0])) return;
  const n = Math.max(2, Math.ceil(edge.len / 1.5));
  const lanes = edge.lanes.map((offset, lane) => {
    const points = sections.map(row => [row[0] * edge.len / 100, row[lane + 1]]);
    if (pinned?.start) points[0][1] = offset;
    if (pinned?.end) points.at(-1)[1] = offset;
    const slopes = points.slice(1).map(([s, o], i) => (o - points[i][1]) / (s - points[i][0]));
    const tangents = points.map((_, i) => {
      const a = slopes[Math.max(0, i - 1)], b = slopes[Math.min(i, slopes.length - 1)];
      const row = sections[i];
      if (lane && row[lane] === row[lane + 1] || row[lane + 1] === row[lane + 2]) return a;
      return a * b > 0 ? 2 * a * b / (a + b) : 0;
    });
    let distance = 0, i = 0;
    const samples = [];
    for (let j = 0; j <= n; j++) {
      const s = j * edge.len / n;
      while (i + 2 < points.length && s > points[i + 1][0]) i++;
      const [start, left] = points[i], [end, right] = points[i + 1];
      const span = end - start, t = (s - start) / span, u = 1 - t;
      const o = left + (right - left) * t * t * (3 - 2 * t)
        + t * u * span * (u * tangents[i] - t * tangents[i + 1]);
      const along = s + startInset + (endInset - startInset) * s / edge.len;
      const x = edge.sx + edge.dx * along + edge.rx * o;
      const z = edge.sz + edge.dz * along + edge.rz * o;
      if (j) distance += Math.hypot(x - samples.at(-4), z - samples.at(-3));
      samples.push(s, x, z, distance, profile.width ?? edge.driveLanes[lane].width);
    }
    const result = compile(samples, edge.len);
    if (result) result.mapped = true;
    return result;
  });
  if (lanes.every(Boolean)) return lanes;
}

function bindMappedLanes(byKey, pinned, fallbacks, repairs) {
  for (const [key, edge] of byKey) {
    const reviewed = laneSections[key];
    // Measure cycle paint independently. Extrapolating out from the car
    // centres fails where a single strip is shared by opposing vehicles.
    const border = reviewed?.bikeBorder ?? cycleBorders[key];
    if (border && edge.driveLanes && edge.laneDefinition.bikes.length) {
      edge.bikeBorder = sectionLanes({ ...edge, lanes: [0] }, border)?.[0];
    }
    if (!edge.driveLanes || (edge.fittedLanes && !reviewed?.replaceFit) || edge.roadName === 'Apeldoornseweg') continue;
    // Only explicit measurements may shape a motorway or signal approach.
    // The last section must still meet the surveyed stop bar exactly.
    const constrained = edge.stopBar || edge.laneDefinition.fast;
    if (constrained && !reviewed) continue;
    const sections = reviewed ?? fallbacks?.[key] ?? repairs?.[key];
    if (sections) {
      const locks = edge.stopBar ? { ...pinned.get(edge), end: true } : pinned.get(edge);
      const lanes = sectionLanes(edge, sections, locks);
      if (lanes) {
        edge.fittedLanes = lanes;
        edge.sharedApproach = (sections.rows ?? sections).some(row => row.some((o, i) => i > 1 && o - row[i - 1] < 2));
        continue;
      }
    }
    if (constrained) continue;
    const ring = ROUNDABOUTS.has(edge.wayId);
    const path = mappedRoadPath(edge, ring);
    if (!path) continue;
    if (ring) {
      ringTangent(edge, false, path[0]);
      ringTangent(edge, true, path.at(-1));
    }
    const lanes = edge.lanes.map((_, lane) => mappedLane(edge, path, lane, ring, pinned.get(edge)));
    if (lanes.every(Boolean)) edge.fittedLanes = lanes;
  }
}

// A shape node normally has a one-metre inset. On the inside of a sharp
// bend the offset lane ends can pass each other, making the connector loop
// backwards. Give that turn room by shortening the two fallback paths.
function easeBends(byKey, pinned) {
  const adjustable = e => e.driveLanes && e.lanes.length === 1 && !e.laneDefinition.fast &&
    !e.stopBar && !e.layer && !e.bridge && !e.underpass && !ROUNDABOUTS.has(e.wayId) &&
    e.roadName !== 'Apeldoornseweg' && (!e.fittedLanes || e.fittedLanes[0]?.mapped);
  const trim = new Map();
  for (const [key, inset] of Object.entries(junctionInsets)) {
    const e = byKey.get(key);
    if (e && adjustable(e) && !pinned.get(e)?.[inset.start ? 'start' : 'end']) trim.set(e, inset);
  }
  for (const e of byKey.values()) {
    if (!e.to?.shape || e.moves?.length !== 1 || !adjustable(e) || pinned.get(e)?.end) continue;
    const f = e.moves[0].to;
    if (!adjustable(f) || pinned.get(f)?.start || f.to === e.from) continue;
    const start = fittedLanePoint(e, 0, e.len, {}), end = fittedLanePoint(f, 0, 0, {});
    const dot = start.dx * end.dx + start.dz * end.dz;
    if (dot < -0.5) continue;
    const x = end.x - start.x, z = end.z - start.z;
    const forward = Math.min(x * start.dx + z * start.dz, x * end.dx + z * end.dz);
    // Pulling both endpoints back by d adds d * (1 + dot) to each projection.
    // Even almost parallel sections need room for a lateral shift.
    // Measure it perpendicular to the bisector of the two tangents.
    const side = Math.abs(x * (start.dz + end.dz) - z * (start.dx + end.dx)) / Math.sqrt(2 + 2 * dot);
    const target = Math.max(2.5 * Math.sqrt(Math.max(0, 1 - dot * dot)), Math.sqrt(24 * side));
    const d = Math.min((target - forward) / (1 + dot), 4, e.len / 4, f.len / 4);
    if (d < 0.1) continue;
    trim.set(e, { ...trim.get(e), end: d });
    trim.set(f, { ...trim.get(f), start: d });
  }
  for (const [e, { start = 0, end = 0 }] of trim) {
    const last = e.len - end, original = e.fittedLanes?.[0]?.samples;
    const samples = [];
    let distance = 0;
    function append(s) {
      const { x, z, width } = fittedLanePoint(e, 0, s, {});
      if (samples.length) distance += Math.hypot(x - samples.at(-4), z - samples.at(-3));
      samples.push((s - start) * e.len / (last - start), x, z, distance, width);
    }
    append(start);
    for (let j = STRIDE; j < (original?.length ?? 0) - STRIDE; j += STRIDE) {
      if (original[j] > start + 0.04 && original[j] < last - 0.04) append(original[j]);
    }
    append(last);
    const path = compile(samples, e.len);
    if (path) {
      path.mapped = true;
      e.fittedLanes = [path];
    }
  }
}

// A profile is a set of small displacements relative to the already bent,
// trimmed lanes. A different live inset or a missing fit invalidates it.
export function profileAnchor(edge) {
  const anchor = [edge.len];
  for (const i of edge.lanes.keys()) for (const t of [0, 0.5, 1]) {
    const p = fittedLanePoint(edge, i, edge.len * t, {});
    anchor.push(p.x, p.z);
  }
  return anchor.map(x => Math.round(x * 100));
}

export function profiledLanes(edge, shifts) {
  if (!Array.isArray(shifts) || shifts.length !== edge.lanes.length) return;
  const count = Math.ceil(edge.len / 3), n = Math.ceil(edge.len);
  const lanes = shifts.map((cm, lane) => {
    if (!Array.isArray(cm) || cm.length !== count + 1 ||
        cm.some(x => !Number.isInteger(x) || Math.abs(x) > 400)) return;
    const samples = [];
    let distance = 0;
    for (let k = 0; k <= n; k++) {
      const s = k * edge.len / n, p = fittedLanePoint(edge, lane, s, {});
      // Uniform cubic B-spline stays inside the measured range. Fade to
      // zero before either join to preserve stop lines and turn tangents.
      const u = k * count / n, i = Math.floor(u), t = u - i, v = 1 - t;
      const offset = (v ** 3 * cm[Math.max(0, i - 1)] + (4 - 6*t*t + 3*t**3) * cm[i] +
        (4 - 6*v*v + 3*v**3) * cm[Math.min(count, i + 1)] + t ** 3 * cm[Math.min(count, i + 2)]) / 600;
      const fade = Math.max(0, Math.min(1, (Math.min(s, edge.len - s) - 1) / (5 + 3 * Math.abs(offset))));
      const d = offset * fade * fade * (3 - 2 * fade);
      const x = p.x - p.dz * d, z = p.z + p.dx * d;
      if (k) distance += Math.hypot(x - samples.at(-4), z - samples.at(-3));
      samples.push(s, x, z, distance, p.width);
    }
    const path = compile(samples, edge.len);
    if (!path) return;
    for (const end of [0, 1]) {
      const p = fittedLanePoint(edge, lane, end * edge.len, {});
      path.tangent.set([p.dx, p.dz], end * n * 2);
    }
    path.mapped = true;
    return path;
  });
  if (lanes.every(Boolean)) return lanes;
}

function bindProfiles(byKey, profiles, aerial = false) {
  let count = 0;
  for (const group of profiles ?? []) {
    // Both directions must still match. Never move just half a road.
    const changes = [];
    for (const [key, anchor, shifts] of group) {
      const edge = byKey.get(key);
      if (!edge || edge.fittedLanes?.some(p => p && !p.mapped)) break;
      if (aerial && (laneSections[key] || edge.stopBar || edge.layer || edge.bridge || edge.underpass ||
          edge.sharedApproach || edge.laneDefinition.fast || edge.lanes.length !== 1)) break;
      const current = profileAnchor(edge);
      if (current.length !== anchor.length || current.some((x, i) => x !== anchor[i])) break;
      // A stationary opposing lane is still part of the clearance check.
      if (shifts === null) {
        changes.push([edge, null]);
        continue;
      }
      const lanes = profiledLanes(edge, shifts);
      if (!lanes) break;
      changes.push([edge, lanes]);
    }
    if (changes.length !== group.length) continue;
    for (const [edge, lanes] of changes) if (lanes) {
      edge.fittedLanes = lanes;
      count++;
    }
  }
  return count;
}

export function bindApeldoornsewegCurves(network, edgeKey) {
  const mapped = new Map();
  for (const edge of network.edges) {
    if (edge.roadName !== 'Apeldoornseweg' || edge.fittedLanes?.every(Boolean)) continue;
    const path = mappedRoadPath(edge);
    if (!path) continue;
    const { sx, sz, dx, dz, rx, rz, len } = edge;
    // The median BGT centre is offset from the mapped axis on the two long one-way carriageways.
    const centerOffset = { w118547825: 0.9, w160287247: -1.3 }[edge.wayId] ?? 0;
    const taper = Math.min(16, len / 3);
    const stations = [...new Set([0, taper / 2, taper, len - taper, len - taper / 2, len,
      ...path.map(point => point.station).filter(station => station > 0 && station < len)])].sort((a, b) => a - b);
    edge.fittedLanes = edge.lanes.map((offset, lane) => {
      if (edge.fittedLanes?.[lane]) return edge.fittedLanes[lane];
      const samples = [];
      let distance = 0, px, pz;
      for (const station of stations) {
        const straightX = sx + dx * station + rx * offset;
        const straightZ = sz + dz * station + rz * offset;
        const [x, z] = mappedRoadPoint(path, station, offset + centerOffset);
        // Keep the archived junction endpoints while following the mapped shape between them.
        const t = Math.min(1, station / taper, (len - station) / taper);
        const weight = t * t * (3 - 2 * t);
        const laneX = straightX + (x - straightX) * weight;
        const laneZ = straightZ + (z - straightZ) * weight;
        if (samples.length) distance += Math.hypot(laneX - px, laneZ - pz);
        samples.push(station, laneX, laneZ, distance, edge.driveLanes?.[lane]?.width ?? 3.4);
        px = laneX;
        pz = laneZ;
      }
      return compile(samples, len);
    });
    mapped.set(edgeKey(edge), edge);
  }
  for (const edge of network.paintEdges ?? []) {
    const runtime = mapped.get(edgeKey(edge));
    if (!runtime || edge.lanes.length !== runtime.lanes.length) continue;
    edge.fittedLanes = runtime.fittedLanes;
    edge.fittedStationOffset = (edge.sx - runtime.sx) * edge.dx + (edge.sz - runtime.sz) * edge.dz;
  }
}

// A single cubic corner cuts across the verge at a staggered junction.
// Chain shorter arcs through the opening, retaining the connector stations.
function guidedTurn(start, end, guides, len) {
  const points = [start, ...guides.map(([x, z, dx, dz]) => ({ x, z, dx, dz })), end];
  const samples = [0, start.x, start.z, 0, start.width];
  let distance = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(3, Math.ceil(span / 0.5));
    const reach = 2 * span / (1 + Math.sqrt(Math.max(0, (1 + a.dx * b.dx + a.dz * b.dz) / 2)));
    for (let j = 1; j <= steps; j++) {
      const t = j / steps, u = 1 - t;
      const x = a.x + (b.x - a.x) * t * t * (3 - 2 * t) + u * t * reach * (u * a.dx - t * b.dx);
      const z = a.z + (b.z - a.z) * t * t * (3 - 2 * t) + u * t * reach * (u * a.dz - t * b.dz);
      distance += Math.hypot(x - samples.at(-4), z - samples.at(-3));
      samples.push(distance, x, z, distance, start.width);
    }
  }
  for (let i = 0; i < samples.length; i += STRIDE) samples[i] *= len / distance;
  const path = compile(samples, len);
  if (path) path.mapped = true;
  return path;
}

export function isRijkswegLaneChange(e, f) {
  return e.roadRef === 'N224' && f.roadRef === 'N224' && e.roadName === 'Rijksweg' &&
    f.roadName === e.roadName && e.driveLanes && f.driveLanes &&
    (e.lanes.length !== f.lanes.length || e.lanes.length === 1 && e.laneDefinition.totalCount !== f.laneDefinition.totalCount) &&
    !e.bridge && !f.bridge && !e.underpass && !f.underpass && e.layer === f.layer;
}

// Turn pockets on a ramp need the same taper. A signed merge already
// has a long setback in the graph and uses that space to close the lane.
function isRampLaneChange(e, f) {
  return e?.motorwayLink && f?.motorwayLink && e.to.shape && e.moves.length === 1 &&
    e.moves[0].to === f && e.lanes.length !== f.lanes.length && e.layer === f.layer &&
    !(e.turnTagsAtEnd && e.driveLanes[0].turns?.includes('merge_to_right'));
}

// At a shape node the link is only about two metres long. Carry the
// existing headings across it and open or close lanes along the approach.
// Where a median starts, the count per direction can stay the same but
// the offset goes from half the road to the centre of one carriageway.
export function taperLaneChange(e, move, fit) {
  const { to: f, out } = move;
  const divided = e.lanes.length === f.lanes.length;
  const opening = fit?.opening ?? (divided ? e.laneDefinition.totalCount === 2 : e.lanes.length < f.lanes.length);
  const wide = opening ? f : e, narrow = opening ? e : f;
  if (wide.len < (divided || wide.motorwayLink ? 12 : 24) || out.some(j => j < 0)) return false;
  const parent = opening
    ? wide.lanes.map((_, j) => out.reduce((best, k, i) => Math.abs(k - j) < Math.abs(out[best] - j) ? i : best, 0))
    : out;
  // Each continuing lane needs its own parent in the original order.
  if (new Set(out).size !== narrow.lanes.length || parent.some((p, i) => i && p < parent[i - 1])) return false;

  const n = Math.ceil(wide.len / 0.8);
  const reach = fit?.reach ?? (divided && wide.len < 56 ? wide.len : Math.min(36, wide.len - 3));
  if (!(reach > 0 && reach <= wide.len)) return false;
  const lanes = parent.map((source, lane) => {
    const p = fittedLanePoint(narrow, source, opening ? narrow.len : 0, {});
    const dot = p.dx * wide.dx + p.dz * wide.dz;
    if (dot < 0.9) return;
    // For a short arm at an island, blend the two endpoint tangents
    // directly to avoid retaining an abrupt shift in the old centreline.
    const far = reach === wide.len && fittedLanePoint(wide, lane, opening ? wide.len : 0, {});
    const samples = [];
    let length = 0;
    for (let k = 0; k <= n; k++) {
      const s = wide.len * k / n;
      const q = fittedLanePoint(wide, lane, s, {});
      if (far) {
        const d = s - (opening ? wide.len : 0);
        q.x = far.x + d * far.dx;
        q.z = far.z + d * far.dz;
      }
      const u = Math.min(1, (opening ? s : wide.len - s) / reach);
      const blend = u * u * (3 - 2 * u);
      // Intersect the incoming tangent with this station. Both branches
      // start at exactly the same point even on a curved carriageway.
      const along = ((wide.sx - p.x) * wide.dx + (wide.sz - p.z) * wide.dz + s) / dot;
      const x = q.x * blend + (p.x + p.dx * along) * (1 - blend);
      const z = q.z * blend + (p.z + p.dz * along) * (1 - blend);
      if (k) length += Math.hypot(x - samples.at(-4), z - samples.at(-3));
      samples.push(s, x, z, length, q.width);
    }
    const path = compile(samples, wide.len);
    if (path) {
      if (wide.motorwayLink || fit) path.tangent.set([p.dx, p.dz], opening ? 0 : n * 2);
      if (fit) {
        const other = fittedLanePoint(wide, lane, opening ? wide.len : 0, {});
        path.tangent.set([other.dx, other.dz], opening ? n * 2 : 0);
      }
      path.mapped = true;
    }
    return path;
  });
  if (!lanes.every(Boolean)) return false;
  wide.fittedLanes = lanes;
  if (!divided) wide.sharedApproach = true;
  return true;
}

// An unfitted ramp axis ends at the motorway node, several metres inside
// the carriageway. Interpolate the lateral displacement between the
// incoming tangent and the entry lane in the ramp's own station frame.
function fitEntryRamp(e, move, i) {
  const q = fittedLanePoint(move.to, move.entryLane + i, 0, {});
  const p = fittedLanePoint(e, i, 0, {});
  const dot = e.dx * q.dx + e.dz * q.dz;
  if (dot < 0.9) return;
  const endSlope = (e.dx * q.dz - e.dz * q.dx) / dot;
  const end = ((q.z - p.z) * q.dx - (q.x - p.x) * q.dz) / dot + e.len * endSlope;
  let start = 0, startSlope = 0;
  const incoming = e.from.in;
  if (e.from.shape && incoming.length === 1 && incoming[0].lanes.length === e.lanes.length) {
    const a = fittedLanePoint(incoming[0], i, incoming[0].len, {});
    const forward = e.dx * a.dx + e.dz * a.dz;
    if (forward > 0.9) {
      start = ((a.z - p.z) * a.dx - (a.x - p.x) * a.dz) / forward;
      startSlope = (e.dx * a.dz - e.dz * a.dx) / forward;
    }
  }
  const n = Math.max(4, Math.ceil(e.len / 1.5));
  const samples = [];
  let length = 0;
  for (let k = 0; k <= n; k++) {
    const t = k / n, s = t * e.len;
    const offset = start + (end - start) * t * t * (3 - 2 * t)
      + e.len * t * (1 - t) * ((1 - t) * startSlope - t * endSlope);
    const x = p.x + s * e.dx + offset * e.rx;
    const z = p.z + s * e.dz + offset * e.rz;
    if (k) length += Math.hypot(x - samples.at(-4), z - samples.at(-3));
    samples.push(s, x, z, length, p.width);
  }
  const path = compile(samples, e.len);
  if (path) {
    path.tangent.set([q.dx, q.dz], n * 2);
    path.mapped = true;
  }
  return path;
}

// The first ramp edge starts on the shared motorway axis, often several
// lanes left of the exit stripe. Keep its longitudinal stations, but turn
// out from the actual exit lane towards the next independent ramp section.
function fitExitRamp(e, move, j) {
  const f = move.to;
  const p = fittedLanePoint(e, move.exitStart + j, e.len, {});
  const a = fittedLanePoint(f, j, 0, {});
  const b = fittedLanePoint(f, j, f.len, {});
  const next = f.moves.length === 1 && f.moves[0];
  const q = next && next.out[j] >= 0 ? fittedLanePoint(next.to, next.out[j], 0, {}) : b;
  const along = u => (u.x - p.x) * p.dx + (u.z - p.z) * p.dz;
  const first = along(a), last = along(b), gap = along(q) - last;
  const dot = p.dx * q.dx + p.dz * q.dz;
  if (!(first > 0 && last > first && gap >= 0 && dot > 0.9)) return;
  const slope = (p.dx * q.dz - p.dz * q.dx) / dot;
  const end = (q.z - p.z) * p.dx - (q.x - p.x) * p.dz - gap * slope;
  if (end <= 0 || slope < 0) return;
  // Hermite interpolation with zero initial slope. A steep downstream
  // tangent would make a cubic bow left. Delay the turn in that case.
  const ratio = q === b ? 2 : slope * last / end;
  const reach = last * (ratio > 3 ? 3 / ratio : 1);
  const k = Math.min(3, ratio);
  const progress = s => Math.max(0, 1 - (last - s) / reach);
  const offset = t => end * t * t * (3 - 2 * t - k * (1 - t));
  const n = Math.max(6, Math.ceil(f.len));
  const samples = [];
  let distance = 0;
  for (let i = 0; i <= n; i++) {
    const s = first + (last - first) * i / n;
    const d = offset(progress(s));
    const x = p.x + s * p.dx - d * p.dz;
    const z = p.z + s * p.dz + d * p.dx;
    if (i) distance += Math.hypot(x - samples.at(-4), z - samples.at(-3));
    samples.push(f.len * i / n, x, z, distance, a.width);
  }
  const path = compile(samples, f.len);
  if (path) {
    // The short connector preceding this edge is itself a cubic. Its
    // second handle must also stay on the exit side of the tangent.
    // Leave a small margin below 3 for the circular-arc handle length.
    const t = progress(first);
    const startSlope = Math.min(2.99 * offset(t) / first, end * t * (6 * (1 - t) + k * (3 * t - 2)) / reach);
    const norm = Math.hypot(1, startSlope);
    path.tangent.set([(p.dx - p.dz * startSlope) / norm, (p.dz + p.dx * startSlope) / norm]);
    if (q !== b) path.tangent.set([q.dx, q.dz], n * 2);
    path.mapped = true;
  }
  return path;
}

// Measured cross sections and stop bars share one reference frame with traffic.
// A scene closure can change both edge length and lane order.
function bindMarkings(network, byKey, data, paths, keyFor, originalConnector) {
  const applied = new Set();
  for (const { key, anchor, shifts, stops } of data.corrections) {
    const e = byKey.get(key);
    if (!e || !sameAnchor(profileAnchor(e), anchor)) continue;
    if (stops && (!e.to.signal || e.stopBar || stops.length !== e.lanes.length ||
        stops.some(s => !Number.isFinite(s) || s < 0 || s >= e.len))) continue;
    if (shifts) {
      const lanes = profiledLanes(e, shifts);
      if (!lanes) continue;
      e.fittedLanes = lanes.map((p, i) => {
        const old = e.fittedLanes?.[i];
        if (!shifts[i].some(Boolean)) return old;
        if (old && !old.mapped) delete p.mapped;
        return p;
      });
    }
    if (stops) e.signalInsets = stops;
    applied.add(key);
  }
  network.surveyPaint = data.features.filter(m => m.kind !== 'stop' || applied.has(m.road));
  let tapers = 0, turns = 0;
  for (const { from, to, start, end, out, fit } of data.tapers ?? []) {
    const e = byKey.get(from), f = byKey.get(to);
    const move = e?.moves.find(m => m.to === f);
    if (!move || !e.to.shape || !sameAnchor(move.out, out) ||
        !sameAnchor(profileAnchor(e), start) || !sameAnchor(profileAnchor(f), end)) continue;
    if (!taperLaneChange(e, move, fit)) continue;
    // Both sides now meet on one tangent. Discard older short sideways
    // joins, including any lane pair reserved for scheduled buses.
    for (const i of e.lanes.keys()) for (const j of f.lanes.keys()) paths.delete(keyFor(e,i,f,j));
    tapers++;
  }
  for (const [from, i, to, j, check, a, b] of data.turns) {
    const e = byKey.get(from), f = byKey.get(to);
    if (!e || !f || !e.moves.some(m => m.to === f && m.out[i] === j)) continue;
    const p = fittedLanePoint(e, i, e.len, {}), q = fittedLanePoint(f, j, 0, {});
    if (!sameAnchor(turnAnchor(p, q), check)) continue;
    const id = keyFor(e, i, f, j);
    const len = (paths.get(id) ?? originalConnector(e, i, f, j)).len;
    const path = fittedTurn(p, q, len, a, b);
    if (path) { paths.set(id, path); turns++; }
  }
  return { roads: applied.size, tapers, turns };
}

const sameAnchor = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
export function turnAnchor(p, q) {
  return [p, q].flatMap(t => [t.x, t.z, t.dx * 100, t.dz * 100].map(v => Math.round(v * 100)));
}

// Two independently fitted Bézier handles. Use arc length for motion and
// retain the incoming and outgoing headings exactly, including on short joins.
export function fittedTurn(p, q, len, a, b) {
  const n = Math.max(12, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / .35));
  const samples = [];
  let distance = 0;
  for (let k = 0; k <= n; k++) {
    const t = k/n, u = 1-t;
    const x = p.x + (q.x-p.x)*t*t*(3-2*t) + 3*u*t*(u*a*p.dx - t*b*q.dx);
    const z = p.z + (q.z-p.z)*t*t*(3-2*t) + 3*u*t*(u*a*p.dz - t*b*q.dz);
    if (k) distance += Math.hypot(x - samples.at(-4), z - samples.at(-3));
    samples.push(distance, x, z, distance, p.width);
  }
  for (let k = 0; k <= n; k++) samples[k*STRIDE] *= len / distance;
  const path = compile(samples, len);
  if (path) {
    path.tangent.set([p.dx, p.dz]);
    path.tangent.set([q.dx, q.dz], n*2);
    path.mapped = true;
  }
  return path;
}

export function bindEdeFittedLanes(network, asset, edgeKey) {
  const stats = { edges: 0, lanes: 0, connectors: 0, replacedConnectors: 0, rejectedEdges: 0, rejectedConnectors: 0 };
  const byKey = new Map(), pinned = new Map(), fits = new Map();
  for (const edge of network.edges) if (edge.wayId) byKey.set(edgeKey(edge), edge);
  for (const [key, record] of Object.entries(asset?.edges ?? {})) {
    const edge = byKey.get(key);
    if (!edge || !Array.isArray(record?.lanes) || record.lanes.length !== edge.lanes.length ||
        !Array.isArray(record.start) || record.start.length !== 2 || !record.start.every(Number.isFinite) || Math.hypot(record.start[0] - edge.sx, record.start[1] - edge.sz) > POINT_EPSILON) {
      stats.rejectedEdges++;
      continue;
    }
    const fit = record.lanes.map(row => row && compile(row, edge.len));
    if (!fit.some(Boolean) || record.lanes.some((row, i) => row && !fit[i])) {
      stats.rejectedEdges++;
      continue;
    }
    fits.set(edge, fit);
  }
  const originalConnector = network.connector, originalPoint = network.curvePoint;
  const paths = new Map(), source = {}, target = {}, endpoint = {};
  const keyFor = (e, i, f, j) => ((e.id * 16 + i) * network.edges.length + f.id) * 16 + j;
  const close = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) <= POINT_EPSILON;
  // The bake uses the unobstructed graph. Scene obstacles can remove a
  // road, change its insets or close one turn. Check the original connector
  // stations before publishing any fits, and isolate stale junctions.
  const pending = [], stale = new Set();
  const unfittedEntry = e => e?.motorwayLink && !fits.has(e) && e.moves.length === 1 && e.moves[0].entryLane != null;
  const exits = new Map();
  for (const e of byKey.values()) for (const move of e.moves ?? []) {
    if (move.exitStart != null && move.to.motorwayLink) exits.set(move.to, { e, move });
  }
  function laneEnd(edge, lane, station, out) {
    const fit = fits.get(edge)?.[lane];
    return fit ? pointOn(fit, station, out) : fittedLanePoint(edge, lane, station, out);
  }
  for (const [from, destinations] of Object.entries(asset?.connectors ?? {})) for (const [to, records] of Object.entries(destinations)) {
    const e = byKey.get(from), f = byKey.get(to);
    for (const [pair, samples] of Object.entries(records)) {
      const [i, j] = pair.split(':').map(Number);
      // Rebuild both ends of a reshaped approach and discard obsolete
      // ramp paths that crossed the through lanes in earlier bakes.
      if (unfittedEntry(e) || unfittedEntry(f) || exits.has(e) || exits.has(f) ||
          isRampLaneChange(e, f) ||
          e?.moves.some(m => m.to === f && (m.keepLane && i !== j || m.entryLane != null && j !== m.entryLane + i)) ||
          laneSections[from]?.replaceFit || laneSections[to]?.replaceFit) {
        stats.replacedConnectors++;
        continue;
      }
      if (!e || !f || e.lanes[i] == null || f.lanes[j] == null || !e.moves.some(move =>
        move.to === f && (move.out[i] === j || network.alternateBusMove?.(e, move, i, j)))) {
        stats.rejectedConnectors++;
        continue;
      }
      const old = originalConnector(e, i, f, j);
      const path = compile(samples, old.len);
      if (!path || !close(laneEnd(e, i, e.len, source), pointOn(path, 0, endpoint)) ||
          !close(laneEnd(f, j, 0, target), pointOn(path, old.len, endpoint))) {
        stale.add(e);
        stale.add(f);
        stats.rejectedConnectors++;
        continue;
      }
      // On a widening approach a short join can encode a full lateral
      // shift from an unfitted lane. Apply the reviewed taper upstream
      // and connect the new endpoint to the fitted lane instead.
      if (e.to?.shape && e.wayId === f.wayId && !fits.has(e) && fits.has(f) &&
          laneSections[from] && e.lanes.length < f.lanes.length && old.len < 4) {
        stats.replacedConnectors++;
        continue;
      }
      pending.push({ e, i, f, j, path });
    }
  }
  for (const [edge, fit] of fits) {
    if (stale.has(edge)) { stats.rejectedEdges++; continue; }
    edge.fittedLanes = fit;
    stats.edges++;
    stats.lanes += fit.filter(Boolean).length;
  }
  for (const { e, i, f, j, path } of pending) {
    if (stale.has(e) || stale.has(f)) { stats.rejectedConnectors++; continue; }
    paths.set(keyFor(e, i, f, j), path);
    if (!e.fittedLanes) pinned.set(e, { ...pinned.get(e), end: true });
    if (!f.fittedLanes) pinned.set(f, { ...pinned.get(f), start: true });
    stats.connectors++;
  }
  bindMappedLanes(byKey, pinned, asset?.fallbacks, asset?.repairs);
  easeBends(byKey, pinned);
  for (const e of byKey.values()) {
    if (unfittedEntry(e) && !e.fittedLanes) {
      const lanes = e.lanes.map((_, i) => fitEntryRamp(e, e.moves[0], i));
      if (lanes.every(Boolean)) e.fittedLanes = lanes;
    }
    if (!e.to?.shape || e.moves?.length !== 1) continue;
    const move = e.moves[0], f = move.to;
    if (isRampLaneChange(e, f)) {
      taperLaneChange(e, move);
      continue;
    }
    if (!isRijkswegLaneChange(e, f) || !taperLaneChange(e, move)) continue;
    // The old baked connectors used the full-width lane offsets here.
    // Rebuild every crossing of this seam, including alternate bus lanes.
    for (const i of e.lanes.keys()) for (const j of f.lanes.keys()) {
      if (paths.delete(keyFor(e, i, f, j))) {
        stats.replacedConnectors++;
        stats.connectors--;
      }
    }
  }
  if (asset?.profiles) stats.profiled = bindProfiles(byKey, asset.profiles);
  if (asset?.profiles && asset.aiProfiles) stats.aerial = bindProfiles(byKey, asset.aiProfiles, true);
  for (const [f, { e, move }] of exits) {
    const lanes = f.lanes.map((_, j) => fitExitRamp(e, move, j));
    if (lanes.every(Boolean)) f.fittedLanes = lanes;
  }
  for (const e of byKey.values()) for (const { to: f, out } of e.moves ?? []) {
    const guides = junctionGuides(e, f);
    if (!guides) continue;
    for (const [i, j] of out.entries()) {
      const key = keyFor(e, i, f, j);
      if (j < 0 || paths.has(key)) continue;
      const path = guidedTurn(fittedLanePoint(e, i, e.len, {}), fittedLanePoint(f, j, 0, {}),
        guides, originalConnector(e, i, f, j).len);
      if (path) paths.set(key, path);
    }
  }
  if (asset?.profiles && asset.aiProfiles && asset.markings) {
    bindApeldoornsewegCurves(network, edgeKey);
    stats.markings = bindMarkings(network, byKey, asset.markings, paths, keyFor, originalConnector);
  }
  for (const edge of network.paintEdges ?? []) if (edge.wayId) {
    if (ROUNDABOUTS.has(edge.wayId)) edge.roundabout = true;
    const runtime = byKey.get(edgeKey(edge));
    if (runtime?.signalInsets) edge.signalInsets = runtime.signalInsets;
    if (!(runtime?.fittedLanes || runtime?.bikeBorder) || edge.lanes.length !== runtime.lanes.length) continue;
    edge.bikeBorder = runtime.bikeBorder;
    edge.fittedLanes = runtime.fittedLanes;
    edge.sharedApproach = runtime.sharedApproach;
    edge.fittedStationOffset = (edge.sx - runtime.sx) * edge.dx + (edge.sz - runtime.sz) * edge.dz;
  }

  if (!paths.size) return stats;
  network.connector = (e, i, f, j) => paths.get(keyFor(e, i, f, j)) ?? originalConnector(e, i, f, j);
  network.curvePoint = (curve, station, out) => {
    if (curve.samples) return pointOn(curve, station, out);
    out.stationScale = 1;
    return originalPoint(curve, station, out);
  };
  return stats;
}
