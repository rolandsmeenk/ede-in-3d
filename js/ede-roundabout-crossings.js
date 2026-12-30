import { MOTOR, FOOT } from './road-access.js?v=20261122-startup';
import { EDE_DRIVING_CONTROL_EVIDENCE } from './ede-driving-control-evidence.js';
import { completeZebra } from './ede-driving-controls.js';
import { reviewedLinks, reviewedWalks } from './ede-reviewed-zebras.js';

const ringWays = new Set(EDE_DRIVING_CONTROL_EVIDENCE.roundabouts);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Use the same roundabouts as the driving controls. A ring can consist of
// several one-way OSM ways. Test distance to the edges, including long chords.
export function roundaboutSites(roads, crossings) {
  const sites = [];
  for (const road of roads) {
    if (!ringWays.has(road.id) || road.layer || road.bridge || road.tunnel) continue;
    const site = { nodes: new Set(road.nodeIds), roads: [road], crossings: [] };
    for (let i = sites.length - 1; i >= 0; i--) {
      if (!road.nodeIds.some(id => sites[i].nodes.has(id))) continue;
      const [other] = sites.splice(i, 1);
      for (const id of other.nodes) site.nodes.add(id);
      site.roads.push(...other.roads);
    }
    sites.push(site);
  }
  for (const c of crossings) {
    if (c.layer || c.bridge || c.tunnel || !c.marked || !c.markings?.startsWith('zebra')) continue;
    let nearest, limit = 30;
    for (const site of sites) for (const { pts } of site.roads) {
      for (let i = 2; i < pts.length; i += 2) {
        const x = c.x - pts[i - 2], z = c.z - pts[i - 1], dx = pts[i] - pts[i - 2], dz = pts[i + 1] - pts[i - 1];
        const s = Math.min(1, Math.max(0, (x * dx + z * dz) / (dx * dx + dz * dz || 1)));
        const d = Math.hypot(x - s * dx, z - s * dz);
        if (d < limit) { limit = d; nearest = site; }
      }
    }
    nearest?.crossings.push(c);
  }
  return sites;
}

// Separate carriageways often have separate VOP or OSM records. Keep one
// traversal across the refuge, retaining the control ID of each approach.
function crossingGroups(features) {
  const groups = [];
  for (const c of features) {
    if (!completeZebra(c) || c.ends?.length !== 2 || !c.tangent) continue;
    const group = groups.find(list => list.some(other => {
      const [tx, tz] = other.tangent;
      return Math.abs(tx * c.tangent[0] + tz * c.tangent[1]) > 0.88 &&
        Math.abs((c.x - other.x) * tx + (c.z - other.z) * tz) < 2.2 &&
        c.ends.some(a => other.ends.some(b => distance(a, b) < 6));
    }));
    if (group) group.push(c);
    else groups.push([c]);
  }
  return groups;
}

