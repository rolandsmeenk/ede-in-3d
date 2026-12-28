const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { performance } = require('node:perf_hooks');
const test = require('node:test');

const { loadModule } = require('./helpers/module.cjs');
const liveSignalsAsset = require('../assets/ede-live-signals.json');

const readSource = relPath => readFileSync(join(__dirname, '..', relPath), 'utf8');

async function loadLiveSignalStack() {
  const THREE = await import('../vendor/three/build/three.webgpu.js');
  const TSL = await import('../vendor/three/build/three.tsl.js');
  const utils = loadModule(readSource('vendor/three/examples/jsm/utils/BufferGeometryUtils.js'), {
    imports: { '../../../build/three.core.js': THREE },
  });
  const atlas = loadModule(readSource('js/live-signal-atlas.js'), {
    globals: { Float32Array },
    imports: { 'three/webgpu': THREE },
  });
  const feedSource = readSource('js/live-signal-feed.js')
    .replaceAll('import.meta.url', '"https://example.test/js/live-signal-feed.js"');
  const feed = loadModule(feedSource, {
    globals: { URL, Date, setInterval, clearInterval, setTimeout },
    imports: { './live-signal-atlas.js': atlas },
    filename: 'live-signal-feed.js',
  });
  const materials = loadModule(readSource('js/live-led-signal-material.js'), {
    imports: { 'three/webgpu': THREE, 'three/tsl': TSL },
  });
  const builders = loadModule(readSource('js/live-signal-builders.js'), {
    globals: { Float32Array, Date },
    imports: {
      'three/webgpu': THREE,
      'three/addons/utils/BufferGeometryUtils.js': utils,
      './live-signal-atlas.js': atlas,
      './live-led-signal-material.js': materials,
      './live-signal-feed.js': feed,
    },
  });
  return { THREE, TSL, atlas, feed, materials, builders };
}

test('NDW MSI legend parser maps A01-*, F01, F02, F08, and J33 codes to valid atlas UV rects and flasher masks', async () => {
  const { atlas, feed } = await loadLiveSignalStack();
  const { parseMsiLegendCode, MSI_LEGEND_CODES, MSI_UV_RECTS } = atlas;

  const seenRects = new Set();
  for (const code of MSI_LEGEND_CODES) {
    const parsed = parseMsiLegendCode(code);
    assert.equal(parsed.code, code);
    assert.deepEqual(parsed.uvRect, MSI_UV_RECTS[code]);
    const [u, v, du, dv] = parsed.uvRect;
    assert.ok(u >= 0 && u + du <= 1 + 1e-9, `${code} u bounds`);
    assert.ok(v >= 0 && v + dv <= 1 + 1e-9, `${code} v bounds`);
    assert.ok(du > 0 && dv > 0, `${code} positive UV cell size`);
    const rectKey = parsed.uvRect.join(',');
    assert.ok(!seenRects.has(rectKey), `duplicate UV rect for ${code}`);
    seenRects.add(rectKey);
  }

  // Speed limits A01-50..100
  for (const speed of [50, 70, 80, 90, 100]) {
    const parsed = parseMsiLegendCode(`A01-${speed}`);
    assert.equal(parsed.speedLimitKmh, speed);
    assert.equal(parsed.flasherMask, 0);
    assert.equal(parsed.laneClosed, false);
    assert.equal(parseMsiLegendCode(String(speed)).code, `A01-${speed}`);
  }

  // Lane closures, merges, end-of-restrictions, and queue warning
  assert.equal(parseMsiLegendCode('F01').laneClosed, true);
  assert.equal(parseMsiLegendCode('F01').flasherMask, 1);
  assert.equal(parseMsiLegendCode('F02', 'left').code, 'F02-L');
  assert.equal(parseMsiLegendCode('F02', 'left').mergeDirection, 'left');
  assert.equal(parseMsiLegendCode('F02', 'left').flasherMask, 1);
  assert.equal(parseMsiLegendCode('F02', 'right').code, 'F02-R');
  assert.equal(parseMsiLegendCode('F02', 'right').mergeDirection, 'right');
  assert.equal(parseMsiLegendCode('F02', 'right').flasherMask, 1);
  assert.equal(parseMsiLegendCode('F08').flasherMask, 0);
  assert.equal(parseMsiLegendCode('J33').flasherMask, 1);

  // XML DATEX II VmsPublication parsing
  const gantryId = liveSignalsAsset.msiGantries[0].id;
  const xml = `
    <VmsPublication>
      <vmsUnit id="${gantryId}">
        <vms><laneNumber>1</laneNumber><pictogramDescription>F01</pictogramDescription></vms>
        <vms><laneNumber>2</laneNumber><pictogramDescription>A01-70</pictogramDescription><flashingBeacon>true</flashingBeacon></vms>
      </vmsUnit>
    </VmsPublication>`;
  const parsedXml = feed.parseNdwMsiXml(xml, 1_000_000);
  assert.equal(parsedXml.length, 2);
  assert.equal(parsedXml[0].legend, 'F01');
  assert.equal(parsedXml[0].flasherMask, 1);
  assert.equal(parsedXml[1].legend, 'A01-70');
  assert.equal(parsedXml[1].flasherMask, 1);
});

