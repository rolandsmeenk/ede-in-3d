import * as THREE from 'three/webgpu';
import { fittedLanePoint } from './ede-lane-geometry.js';
import { indexLocalRoads } from './traffic-area.js';

const radius = 220;
const red = new THREE.Color(0xff3048), green = new THREE.Color(0x24ff89);
const amber = new THREE.Color(0xffa51e), white = new THREE.Color(0xffffff), uncertain = new THREE.Color(0xff4ee3);
const turnLabel = { L: 'Left', R: 'Right', S: 'Straight' };

function batch(scene, name, size, shaded = false) {
  const geo = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(size * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const colors = new THREE.BufferAttribute(new Float32Array(size * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', positions);
  geo.setAttribute('color', colors);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicNodeMaterial({ vertexColors: true, side: THREE.DoubleSide,
    fog: false, toneMapped: false, depthWrite: false, transparent: shaded, opacity: shaded ? 0.3 : 1 }));
  mesh.name = name;
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = 5;
  scene.add(mesh);
  let length = 0;
  function paint(start, end, color) {
    for (let i = start; i < end; i++) colors.setXYZ(i, color.r, color.g, color.b);
    colors.needsUpdate = true;
  }
  function vertex(p, side, along) {
    positions.setXYZ(length++, p.x - p.dz * side + p.dx * along, p.y, p.z + p.dx * side + p.dz * along);
  }
  function strip(a, b, half, color, extend = 0) {
    if (length + 6 > size) return;
    vertex(a, -half, -extend); vertex(a, half, -extend); vertex(b, -half, extend);
    vertex(a, half, -extend); vertex(b, half, extend); vertex(b, -half, extend);
    if (color) paint(length - 6, length, color);
  }
  function arrow(p) {
    if (length + 3 > size) return;
    vertex(p, 0, 1.1); vertex(p, -0.75, -0.6); vertex(p, 0.75, -0.6);
  }
  function finish() {
    mesh.visible = length > 0;
    geo.setDrawRange(0, length);
    positions.clearUpdateRanges();
    positions.addUpdateRange(0, length * 3);
    positions.needsUpdate = true;
  }
  return { mesh, strip, arrow, paint, finish, reset() { length = 0; }, get length() { return length; } };
}

export function createTrafficControlDebug(scene, traffic, ui) {
  const { network, roadGround, signals, controls, vehicles, roadTraffic, lineClearance } = traffic;
  let paths, occupied, query, unlinked, enabled = false;
  let lastX = Infinity, lastZ = Infinity, selected = null, spawnId, down;
  const near = [], nodes = [], ranges = [];
  const projection = new THREE.Vector3();

  function prepare() {
    paths = batch(scene, 'Traffic controls', 36000);
    occupied = batch(scene, 'Occupied junctions', 12000, true);
    query = indexLocalRoads(network.edges.filter(e => !e.unmodeledTunnel && (e.to.signal || controls?.approach(e))), []);
    unlinked = [...signals.heads.filter(h => !h.pedestrian && !h.edge), ...(controls?.unlinkedSigns() ?? [])];
  }

  function build(x, z) {
    lastX = x;
    lastZ = z;
    ranges.length = 0;
    paths.reset();
    query(x, z, radius, near, nodes);
    for (const edge of near) {
      const rule = controls?.approach(edge);
      const at = edge.to.signal ? edge.len : Math.min(edge.len, Math.max(0, rule.at));
      for (let lane = 0; lane < edge.lanes.length; lane++) {
        const point = s => {
          const p = fittedLanePoint(edge, lane, s, {});
          p.y = roadGround(edge, p.x, p.z) + 0.34;
          return p;
        };
        const end = point(at);
        if (Math.hypot(end.x - x, end.z - z) > radius) continue;
        const moves = edge.moves.filter(m => m.out[lane] >= 0);
        const turn = moves.find(m => m.turn === 'S')?.turn ?? moves[0]?.turn;
        const start = paths.length;
        const from = Math.max(0, at - 24);
        for (let s = from; s < at; s += 2) paths.strip(point(s), point(Math.min(at, s + 2)), 0.19);
        if (at - from > 5) paths.arrow(point(at - 3.2));
        ranges.push({ edge, lane, turn, rule, start, end: paths.length });
        paths.strip(end, end, Math.min(1.9, end.width * 0.45), white, 0.18);
        if (edge.to.signal && !signals.binding(edge, turn, lane)?.edge) {
          for (let s = at - 1; s > from; s -= 2) paths.strip(point(s), point(s), 0.37, uncertain, 0.25);
        }
        // Separate outgoing movements can have different arrow phases on the same lane.
        if (moves.length > 1) for (const m of moves) {
          const c = network.connector(edge, lane, m.to, m.out[lane]);
          const start = paths.length;
          drawCurve(paths, edge, m.to, c, 0.09);
          ranges.push({ edge, lane, turn: m.turn, rule, start, end: paths.length });
        }
      }
    }
    for (const item of unlinked) {
      if (Math.hypot(item.x - x, item.z - z) > radius) continue;
      const base = roadGround(item, item.x, item.z) + 0.3;
      const p = { x: item.x, z: item.z, dx: 1, dz: 0 };
      for (let y = base; y < (item.y ?? base + 2.8); y += 0.8) {
        paths.strip({ ...p, y }, { ...p, y: y + 0.5 }, 0.18, uncertain);
        const q = { ...p, dx: 0, dz: 1 };
        paths.strip({ ...q, y }, { ...q, y: y + 0.5 }, 0.18, uncertain);
      }
    }
    paths.finish();
  }

  const a = {}, b = {};
  function drawCurve(batch, edge, next, curve, half, color) {
    if (curve.len <= 0) return;
    const steps = Math.ceil(curve.len / 2);
    for (let i = 0; i <= steps; i++) {
      network.curvePoint(curve, curve.len * i / steps, b);
      b.y = roadGround(edge, b.x, b.z, next) + 0.31;
      if (i) batch.strip(a, b, half, color);
      Object.assign(a, b);
    }
  }

  function update({ x, z }) {
    if (!enabled) return;
    if (Math.hypot(x - lastX, z - lastZ) > 24) build(x, z);
    for (const r of ranges) {
      const phase = signals.phaseOf(r.edge, r.turn, r.lane);
      const color = phase === 'green' ? green : phase === 'red' || (!phase && r.rule?.kind === 'stop') ? red : amber;
      if (r.color === color) continue;
      paths.paint(r.start, r.end, color);
      r.color = color;
    }
    occupied.reset();
    for (const v of vehicles) {
      if (!v.edge || !v.conn || !v.move || v.bike || Math.hypot(v.x - x, v.z - z) > radius) continue;
      if (v.edge.to.signal || v.edge.to.in.some(e => e.axisIndex !== v.edge.axisIndex)) {
        drawCurve(occupied, v.edge, v.move.to, v.conn, v.halfWidth + 0.55, red);
      }
    }
    occupied.finish();
    if (ui) showSelection();
  }

  function project(v, rect) {
    projection.set(v.x, v.y + (v.bus ? 1.6 : 0.9), v.z).project(ui.camera);
    if (projection.z < 0 || projection.z > 1 || Math.abs(projection.x) > 1 || Math.abs(projection.y) > 1) return false;
    projection.x = rect.left + (projection.x + 1) * rect.width / 2;
    projection.y = rect.top + (1 - projection.y) * rect.height / 2;
    return true;
  }
  function press(event) {
    down = event.isPrimary && event.button === 0 ? event : null;
  }
  function pick(event) {
    if (!down || down.pointerId !== event.pointerId || Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 5) return;
    down = null;
    const rect = ui.canvas.getBoundingClientRect();
    let best = 22;
    selected = null;
    for (const v of vehicles) {
      if (!v.edge || v.bike || !project(v, rect)) continue;
      const d = Math.hypot(event.clientX - projection.x, event.clientY - projection.y);
      if (d < best) { best = d; selected = v; spawnId = v.spawnId; }
    }
    showSelection();
  }
  function showSelection() {
    const v = selected;
    if (!v?.edge || v.spawnId !== spawnId) selected = null;
    ui.marker.hidden = !selected || !project(v, ui.canvas.getBoundingClientRect());
    if (!ui.marker.hidden) ui.marker.style.transform = 'translate(' + projection.x + 'px,' + projection.y + 'px)';
    ui.inspector.hidden = !selected;
    ui.hint.hidden = !!selected;
    if (!selected) return;
    const e = v.edge, turn = v.move?.turn;
    const source = signals.binding(e, turn, v.lane);
    const rule = controls?.approach(e);
    const limit = roadTraffic.limit(e);
    const distance = (source ? e.len : rule?.at ?? e.len) - v.s - lineClearance(v);
    const text = [
      '#' + (vehicles.indexOf(v) + 1) + ' · ' + (e.roadName || e.wayId || 'Road') + ' · ' + (turnLabel[turn] ?? 'End'),
      Math.round(v.speed * 3.6) + ' km/h' + (Number.isFinite(limit) ? ' · Limit ' + Math.round(limit * 3.6) : ''),
      source ? [source.state.phase.toUpperCase(), source.state.intersectionId, source.state.signalGroupId,
        source.state.source].filter(Boolean).join(' · ') :
        (rule?.kind ?? 'No signal').toUpperCase(),
      !v.conn && (rule || source) ? Math.max(0, distance).toFixed(1) + ' m to line' : '',
      v.busAtStop ? 'At bus stop' : v.yielding && v.conn ? 'Yielding in junction' : v.decision
    ].filter(Boolean).join('\n');
    if (ui.inspector.textContent !== text) ui.inspector.textContent = text;
  }

  function setEnabled(value) {
    enabled = value;
    if (enabled && !paths) prepare();
    if (!enabled && paths) paths.mesh.visible = occupied.mesh.visible = false;
    lastX = Infinity;
    selected = down = null;
    if (!ui) return;
    ui.panel.hidden = !enabled;
    ui.marker.hidden = true;
    const listen = enabled ? 'addEventListener' : 'removeEventListener';
    ui.canvas[listen]('pointerdown', press);
    ui.canvas[listen]('pointerup', pick);
  }
  return { update, setEnabled };
}
