import { signalPhase, walkSignal } from './city-config.js';
import { fittedLanePoint } from './ede-lane-geometry.js';

const axisOf = (dx, dz) => Math.abs(dz) >= Math.abs(dx) ? 0 : 1;
const directions = { left: 'L', 'ahead-left': 'SL', straight: 'S', 'ahead-right': 'SR', right: 'R' };
const matches = (arrow, turn) => !directions[arrow] || directions[arrow].includes(turn);
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// A graph axis ranks roads by width. A controller axis describes a compass direction.
// Join the actual placed heads to their group once, then match the facing approach at its stop bar.
export function createTrafficSignals(network, controller, heads = []) {
  const edges = network.edges.filter(e => e.to.signal);
  const plans = new Map(), crossings = new WeakMap(), byAnchor = new Map();
  const fallback = [0, 1].map(axis => ({ axis, source: 'local', phase: 'red' }));
  const groups = [];
  for (const junction of controller?.vriIntersections ?? []) {
    const states = junction.signalGroups.map(g => controller.getVriGroupState(junction.id, g.signalGroupId));
    for (const g of junction.signalGroups) {
      if (g.kind !== 'motor' || !g.anchor) continue;
      const [x, z] = g.anchor;
      const group = { x, z, ...g, states, state: controller.getVriGroupState(junction.id, g.signalGroupId) };
      groups.push(group);
      const key = g.anchor.join('/');
      if (!byAnchor.has(key)) byAnchor.set(key, []);
      byAnchor.get(key).push(group);
    }
  }

  const motors = heads.filter(h => !h.pedestrian);
  for (const head of motors) {
    const candidates = byAnchor.get(head.anchor.join('/')) ?? [];
    const sameWay = candidates.filter(g => g.wayId === head.wayId);
    head.edge = null;
    head.lit = null;
    const group = sameWay.find(g => g.movement === (head.arrow ?? 'all')) ?? sameWay[0] ?? candidates.find(g => !g.wayId);
    head.group = group;
    if (group) group.layer = head.layer;
    head.state = group?.state ?? fallback[axisOf(Math.sin(head.heading), Math.cos(head.heading))];
    let best = Infinity;
    for (const edge of edges) {
      if ((edge.layer ?? 0) !== head.layer || distance(head, edge.to) > 60) continue;
      const sameRoad = edge.wayId === head.wayId;
      for (let lane = 0; lane < edge.lanes.length; lane++) {
        const p = fittedLanePoint(edge, lane, edge.len, {});
        const facing = -p.dx * Math.sin(head.heading) - p.dz * Math.cos(head.heading);
        const d = distance(p, head);
        if (facing < 0.6 || d > (sameRoad ? 44 : 24)) continue;
        const score = d + 15 * (1 - facing) + (sameRoad ? 0 : 9);
        if (score >= best) continue;
        best = score;
        head.edge = edge;
        head.lane = lane;
      }
    }
  }

  // Unsurveyed approaches use the local intersection's matching direction. Keep these
  // distinguishable from direct head matches, including when the controller asset is absent.
  for (const edge of edges) {
    const direct = motors.filter(h => h.edge === edge);
    const axis = axisOf(edge.dx, edge.dz);
    // Roadside repeaters can be assigned a different axis by the survey clustering.
    // Prefer a directionally matched, surveyed group for every copy of the same movement.
    const rank = h => (h.group?.wayId && h.group.wayId === edge.wayId ? 8 : 0) + (h.group?.axis === axis ? 4 : 0) +
      (h.group ? 2 : 0) + (h.wayId === edge.wayId ? 1 : 0);
    direct.sort((a, b) => rank(b) - rank(a));
    for (const head of direct) {
      const primary = direct.find(h => h.arrow === head.arrow);
      // Keep separate surveyed groups over different lanes. Roadside copies
      // and duplicate heads over one lane follow that lane's primary group.
      const perLane = direct.find(h => h.lane === head.lane && h.arrow === head.arrow &&
        h.group?.wayId && h.group.wayId === edge.wayId && h.group.axis === primary.group?.axis);
      head.group = (perLane ?? primary).group;
      head.state = (perLane ?? primary).state;
    }
    const point = fittedLanePoint(edge, 0, edge.len, {});
    let group, best = 55;
    if (!direct.some(h => !h.arrow)) for (const g of groups) {
      if (directions[g.movement] || g.axis !== axis || distance(edge.to, g) > 55) continue;
      if ((g.layer ?? 0) !== (edge.layer ?? 0)) continue;
      if (g.heading != null && -point.dx * Math.sin(g.heading) - point.dz * Math.cos(g.heading) < 0.6) continue;
      const d = distance(point, g) + (g.wayId === edge.wayId ? 0 : 8);
      if (d < best) { best = d; group = g; }
    }
    const plan = { group, state: group?.state ?? fallback[axis], lanes: [] };
    for (let lane = 0; lane < edge.lanes.length; lane++) {
      const row = {};
      for (const turn of ['S', 'L', 'R']) {
        let rank = Infinity;
        for (const head of direct) {
          if (!matches(head.arrow, turn)) continue;
          const score = (head.arrow ? 0 : 10) + Math.abs(lane - head.lane);
          if (score < rank) { rank = score; row[turn] = head; }
        }
      }
      // Until an approaching vehicle picks a turn, look ahead to a legal
      // movement from its lane (straight ahead where possible).
      const turns = edge.moves?.filter(m => m.out[lane] >= 0);
      row.next = turns?.find(m => m.turn === 'S')?.turn ?? turns?.[0]?.turn ?? 'S';
      plan.lanes.push(row);
    }
    plans.set(edge, plan);
  }

  function binding(edge, turn, lane = 0) {
    const plan = plans.get(edge);
    const row = plan?.lanes[lane];
    return row?.[turn ?? row.next] ?? plan;
  }
  function phaseOf(edge, turn, lane) {
    return binding(edge, turn, lane)?.state.phase ?? null;
  }

  // A walk across a road follows the perpendicular group, with the crossed road
  // held red. A single-axis installation may have no separate walk group.
  function crossingPhase(crossing, bike = false) {
    let source = crossings.get(crossing);
    if (!source) {
      const node = crossing.signal;
      const approach = node?.in?.find(e => crossing.wayIds?.includes(e.wayId)) ??
        node?.in?.find(e => e.axisIndex === crossing.axisIndex);
      source = approach && binding(approach);
      let nearest = 28;
      for (const head of motors) {
        if (crossing.layer != null && head.layer !== crossing.layer) continue;
        if (crossing.wayIds?.length && !crossing.wayIds.includes(head.wayId)) continue;
        const d = distance(head, crossing);
        if (d < nearest) { nearest = d; source = head; }
      }
      source ??= { state: fallback[crossing.axisIndex === 0 ? 0 : 1] };
      crossings.set(crossing, source);
    }
    const { state, group } = source;
    if (state.phase === 'dark' || state.phase === 'flashing-amber') return 'dark';
    if (state.phase !== 'red') return 'red';
    const kind = bike ? 'cyclist' : 'pedestrian';
    const parallel = group?.states.find(s => s.kind === kind && s.axis !== state.axis);
    if (parallel) return parallel.phase === 'green' ? 'green' : 'red';
    if (state.source === 'local') return fallback[1 - state.axis].walk ? 'green' : 'red';
    return state.likelyTime == null || state.likelyTime > 5 ? 'green' : 'red';
  }

  function update(time) {
    for (const state of fallback) {
      state.phase = signalPhase(time, state.axis === 0);
      state.walk = walkSignal(time, state.axis === 0);
    }
    for (const head of heads) {
      head.phase = head.pedestrian ? crossingPhase(head) : head.state.phase;
      const lit = head.phase === 'flashing-amber' ? (time % 1 < 0.5 ? 'amber' : 'dark') : head.phase;
      if (lit === head.lit) continue;
      head.lit = lit;
      for (const { attribute, index } of head.lenses) {
        attribute.setXYZ(index, +(lit === 'red'), +(lit === 'amber'), +(lit === 'green'));
        attribute.needsUpdate = true;
      }
    }
  }
  update(0);
  return { update, phaseOf, binding, crossingPhase, heads };
}