test('VRI state controller prevents conflicting green phases and falls back smoothly when live SPaT is unavailable', async () => {
  const { feed } = await loadLiveSignalStack();
  let now = 1_700_000_000_000;
  const controller = feed.createLiveSignalController(liveSignalsAsset, { now: () => now });

  // 1. Verify deterministic fallback never sets conflicting axes to green/amber simultaneously across a full cycle.
  for (let t = 0; t < 60; t += 0.5) {
    controller.update(t, now, { nightFactor: 0.1 });
    for (const inter of liveSignalsAsset.vriIntersections) {
      let axis0Go = false;
      let axis1Go = false;
      for (const sg of inter.signalGroups) {
        if (sg.kind !== 'motor') continue;
        const st = controller.getVriGroupState(inter.id, sg.signalGroupId).state;
        const active = feed.isGreenSpatState(st) || feed.isAmberSpatState(st);
        if (active) {
          if (sg.axis === 0) axis0Go = true;
          else axis1Go = true;
        }
      }
      assert.ok(!(axis0Go && axis1Go), `Conflict detected at ${inter.id} t=${t}s`);
    }
  }

  // 2. Inject a malformed live SPaT update requesting BOTH axis 0 and axis 1 green on the same intersection.
  const multiAxis = liveSignalsAsset.vriIntersections.find(inter => {
    const axes = new Set(inter.signalGroups.filter(sg => sg.kind === 'motor').map(sg => sg.axis));
    return axes.has(0) && axes.has(1);
  });
  assert.ok(multiAxis, 'Expected at least one multi-axis VRI intersection in Ede');

  const sg0 = multiAxis.signalGroups.find(sg => sg.kind === 'motor' && sg.axis === 0);
  const sg1 = multiAxis.signalGroups.find(sg => sg.kind === 'motor' && sg.axis === 1);

  controller.applySpatSnapshot({
    vri: [{
      intersectionId: multiAxis.id,
      expiresAt: now + 10_000,
      signalGroups: [
        { signalGroupId: sg0.signalGroupId, state: 'PROTECTED_MOVEMENT_ALLOWED', likelyTime: 8.5 },
        { signalGroupId: sg1.signalGroupId, state: 'PROTECTED_MOVEMENT_ALLOWED', likelyTime: 8.5 },
      ],
    }],
  }, now);

  controller.update(10, now);
  assert.equal(controller.getVriGroupState(multiAxis.id, sg0.signalGroupId).state, feed.SPAT_STATES.PROTECTED_MOVEMENT_ALLOWED);
  assert.equal(controller.getVriGroupState(multiAxis.id, sg1.signalGroupId).state, feed.SPAT_STATES.STOP_AND_REMAIN);
  assert.ok(controller.stats.conflictInterventions >= 1);

  // 3. Advance wall clock past SPaT expiry and verify smooth fallback to deterministic controller.
  now += 20_000;
  controller.update(12, now);
  assert.equal(controller.getVriGroupState(multiAxis.id, sg0.signalGroupId).source, 'fallback');

  // 4. Verify late-night flashing amber on minor junctions.
  const minor = liveSignalsAsset.vriIntersections.find(inter => inter.minor);
  if (minor) {
    controller.update(15, now, { localHour: 2.0 });
    const motorSg = minor.signalGroups.find(sg => sg.kind === 'motor');
    assert.equal(controller.getVriGroupState(minor.id, motorSg.signalGroupId).state, feed.SPAT_STATES.FLASHING_AMBER);
  }
});