// The automatic match needs sidewalks in the OSM graph at both curbs.
// Where these are missing, build the reviewed BGT walks atomically. Keep
// zebra tracks as intermediate legs so the walker waits before entering.
function connectReviewedWalks(sites, paths, existing, tracks, paving,
  { trackBetween, endPoint, clear, motorCrossings, connect }) {
  const used = new Set();
  if (!paving) return used;
  const features = new Map(sites.flatMap(s => s.crossings.map(c => [c.id, c])));
  const junctions = new Map();
  function anchor({ way, x, z }) {
    let point, ports = [], nearest = 1.5;
    for (const t of paths.get(way) ?? []) {
      if (!t.allowed.every(Boolean)) continue;
      for (const end of [0, 1]) {
        const p = endPoint(t, end), gap = distance([x, z], p);
        if (point && distance(point, p) < 0.01) ports.push({ t, end });
        else if (gap < nearest) {
          nearest = gap;
          point = p;
          ports = [{ t, end }];
        }
      }
    }
    return { point, ports };
  }
  function segment(a, b, ids) {
    const t = trackBetween(a, b, { kind: ids ? 'crossing' : 'footway', layer: 0, width: ids ? 2 : 1.6,
      populationWidth: ids ? 0 : 1.6, exclusive: true, noSpawn: !!ids, allowed: [true, true] });
    if (!t || !clear(t)) return;
    const hits = motorCrossings(t);
    if (!ids) {
      if (hits.length) return;
      for (let s = 0.25; s < t.len; s += 0.5) {
        if (!paving.at(t.ax + t.ux * s, t.az + t.uz * s)) return;
      }
      return t;
    }
    if (!hits.length || t.len > 23 || ![a, b].every(p => ['foot', 'island'].includes(paving.at(...p)))) return;
    const ways = new Set();
    for (const id of ids) {
      const c = features.get(id);
      if (!c || used.has(id) || c.control !== 'uncontrolled' || !c.tangent) return;
      const dx = c.x - t.ax, dz = c.z - t.az, s = dx * t.ux + dz * t.uz;
      if (s < -0.5 || s > t.len + 0.5 || Math.abs(dx * t.uz - dz * t.ux) > 1.5 ||
          Math.abs(c.tangent[0] * t.ux + c.tangent[1] * t.uz) > 0.5) return;
      ways.add(c.wayId);
      for (const e of c.edges) if (e.modes & MOTOR && !e.layer && e.confidence >= 0.85) ways.add(e.way);
      if (existing.some(other => c.osmNodeIds?.includes(other.osmId) ||
          other.wayIds.some(w => ways.has(w)) && Math.hypot(other.x - c.x, other.z - c.z) < 4)) return;
    }
    if (hits.some(hit => !ways.has(hit.road.wayId))) return;
    const [x, z] = endPoint(t, 0.5);
    t.crossing = { x, z, wayIds: [...ways], featureIds: ids, reviewed: true, control: 'yield', markings: 'zebra' };
    t.node = { curb: [], walkers: [] };
    return t;
  }
  function join(a, ea, b, eb, crossing) {
    connect(a, ea, b, eb, crossing ? [{ track: crossing, dir: 1 }] : []);
    connect(b, eb, a, ea, crossing ? [{ track: crossing, dir: -1 }] : []);
  }
  function attach({ point, ports }, t, end) {
    const key = point.join(',');
    if (!junctions.has(key)) junctions.set(key, ports);
    const others = junctions.get(key);
    for (const p of others) join(t, end, p.t, p.end);
    others.push({ t, end });
  }
  function install(walk) {
    const nodes = walk.map(p => p.way ? anchor(p) : p.ids ? p : { point: p, ports: [] });
    if (nodes.some(n => !n.ids && !n.point)) return;
    const parts = [];
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1].point, ids = nodes[i].ids;
      if (ids) i++;
      const part = segment(a, nodes[i].point, ids);
      if (!part) return;
      parts.push(part);
    }
    tracks.push(...parts);
    attach(nodes[0], parts[0], 0);
    attach(nodes.at(-1), parts.at(-1), 1);
    for (let i = 1; i < parts.length; i++) {
      const prev = parts[i - 1];
      if (parts[i].crossing) {
        const crossing = parts[i++];
        for (const id of crossing.crossing.featureIds) used.add(id);
        join(prev, 1, parts[i], 0, crossing);
      } else join(prev, 1, parts[i], 0);
    }
  }
  for (const walk of reviewedWalks) install(walk);
  for (const { requires, points } of reviewedLinks) if (used.has(requires)) install(points);
  return used;
}

