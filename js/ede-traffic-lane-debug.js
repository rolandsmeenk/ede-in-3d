import * as THREE from 'three/webgpu';
import { fittedLanePoint } from './ede-lane-geometry.js';
import { indexLocalRoads } from './traffic-area.js';

const REACH = 230;
const REBUILD_DISTANCE = 56;
const VERTEX_LIMIT = 48000;
const LIFT = 0.28;

// One lazily allocated, camera-local mesh per overlay. Wider paths draw
// underneath narrower ones so shared walking and cycling routes stay visible.
function createPathOverlay(scene, name, order, ground, draw) {
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.MeshBasicNodeMaterial({ vertexColors: true, side: THREE.DoubleSide,
    transparent: true, depthWrite: false, fog: false, toneMapped: false });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = order;
  scene.add(mesh);

  const current = {}, previous = {};
  let positions, colors, length = 0, enabled = false;
  let lastX = Infinity, lastZ = Infinity;

  function prepare() {
    positions = new THREE.BufferAttribute(new Float32Array(VERTEX_LIMIT * 3), 3).setUsage(THREE.DynamicDrawUsage);
    colors = new THREE.BufferAttribute(new Float32Array(VERTEX_LIMIT * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', positions);
    geometry.setAttribute('color', colors);
  }

  function vertex(point, lateral, forward, color, shade = 1) {
    positions.setXYZ(length, point.x - point.dz * lateral + point.dx * forward, point.y,
      point.z + point.dx * lateral + point.dz * forward);
    colors.setXYZ(length++, color.r * shade, color.g * shade, color.b * shade);
  }

  function trace(pointAt, edge, start, end, halfWidth, color, { toEdge, curvature, allowed, connector, tintAt } = {}) {
    // Keep chords close to the driven arc without spending the vertex budget on straights.
    const step = Math.max(0.45, Math.min(2.4, Math.sqrt(0.12 / (curvature || 0.001))));
    const intervals = Math.max(1, Math.ceil((end - start) / step));
    const shade = toEdge ? 0.55 : 1;
    for (let i = 0; i <= intervals && length + 6 <= VERTEX_LIMIT; i++) {
      pointAt(start + (end - start) * i / intervals, current);
      current.y = ground(edge, current.x, current.z, toEdge) + LIFT;
      if (i) {
        const tint = tintAt?.((previous.x + current.x) / 2, (previous.z + current.z) / 2) ?? color;
        vertex(previous, -halfWidth, 0, tint, shade);
        vertex(previous, halfWidth, 0, tint, shade);
        vertex(current, -halfWidth, 0, tint, shade);
        vertex(previous, halfWidth, 0, tint, shade);
        vertex(current, halfWidth, 0, tint, shade);
        vertex(current, -halfWidth, 0, tint, shade);
      }
      Object.assign(previous, current);
    }
    if (toEdge || connector || end - start < (allowed ? 2 : 5)) return;
    const arrows = Math.ceil((end - start) / 32);
    const both = allowed?.[0] && allowed[1];
    const scale = allowed ? Math.min(0.8, (end - start) / (both ? 5 : 2)) : 1;
    for (let d = 0; d < (allowed ? 2 : 1); d++) {
      if (allowed && !allowed[d]) continue;
      const direction = d ? -1 : 1;
      for (let i = 0; i < arrows && length + 3 <= VERTEX_LIMIT; i++) {
        const s = start + (end - start) * (i + 0.5) / arrows;
        pointAt(s + (both ? direction * scale : 0), current);
        current.y = ground(edge, current.x, current.z) + LIFT + 0.01;
        vertex(current, 0, direction * 1.05 * scale, color);
        vertex(current, -0.55 * scale, -direction * 0.6 * scale, color);
        vertex(current, 0.55 * scale, -direction * 0.6 * scale, color);
      }
    }
  }

  function diamond(pointAt, edge, s, color) {
    if (length + 6 > VERTEX_LIMIT) return;
    pointAt(s, current);
    current.y = ground(edge, current.x, current.z) + LIFT + 0.03;
    for (const side of [-1, 1]) {
      vertex(current, 0, -0.55, color);
      vertex(current, side * 0.55, 0, color);
      vertex(current, 0, 0.55, color);
    }
  }

  function update({ x, z }) {
    if (!enabled || Math.hypot(x - lastX, z - lastZ) < REBUILD_DISTANCE) return;
    if (!positions) prepare();
    lastX = x;
    lastZ = z;
    length = 0;
    draw(x, z, trace, () => length + 6 > VERTEX_LIMIT, diamond);
    geometry.setDrawRange(0, length);
    mesh.visible = length > 0;
    if (!mesh.visible) return;
    for (const attribute of [positions, colors]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, length * 3);
      attribute.needsUpdate = true;
    }
  }

  return { update, invalidate() { lastX = Infinity; }, setEnabled(value) {
    enabled = value;
    if (!enabled) mesh.visible = false;
    lastX = Infinity;
  } };
}

export function createTrafficLaneDebug(scene, { network, busPaths, roadGround }) {
  const fitted = new THREE.Color(0x38e9ff), fallback = new THREE.Color(0xffb027), bus = new THREE.Color(0xcf88ff);
  const edges = [], signals = [], schedules = new Map();
  let query;
  function prepare() {
    for (const { legs } of busPaths.values()) {
      for (let i = 0; i < legs.length; i++) {
        const { road, lane } = legs[i];
        if (!schedules.has(road)) schedules.set(road, { lanes: new Set(), turns: [] });
        const record = schedules.get(road);
        record.lanes.add(lane);
        const next = legs[i + 1];
        if (next && !next.road.unmodeledTunnel && !record.turns.some(move =>
          move.lane === lane && move.to === next.road && move.out === next.lane)) {
          record.turns.push({ lane, to: next.road, out: next.lane });
        }
      }
    }
    query = indexLocalRoads(network.edges.filter(edge => !edge.unmodeledTunnel &&
      (edge.ambientLanes.length || edge.vanLanes.length || edge.refuseLanes.length || schedules.has(edge))), []);
  }

  return createPathOverlay(scene, 'Traffic lane debug', 4, roadGround, (x, z, trace, full) => {
    if (!query) prepare();
    query(x, z, REACH, edges, signals);
    const station = edge => (x - edge.sx) * edge.dx + (z - edge.sz) * edge.dz;
    const distance = edge => {
      const s = Math.max(0, Math.min(edge.len, station(edge)));
      return (edge.sx + s * edge.dx - x) ** 2 + (edge.sz + s * edge.dz - z) ** 2;
    };
    edges.sort((a, b) => distance(a) - distance(b));
    for (const edge of edges) {
      if (full()) break;
      const s = station(edge), start = Math.max(0, s - REACH), end = Math.min(edge.len, s + REACH);
      const roadLanes = new Set([...edge.ambientLanes, ...edge.vanLanes, ...edge.refuseLanes]);
      const scheduled = schedules.get(edge);
      for (const lane of new Set([...roadLanes, ...(scheduled?.lanes ?? [])])) {
        const path = edge.fittedLanes?.[lane];
        const color = roadLanes.has(lane) ? (path && !path.mapped ? fitted : fallback) : bus;
        trace((t, out) => fittedLanePoint(edge, lane, t, out), edge, start, end, 0.095, color, { curvature: path?.curv });
      }
      if (Math.hypot(edge.to.x - x, edge.to.z - z) > REACH) continue;
      const seen = new Set();
      function turn(lane, to, out, busOnly = false) {
        const id = `${lane}/${to.id}/${out}`;
        if (out < 0 || seen.has(id) || full()) return;
        seen.add(id);
        const curve = network.connector(edge, lane, to, out);
        if (curve.len <= 0) return;
        const color = busOnly ? bus : curve.samples && !curve.mapped ? fitted : fallback;
        trace((t, point) => network.curvePoint(curve, t, point), edge, 0, curve.len, 0.06, color,
          { toEdge: to, curvature: curve.curv });
      }
      for (const moves of [edge.ambientMoves, edge.vanMoves, edge.refuseMoves]) {
        for (const move of moves) move.out.forEach((out, lane) => turn(lane, move.to, out));
      }
      for (const { lane, to, out } of scheduled?.turns ?? []) turn(lane, to, out, true);
    }
  });
}

const travelStyles = {
  foot: { name: 'Walking', color: 0x48e2c1, halfWidth: 0.24, order: 5 },
  bikes: { name: 'Cycling', color: 0x499aff, halfWidth: 0.12, order: 6 },
  mountainBikes: { name: 'Mountain biking', color: 0xc3ff47, halfWidth: 0.075, order: 7 },
};

export function createActiveTravelDebug(scene, { network, roadGround, footGround }, mode, onCoverage, paving) {
  const search = network.activeTravel[mode];
  const { name, color, halfWidth, order } = travelStyles[mode];
  const route = new THREE.Color(color), crossing = new THREE.Color(0xffbf5b);
  const link = new THREE.Color(0xdb94ff), deadEnd = new THREE.Color(0xff364b);
  const conflict = new THREE.Color(0xff43bb);
  const ground = mode === 'foot' ? footGround : roadGround;
  const tracks = [];

  return createPathOverlay(scene, name + ' route debug', order, ground, (x, z, trace, full, diamond) => {
    // Include approaches just outside the view. Their paths can contain
    // unindexed corners, shared-road connectors and intermediate crossings.
    search(x, z, REACH + 36, tracks);
    const nearby = new Set(tracks), intermediate = new Set();
    for (const track of nearby) {
      for (const paths of track.links) for (const path of paths) {
        for (let i = 0; i < path.length; i++) {
          const leg = path[i].track;
          if (i < path.length - 1) intermediate.add(leg);
          if (leg.kind === 'connector') nearby.add(leg);
        }
      }
    }

    const visible = [];
    for (const track of nearby) {
      const dx = x - track.ax, dz = z - track.az;
      const along = dx * track.ux + dz * track.uz;
      const lateral = dx * track.uz - dz * track.ux;
      if (Math.abs(lateral) >= REACH) continue;
      const reach = Math.sqrt(REACH ** 2 - lateral ** 2);
      const start = Math.max(0, along - reach), end = Math.min(track.len, along + reach);
      if (end <= start) continue;
      const distance = lateral ** 2 + (along - Math.max(start, Math.min(end, along))) ** 2;
      visible.push({ track, start, end, distance });
    }
    onCoverage?.(visible.length > 0);
    visible.sort((a, b) => a.distance - b.distance);
    for (const { track, start, end } of visible) {
      if (full()) break;
      const pointAt = (s, out) => {
        out.x = track.ax + track.ux * s;
        out.z = track.az + track.uz * s;
        out.dx = track.ux;
        out.dz = track.uz;
      };
      const connector = track.kind === 'connector' && !track.crossing;
      const tint = track.crossing ? crossing : connector ? link : route;
      trace(pointAt, track, start, end, connector ? halfWidth * 0.65 : halfWidth, tint,
        { allowed: track.allowed, connector, tintAt: paving && !connector && !track.crossing
          ? (x, z) => paving.conflicts(mode, track, x, z) ? conflict : null : null });
      // Only mark a reachable end with no onward route. Intermediate legs
      // already have their continuation supplied by the containing path.
      if (intermediate.has(track)) continue;
      if (start === 0 && track.allowed[1] && !track.links[0].length) diamond(pointAt, track, 0, deadEnd);
      if (end === track.len && track.allowed[0] && !track.links[1].length) diamond(pointAt, track, end, deadEnd);
    }
  });
}