test('the visible head, approach, walk panel and overlay share the resolved controller state', async () => {
  const { THREE, feed } = await loadLiveSignalStack();
  const { createTrafficSignals } = await import('../js/ede-traffic-signals.js');
  const { createTrafficControlDebug } = loadModule(readSource('js/ede-traffic-control-debug.js'), {
    imports: { 'three/webgpu': THREE, './ede-lane-geometry.js': await import('../js/ede-lane-geometry.js'),
      './traffic-area.js': await import('../js/traffic-area.js') }
  });
  const junction = liveSignalsAsset.vriIntersections.find(i => i.id === 'EDE-VRI-020');
  const controller = feed.createLiveSignalController({ vriIntersections: [junction] });
  const group = junction.signalGroups.find(g => g.wayId === 'w768088868');
  const [x, z] = group.anchor;
  const edge = { wayId: group.wayId, axisIndex: 1, sx: x, sz: z + 25, len: 25, dx: 0, dz: -1,
    rx: 1, rz: 0, lanes: [0], moves: [], to: { x, z: z - 10, signal: true } };
  const network = { edges: [edge] };
  const attribute = new THREE.InstancedBufferAttribute(new Float32Array(9), 3);
  const head = { anchor: group.anchor, x, z, heading: group.heading, layer: 0, wayId: group.wayId, lenses: [{ attribute, index: 0 }] };
  // A generated repeater at the same stop should not select a different compass axis.
  const repeated = { ...head, anchor: junction.signalGroups.find(g => g.axis === 1).anchor, lenses: [{ attribute, index: 1 }] };
  const panel = { x, z, layer: 0, pedestrian: true, wayIds: [edge.wayId], lenses: [{ attribute, index: 2 }] };
  const signals = createTrafficSignals(network, controller, [repeated, head, panel]);
  assert.equal(group.axis, 0);
  assert.equal(signals.binding(edge).state, controller.getVriGroupState(junction.id, group.signalGroupId));
  const scene = new THREE.Scene();
  const debug = createTrafficControlDebug(scene, { network, signals, roadGround: () => 1, vehicles: [] });
  assert.equal(scene.getObjectByName('Traffic controls'), undefined);
  debug.setEnabled(true);
  const mesh = scene.getObjectByName('Traffic controls');
  const colors = mesh.geometry.getAttribute('color');
  const seen = new Set();
  for (let time = 0; time < 60; time++) {
    controller.update(time, 100, { localHour: 12 });
    signals.update(time);
    debug.update({ x, z });
    assert.ok(mesh.visible);
    const phase = feed.spatToTrafficPhase(controller.getVriGroupState(junction.id, group.signalGroupId).state);
    seen.add(phase);
    assert.equal(signals.phaseOf(edge), phase);
    assert.equal(head.phase, phase);
    assert.equal(repeated.phase, phase);
    assert.deepEqual([...attribute.array.slice(0, 6)], [0, 1].flatMap(() => ['red', 'amber', 'green'].map(p => +(p === phase))));
    assert.equal(attribute.getZ(2) === 1, signals.crossingPhase(panel) === 'green');
    if (phase !== 'red') assert.equal(panel.phase, 'red');
    assert.equal(colors.getY(0) > colors.getX(0), phase === 'green');
    assert.equal(mesh.geometry.getAttribute('color'), colors);
  }
  assert.deepEqual([...seen].sort(), ['amber', 'green', 'red']);
  debug.setEnabled(false);
  assert.equal(mesh.visible, false);
  debug.setEnabled(true);
  debug.update({ x: x + 500, z });
  assert.equal(mesh.visible, false);
});

test('directional arrows, cross traffic and the driver agree through live overrides and expiry', async () => {
  const { feed } = await loadLiveSignalStack();
  const { createTrafficSignals } = await import('../js/ede-traffic-signals.js');
  const group = (signalGroupId, movement, x) => ({ signalGroupId, movement, anchor: [x, 0], heading: 0, wayId: 'w1', axis: 0, kind: 'motor' });
  const junction = { id: 'test', minor: true, center: [0, -5], signalGroups: [
    group('A', 'all', 0), group('B', 'left', 2), group('C', 'all', 4), { kind: 'pedestrian', axis: 1, signalGroupId: 'P' }
  ] };
  const controller = feed.createLiveSignalController({ vriIntersections: [junction] });
  const edge = { wayId: 'w1', axisIndex: 1, sx: 0, sz: 20, len: 20, dx: 0, dz: -1,
    rx: 1, rz: 0, lanes: [0, 2, 4], to: { x: 0, z: -6, signal: true } };
  const bridge = { ...edge, layer: 1 };
  const back = { ...edge, dz: 1, sz: -20 };
  const head = { x: 0, z: 0, anchor: [0, 0], heading: 0, layer: 0, wayId: 'w1', lenses: [] };
  const left = { ...head, x: 2, anchor: [2, 0], arrow: 'left' };
  const otherLane = { ...head, x: 4, anchor: [4, 0] };
  const signals = createTrafficSignals({ edges: [bridge, back, edge] }, controller, [head, left, otherLane]);
  assert.equal(head.edge, edge);
  assert.equal(left.edge, edge);
  assert.equal(signals.binding(bridge).state.source, 'local');
  assert.equal(signals.binding(back).state.source, 'local');
  controller.applySpatSnapshot([{ id: 'test', expiresAt: 2000, signalGroups: [
    { id: 'A', state: 'red' }, { id: 'B', state: 'green' }, { id: 'C', state: 'green' }
  ] }], 1000);
  controller.update(1, 1500);
  signals.update(1);
  assert.equal(signals.phaseOf(edge, 'L', 1), 'green');
  assert.equal(signals.phaseOf(edge, 'S', 0), 'red');
  assert.equal(signals.phaseOf(edge, 'S', 2), 'green');
  assert.equal(left.phase, 'green');
  assert.equal(head.phase, 'red');
  controller.update(1, 2100);
  signals.update(1);
  assert.equal(head.phase, 'green');
  assert.equal(head.state.source, 'fallback');
  controller.update(2, 2500, { localHour: 1 });
  signals.update(2);
  assert.equal(signals.phaseOf(edge), 'flashing-amber');
  assert.equal(left.lit, 'amber');
  signals.update(2.6);
  assert.equal(left.lit, 'dark');
  const local = createTrafficSignals({ edges: [edge] }, null, [head]);
  local.update(40);
  assert.equal(local.phaseOf(edge), 'red');
  assert.equal(head.phase, local.phaseOf(edge));
});