export function connectRoundaboutCrossings(roads, crossings, tracks, paving, helpers) {
  const { trackBetween, endPoint, clear, motorCrossings, connect } = helpers;
  const sites = roundaboutSites(roads, crossings);
  const paths = new Map(), existing = [], arrivals = new Map();
  const matchedPaths = new Set(sites.flatMap(site => site.crossings.flatMap(c =>
    c.edges.filter(edge => edge.modes === FOOT).map(edge => edge.way))));
  for (const walk of reviewedWalks) for (const p of walk) if (p.way) matchedPaths.add(p.way);
  for (const { points } of reviewedLinks) for (const p of points) if (p.way) matchedPaths.add(p.way);
  for (const t of tracks) {
    if (t.structure || t.layer) continue;
    if (t.crossing) existing.push(t.crossing);
    else if (!t.noSpawn && matchedPaths.has(t.wayId)) {
      if (!paths.has(t.wayId)) paths.set(t.wayId, []);
      paths.get(t.wayId).push(t);
    }
    for (const links of t.links) for (const path of links) {
      const { track, dir } = path.at(-1);
      if (matchedPaths.has(track.wayId)) arrivals.set(track, (arrivals.get(track) ?? 0) | (dir > 0 ? 1 : 2));
    }
  }
  const reviewed = connectReviewedWalks(sites, paths, existing, tracks, paving, helpers);
  for (const site of sites) for (const group of crossingGroups(site.crossings.filter(c => !reviewed.has(c.id)))) {
    const ways = new Set(), ends = [];
    for (const c of group) {
      for (const edge of c.edges) if (edge.modes & MOTOR && edge.confidence >= 0.85 && !edge.layer) ways.add(edge.way);
      for (const [i, point] of c.ends.entries()) {
        const foot = c.edges.filter(edge => edge.modes === FOOT && c.sidewalks[i].edges.includes(edge.key));
        ends.push({ point, paths: new Set(foot.map(e => e.way)) });
      }
    }
    if (!ways.size || group.some(c => existing.some(t => c.osmNodeIds?.includes(t.osmId) ||
      t.wayIds.some(w => ways.has(w)) && Math.hypot(t.x - c.x, t.z - c.z) < 4))) continue;
    const [tx, tz] = group[0].tangent;
    ends.sort((a, b) => (a.point[1] - b.point[1]) * tx - (a.point[0] - b.point[0]) * tz);
    const left = ends[0], right = ends.at(-1), length = distance(left.point, right.point);
    if (length < 2 || length > 21) continue;
    const ux = (right.point[0] - left.point[0]) / length, uz = (right.point[1] - left.point[1]) / length;
    const pointAt = s => [left.point[0] + ux * s, left.point[1] + uz * s];
    // The paint sometimes ends well inside the road. Continue along its axis
    // to the first surveyed footpath, so pedestrians wait clear of traffic.
    function landing(start, sign) {
      let refuge, cyclePath;
      if (paving) for (let s = 0; s <= 4; s += 0.25) {
        const p = pointAt(start + sign * (s + 0.5));
        const use = paving.at(...p);
        if (use === 'foot') {
          const inset = pointAt(start + sign * (s + 1));
          return !cyclePath && paving.at(...inset, 'foot') ? inset : p;
        }
        if (use === 'bikes') cyclePath = true;
        if (!refuge && use === 'island') refuge = pointAt(start + sign * (s + 1));
      }
      return refuge ?? pointAt(start + sign * 0.5);
    }
    const start = landing(0, -1), finish = landing(length, 1);
    const crossing = trackBetween(start, finish, { kind: 'crossing', layer: 0, width: 2,
      populationWidth: 0, exclusive: true, noSpawn: true, allowed: [true, true] });
    if (!crossing || crossing.len > 23 || !clear(crossing)) continue;
    const hits = motorCrossings(crossing);
    if (!hits.length || hits.some(hit => !ways.has(hit.road.wayId))) continue;

    // At a flared corner the direct line from the last path vertex to the
    // zebra can cut over the curb. Look for a short paved bend first.
    const connector = (a, b) => trackBetween(a, b, { kind: 'connector', layer: 0, width: 2,
      populationWidth: 0, exclusive: true, noSpawn: true, allowed: [true, true] });
    const usable = t => t && clear(t) && !motorCrossings(t).length;
    function paved(t) {
      for (let s = 0.25; s < t.len; s += 0.5) {
        if (!paving.at(t.ax + t.ux * s, t.az + t.uz * s)) return false;
      }
      return true;
    }
    function bend(t, end, q, landing, direct) {
      if (!paving || direct.len < 2 || paved(direct)) return;
      for (let d = 0.5; d <= 4; d += 0.5) for (const sign of [-1, 1]) {
        for (const fraction of [0.5, 0.25, 0.75, 0, 1]) {
          const [x, z] = endPoint(direct, fraction);
          const p = [x - direct.uz * sign * d, z + direct.ux * sign * d];
          if (!paving.at(...p, 'foot')) continue;
          const adjusted = end ? trackBetween(q, p, t) : trackBetween(p, q, t);
          const link = connector(p, landing);
          if (usable(adjusted) && usable(link) && paved(adjusted) && paved(link)) return { adjusted, link };
        }
      }
    }

    // Use the baked sidewalk matches by way, since the BGT fit can subdivide
    // the original path and move the end of a stub by several metres.
    function approach(side, sign, landing) {
      let best, score = Infinity, branch;
      for (const id of side.paths) for (const t of paths.get(id) ?? []) {
        if (!t.allowed.every(Boolean)) continue;
        for (const end of [0, 1]) {
          const p = endPoint(t, end), q = endPoint(t, 1 - end);
          const along = (p[0] - left.point[0]) * ux + (p[1] - left.point[1]) * uz;
          const gap = distance(p, landing);
          if ((along - length / 2) * sign < -0.3 || gap > 8 || gap >= score) continue;
          // A through path can serve the crossing without moving a connected
          // vertex. Both walking directions can turn onto the short approach.
          if (t.links[end].length || (arrivals.get(t) & (1 << end))) {
            if (gap > (branch?.gap ?? Infinity) + 0.01) continue;
            if (branch && distance(p, branch.p) < 0.01) {
              branch.ports.push({ t, end });
              continue;
            }
            const link = connector(p, landing);
            // A long through segment may lack an intermediate vertex when
            // scenery blocks its BGT fit. Only extend over continuous paving.
            if (link && (!usable(link) || gap > 6.5 && (!paving || !paved(link)))) continue;
            branch = { p, link, gap, ports: [{ t, end }] };
            continue;
          }
          const adjusted = end ? trackBetween(q, landing, t) : trackBetween(landing, q, t);
          if (!usable(adjusted) || adjusted.ux * t.ux + adjusted.uz * t.uz < -0.15) continue;
          best = { ports: [{ t, end }], adjusted, ...bend(t, end, q, landing, adjusted) };
          score = gap;
        }
      }
      return best ?? branch;
    }
    const a = approach(left, -1, start), b = approach(right, 1, finish);
    if (!a || !b || a.ports.some(p => b.ports.some(q => p.t === q.t ||
        p.t.links[p.end].some(path => path.at(-1).track === q.t)))) continue;
    for (const { ports, adjusted } of [a, b]) if (adjusted) {
      const { t } = ports[0];
      Object.assign(t, adjusted, { links: t.links });
    }
    const [x, z] = endPoint(crossing, 0.5);
    crossing.crossing = { x, z, wayIds: [...ways], featureIds: group.map(c => c.id), control: 'yield',
      osmId: group[0].osmNodeIds?.[0], markings: 'zebra' };
    crossing.node = { curb: [], walkers: [] };
    tracks.push(crossing);
    function join(from, to, dir) {
      const legs = [{ track: crossing, dir }];
      if (from.link) legs.unshift({ track: from.link, dir: 1 });
      if (to.link) legs.push({ track: to.link, dir: -1 });
      for (const p of from.ports) for (const q of to.ports) connect(p.t, p.end, q.t, q.end, legs);
    }
    join(a, b, 1);
    join(b, a, -1);
  }
}
