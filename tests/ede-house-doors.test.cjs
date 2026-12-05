const test = require('node:test');
const assert = require('node:assert/strict');

const doors = import('../js/ede-house-doors.js');
const street = (x, z) => ({ x, z: -16, road: { kind: 'residential' } });
const north = { ax: -6, az: -4, bx: 6, bz: -4, nx: 0, nz: -1, bays: 4 };
const south = { ax: 6, az: 4, bx: -6, bz: 4, nx: 0, nz: 1, bays: 4 };
const east = { ax: 6, az: -4, bx: 6, bz: 4, nx: 1, nz: 0, bays: 2 };
const left = [-60, -40, 0, -40, 0, 40, -60, 40];
const right = [0, -40, 60, -40, 60, 40, 0, 40];

test('one OSM roof retains both registered households on the street and garden elevations', async () => {
  const { applyHouseUnits, planHouseDoors } = await doors;
  const data = { buildings: [{ id: 'merged' }, { id: 'flat' }, { id: 'part', part: true }] };
  applyHouseUnits(data, {version: 1, pands: [
    ['pandL', 'merged', left, [['homeL', -47, -8]], 1, 1],
    ['pandR', 'merged', right, [['homeR', 14, -8]], 1, 1],
    ['flatPand', 'flat', [], [['flat1', 17, -8], ['flat2', 17, -8]], 2, 0],
    ['withoutOsm', null, [], [['home3', 18, 30]], 1, 1],
    ['partPand', 'part', [], [['home4', 15, 20]], 1, 1],
  ]});
  const [merged, flat, part] = data.buildings;
  assert.equal(merged.houseUnits.length, 2);
  assert.deepEqual(merged.houseUnits[0], {x: -4.7, z: -0.8, ring: left.map(n => n / 10)});
  assert.equal(merged.houseUnits[1], data.houseUnitsByPand.get('pandR')[0]);
  assert.equal(data.houseUnitsByPand.get('withoutOsm')[0].x, 1.8);
  assert.equal(part.houseUnits, undefined);
  const plans = planHouseDoors([north, south, east], merged.houseUnits, {roadAt: street});
  assert.deepEqual(plans.get(north), [0, 5, 2, 1]); // first and third bays
  assert.deepEqual(plans.get(south), [1, 5, 3, 2]); // reversed local U, same two houses
  assert.ok(!plans.has(east));
  assert.deepEqual(data.houseUnitsByPand.get('flatPand'), []);
  assert.equal(flat.houseUnits.length, 1);
  const shared = planHouseDoors([north, south], flat.houseUnits, {roadAt: street});
  assert.equal(shared.size, 1);
  assert.equal(shared.get(north)[3], 1);
});

test('a blocked rear elevation receives no garden door and a party wall cannot become the front', async () => {
  const { planHouseDoors } = await doors;
  const units = [{x: 2, z: 0}];
  const options = {roadAt: street, blockedAt: (x, z) => z > 4 || x > 6 };
  const plans = planHouseDoors([north, south, east], units, options);
  assert.equal(plans.size, 1);
  assert.equal(plans.get(north)[3], 1);
  const sideStreet = planHouseDoors([north, south, east], units, {
    roadAt: () => ({x: 20, z: 0}), blockedAt: (x) => x > 6,
  });
  assert.equal(sideStreet.size, 2);
  assert.equal(sideStreet.get(east), undefined);
  assert.deepEqual([...sideStreet.values()].map(p => p[3]).sort(), [1, 2]);
});

test('an observed front supplies the bearing for a garden without adding a second entrance', async () => {
  const { planHouseDoors, fallbackHouseUnits } = await doors;
  const plans = planHouseDoors([north, south], [{x: -2, z: 0, hasFrontDoor: true, frontDirection: {x: 0, z: -1}}]);
  assert.equal(plans.size, 1);
  assert.equal(plans.get(south)[3], 2);
  assert.deepEqual(fallbackHouseUnits({kind: 'semidetached_house'}, 1, 2), [{x: 1, z: 2}]);
  for (const source of [{kind: 'apartments'}, {kind: 'house', part: true}, {kind: 'house', bagUse: 'shop'}])
    assert.equal(fallbackHouseUnits(source, 1, 2), undefined);
});

test('a back-to-back dwelling cannot put its garden door through the other house', async () => {
  const { planHouseDoors } = await doors;
  const frontHalf = { x: 0, z: -2, ring: [-6, -4, 6, -4, 6, 0, -6, 0] };
  const plans = planHouseDoors([north, south], [frontHalf], {roadAt: street});
  assert.equal(plans.size, 1);
  assert.equal(plans.get(north)[3], 1);
});

test('when the back is attached, garden access uses the rear half of a free side wall', async () => {
  const { planHouseDoors } = await doors;
  const plans = planHouseDoors([north, south, east], [{x: 0, z: 0}], {
    roadAt: street, blockedAt: (x, z) => z > 4,
  });
  assert.equal(plans.get(north)[3], 1);
  assert.deepEqual(plans.get(east), [1, 1, 1, 2]);
  assert.ok(!plans.has(south));
});

test('the shipped map preserves the two Pieter van Varklaan pands and a shared apartment entrance', async () => {
  const { readFileSync } = require('node:fs');
  const { gunzipSync } = require('node:zlib');
  const { join } = require('node:path');
  const { applyHouseUnits } = await doors;
  const asset = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../assets/ede-residential-units.json.gz'))));
  const buildings = ['w634989726', 'w634989677', 'w1294739311'].map(id => ({id}));
  const map = {buildings};
  applyHouseUnits(map, asset);
  for (const [i, pand] of ['0228100000082367', '0228100000082369'].entries()) {
    assert.equal(buildings[i].houseUnits.length, 1);
    assert.equal(buildings[i].houseUnits[0], map.houseUnitsByPand.get(pand)[0]);
    assert.ok(!buildings[i].houseUnits[0].shared);
  }
  assert.notDeepEqual(buildings[0].houseUnits, buildings[1].houseUnits);
  assert.deepEqual(map.houseUnitsByPand.get('0228100000087698'), []);
  assert.equal(buildings[2].houseUnits.length, 1);
  assert.ok(buildings[2].houseUnits[0].shared);
});

test('a single pand uses its internal parcel boundary to keep each pair of doors with its dwelling', async () => {
  const { applyHouseUnits, planHouseDoors } = await doors;
  const data = {buildings: [{id: 'pair'}]};
  applyHouseUnits(data, {version: 1, pands: [['onePand', 'pair', [],
    [['homeL', -2, 0, left], ['homeR', 2, 0, right]], 2, 1]]});
  const units = data.buildings[0].houseUnits;
  assert.deepEqual(units.map(u => u.ring), [left, right].map(ring => ring.map(n => n / 10)));
  const plans = planHouseDoors([north, south], units, {roadAt: street});
  assert.deepEqual(plans.get(north), [1, 3, 2, 1]);
  assert.deepEqual(plans.get(south), [1, 3, 2, 2]);
});
