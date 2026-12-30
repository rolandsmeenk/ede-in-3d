const assert = require('node:assert/strict');
const test = require('node:test');

test('lane counts, turns and bus access use the surveyed width in travel order', async () => {
  const { resolveEdeRoadLanes, permittedTurn } = await import('../js/ede-road-lanes.js');
  const { BUS, MOTOR } = await import('../js/road-access.js');
  const [forward, backward] = resolveEdeRoadLanes({
    width: 15, bgtWidth: 12, kind: 'secondary',
    laneTags: { lanes: '4', 'lanes:forward': '3', 'lanes:backward': '1',
      'turn:lanes:forward': 'left|through|right', 'motor_vehicle:lanes:forward': 'yes|yes|no',
      'bus:lanes:forward': 'yes|yes|designated' }
  }, [MOTOR, MOTOR]);
  assert.equal(forward.source, 'osm-direction');
  assert.equal(forward.confidence, 'high');
  assert.equal(forward.widthSource, 'bgt');
  assert.equal(forward.count, 3);
  assert.deepEqual(forward.lanes.map(lane => lane.offset), [-1.5, 1.5, 4.5]);
  assert.deepEqual(backward.lanes.map(lane => lane.offset), [4.5]);
  assert.deepEqual(forward.lanes.map(lane => lane.permissions), [MOTOR, MOTOR, BUS]);
  assert.ok(permittedTurn(forward.lanes[0], 'L', -1));
  assert.equal(permittedTurn(forward.lanes[0], 'S', 0), false);
});

test('shared center lanes, WEGGEG and bicycle strips preserve distinct evidence and space', async () => {
  const { resolveEdeRoadLanes } = await import('../js/ede-road-lanes.js');
  const { BICYCLE, MOTOR } = await import('../js/road-access.js');
  const dedicated = { offset: 4, width: 1.5, allowed: [true, false], kind: 'lane' };
  const advisory = { offset: -4, width: 1.5, allowed: [false, true], kind: 'advisory' };
  const road = { width: 9, kind: 'primary', laneTags: { lanes: '3', 'lanes:both_ways': '1' },
    cycle: [dedicated], cycleAdvisory: [advisory] };
  const [a, b] = resolveEdeRoadLanes(road, [MOTOR, MOTOR]);
  assert.equal(a.source, 'osm-split');
  assert.equal(a.totalCount, 3);
  assert.equal(a.centers.length, 1);
  assert.equal(a.bikes[0].permissions, BICYCLE);
  assert.equal(a.bikes[0].kind, 'lane');
  assert.equal(b.bikes[0].kind, 'advisory');
  assert.equal(a.lanes[0].offset + a.lanes[0].width / 2, a.bikes[0].offset - dedicated.width / 2);
  const [, opposite] = resolveEdeRoadLanes({ width: 11, kind: 'motorway', oneway: true, reverse: true,
    laneTags: { lanes: '2' } }, [0, MOTOR], [null, { lanes: 3 }]);
  assert.equal(opposite.source, 'weggeg');
  assert.equal(opposite.count, 3);
});

test('separate cycle polygons and individual turn polygons do not squeeze the motor lanes', async () => {
  const { resolveEdeRoadLanes } = await import('../js/ede-road-lanes.js');
  const { MOTOR } = await import('../js/road-access.js');
  const road = { width: 7, bgt: { kind: 'motor', width: 4 }, kind: 'residential',
    cycle: [1, -1].map(side => ({ kind: 'lane', offset: side * 2.9, width: 1.8, allowed: [side > 0, side < 0] })) };
  for (const direction of resolveEdeRoadLanes(road, [MOTOR, MOTOR])) {
    assert.equal(direction.lanes[0].offset, 1);
    assert.equal(direction.bikes[0].offset, 2.9);
  }
  const [approach] = resolveEdeRoadLanes({ width: 9, bgtWidth: 3.2, kind: 'secondary',
    oneway: true, laneTags: { lanes: '3' } }, [MOTOR, 0]);
  assert.deepEqual(approach.lanes.map(lane => lane.offset), [-3, 0, 3]);
});

test('an auxiliary lane on either A30 carriageway leaves the through lanes centred on the axis', async () => {
  const { resolveEdeRoadLanes } = await import('../js/ede-road-lanes.js');
  const { MOTOR } = await import('../js/road-access.js');
  for (const reverse of [false, true]) {
    const directions = resolveEdeRoadLanes({ width: 11, kind: 'motorway', ref: 'A30', oneway: true,
      reverse, laneTags: { lanes: '3' } }, reverse ? [0, MOTOR] : [MOTOR, 0]);
    assert.deepEqual(directions[Number(reverse)].lanes.map(lane => Math.round(lane.offset * 10)), [-18, 18, 54]);
  }
});