test('instance buffers update in-place without GPU buffer reallocation and stay well within 16.7 ms frame budget', async () => {
  const { THREE, feed, builders } = await loadLiveSignalStack();
  const scene = new THREE.Scene();
  let now = 1_700_000_000_000;
  const controller = feed.createLiveSignalController(liveSignalsAsset, { now: () => now });
  const system = builders.buildLiveSignalSystem(scene, controller, {
    includeVriHardware: true,
    uploadHz: 15,
  });

  assert.equal(system.stats.msiInstances, liveSignalsAsset.counts.msiHeads);
  assert.ok(system.stats.vriLenses > 0);
  assert.ok(system.msiFaceMesh.isInstancedMesh);
  assert.ok(system.vriLensMesh.isInstancedMesh);

  // Snapshot underlying TypedArray references before updates.
  const msiUvRef = system.msiBuffers.uvAttr.array;
  const msiFlashRef = system.msiBuffers.flashAttr.array;
  const msiBrightRef = system.msiBuffers.brightAttr.array;
  const vriUvRef = system.vriBuffers.uvAttr.array;
  const vriFlashRef = system.vriBuffers.flashAttr.array;
  const vriBrightRef = system.vriBuffers.brightAttr.array;

  // Apply a live MSI update to verify it propagates into the in-place buffer.
  const firstGantry = liveSignalsAsset.msiGantries[0];
  controller.applyMsiSnapshot({
    msi: [{ gantryId: firstGantry.id, laneIndex: 1, legend: 'F01', expiresAt: now + 60_000 }],
  }, now);

  // Run 60 frames (~4 full seconds at 15 Hz syncs) and measure worst/average frame update time.
  const iterations = 60;
  let maxFrameMs = 0;
  const startTotal = performance.now();
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    system.update(1 / 15, i * (1 / 15), now + i * 67, {
      sunElevationY: 0.35,
      nightFactor: 0.1,
      trafficDemand: 0.85,
    });
    const elapsedMs = performance.now() - t0;
    if (elapsedMs > maxFrameMs) maxFrameMs = elapsedMs;
  }
  const avgFrameMs = (performance.now() - startTotal) / iterations;

  // Exact same Float32Array instances -> zero GPU buffer reallocations.
  assert.strictEqual(system.msiBuffers.uvAttr.array, msiUvRef);
  assert.strictEqual(system.msiBuffers.flashAttr.array, msiFlashRef);
  assert.strictEqual(system.msiBuffers.brightAttr.array, msiBrightRef);
  assert.strictEqual(system.vriBuffers.uvAttr.array, vriUvRef);
  assert.strictEqual(system.vriBuffers.flashAttr.array, vriFlashRef);
  assert.strictEqual(system.vriBuffers.brightAttr.array, vriBrightRef);

  // Confirm F01 flasher mask & brightness propagated into slot 0.
  assert.equal(system.msiBuffers.flashArray[0], 1);
  assert.equal(system.msiBuffers.brightArray[0], 1);
  assert.equal(system.stats.syncCount, iterations);

  // Confirm well within the 16.7 ms frame budget (average & worst-case).
  assert.ok(avgFrameMs < 16.7, `Average update ${avgFrameMs.toFixed(2)} ms exceeded 16.7 ms budget`);
  assert.ok(maxFrameMs < 16.7, `Max update ${maxFrameMs.toFixed(2)} ms exceeded 16.7 ms budget`);

  system.dispose();
});
