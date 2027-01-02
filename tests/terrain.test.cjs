const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

test('the built AHN asset covers Ede and retains metres relative to Oude Kerk', async () => {
  const { decodeTerrain, sampleTerrain } = await import('../js/terrain.js');
  const { EDE_DATA } = await import('../js/ede-geodata.js');
  const raw = readFileSync(path.join(__dirname, '../assets/ede-ahn.bin'));
  const bytes = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const terrain = decodeTerrain(bytes);
  const [minX, minZ, maxX, maxZ] = EDE_DATA.meta.baseBounds ?? EDE_DATA.meta.bounds;
  assert.ok(terrain.minX <= minX && terrain.minZ <= minZ && terrain.maxX >= maxX && terrain.maxZ >= maxZ);
  assert.equal(sampleTerrain(terrain, 0, 0), 0);
  assert.ok(Math.abs(terrain.napOrigin - 22.54) < 0.01);
  assert.ok(terrain.minY < -10 && terrain.maxY > 20);
  assert.throws(() => decodeTerrain(bytes.slice(0, 80)), /Invalid AHN terrain asset/);
});

test('the theatre, motorway and cycling patches stitch into the 12 m AHN grid', async ({ mock }) => {
  const { loadTerrain, getTerrainPatch, getTerrainPatches, sampleTerrain, terrainHeightAt,
    captureTerrainContext, createTerrainSampler } = await import('../js/terrain.js');
  mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  const coarse = await loadTerrain();
  const { WVEDE_CIRCUIT } = await import('../js/ede-wvede-circuit-survey.js');
  const [theatre, embankment, cyclingCircuit, lukkien, ...motorway] = getTerrainPatches();
  assert.equal(coarse.step, 12);
  const patches = [[theatre, 3], [embankment, 3], [cyclingCircuit, 2], [lukkien, 3],
    ...motorway.map(patch => [patch, 3])];
  for (const [index, [patch, step]] of patches.entries()) {
    for (const [other] of patches.slice(0, index)) {
      assert.ok(patch.minX >= other.maxX || patch.maxX <= other.minX
        || patch.minZ >= other.maxZ || patch.maxZ <= other.minZ);
    }
    assert.equal(patch.step, step);
    for (let z = patch.minZ; z <= patch.maxZ; z += 1) {
      for (const x of [patch.minX, patch.maxX]) {
        assert.ok(Math.abs(sampleTerrain(coarse, x, z) - sampleTerrain(patch, x, z)) <= 0.00501);
      }
    }
    for (let x = patch.minX; x <= patch.maxX; x += 1) {
      for (const z of [patch.minZ, patch.maxZ]) {
        assert.ok(Math.abs(sampleTerrain(coarse, x, z) - sampleTerrain(patch, x, z)) <= 0.00501);
      }
    }
  }
  for (const [x, z] of WVEDE_CIRCUIT) assert.equal(getTerrainPatch(x, z), cyclingCircuit);
  assert.ok(terrainHeightAt(476, 651) - terrainHeightAt(476, 627) > 8);
  const local = createTerrainSampler(captureTerrainContext([451, 599, 490, 683]));
  assert.ok(local.getTerrainPatch(476, 648).heights instanceof Float64Array);
  for (const [x, z] of [[476.1, 627.2], [476.4, 651.6], [481.3, 664.9]]) {
    assert.equal(local.terrainHeightAt(x, z), terrainHeightAt(x, z));
  }
  for (const [x, z] of [[-2500, 3120], [-2300, 3200], [-1900, 3333]]) {
    assert.equal(getTerrainPatch(x, z), embankment);
    assert.ok(terrainHeightAt(x, z) - terrainHeightAt(x, z + 36) > 8);
    assert.ok(terrainHeightAt(x, z) - terrainHeightAt(x, z - 35) > 7);
    assert.ok(terrainHeightAt(x, z) - sampleTerrain(coarse, x, z) > 1);
  }
  assert.ok(terrainHeightAt(-1716, 3379) - terrainHeightAt(-1716, 3392) > 6);
  // Half-metre AHN ground samples on the two A12 carriageways beside Lukkien.
  const lukkienWorker = createTerrainSampler(captureTerrainContext([-3325, 2695, -3140, 2835]));
  for (const [x, z, nap] of [[-3316.529, 2704.732, 8.509], [-3149.808, 2824.812, 8.838]]) {
    assert.equal(getTerrainPatch(x, z), lukkien);
    assert.ok(Math.abs(terrainHeightAt(x, z) + coarse.napOrigin - nap) < 0.03);
    assert.ok(Math.abs(sampleTerrain(coarse, x, z) + coarse.napOrigin - nap) > 0.12);
    assert.equal(lukkienWorker.terrainHeightAt(x, z), terrainHeightAt(x, z));
  }
  // Native AHN observations at exposed carriageway points, in metres NAP.
  for (const [index, x, z, nap] of [
    [0, -4147.731, 2317.387, 14.679],
    [0, -4058.612, 2104.895, 10.986],
    [1, -3848.242, 1361.91, 15.402],
    [2, -285.263, 3667.598, 20.002],
    [2, -125.081, 3691.769, 22.175],
    [3, 1090.156, 3702.148, 28.966],
    [3, 900.081, 3738.22, 26.154],
  ]) {
    assert.ok(motorway[index]);
    assert.equal(getTerrainPatch(x, z), motorway[index]);
    assert.ok(Math.abs(terrainHeightAt(x, z) + coarse.napOrigin - nap) < 0.065);
    assert.ok(Math.abs(sampleTerrain(coarse, x, z) + coarse.napOrigin - nap) > 0.3);
    const worker = createTerrainSampler(captureTerrainContext([x - 6, z - 6, x + 6, z + 6]));
    assert.equal(worker.terrainHeightAt(x, z), terrainHeightAt(x, z));
  }
});

test('the A12 embankment retains smooth slope normals through grade cuts', async ({ mock }) => {
  const three = await import('../vendor/three/build/three.webgpu.js');
  const terrain = await import('../js/terrain.js');
  const grade = await import('../js/ede-grade.js');
  mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  await terrain.loadTerrain();
  await grade.loadEdeGrade();
  const [, embankment] = terrain.getTerrainPatches();
  const source = readFileSync(path.join(__dirname, '../js/ede-geometry.js'), 'utf8')
    .replace('export function* edeTerrainGeometries', 'function* edeTerrainGeometries')
    + '\nexport { edeTerrainGeometries };';
  const { edeTerrainGeometries } = loadModule(source, {
    imports: {
      'three/webgpu': three, './city-config.js': {}, './terrain.js': terrain, './ede-road-surfaces.js': {},
      './ede-road-cell-query.js': {}, './ede-surface-geometry.js': await import('../js/ede-surface-geometry.js'),
      './ede-grade.js': grade,
    },
  });
  let clippedChunk;
  for (const geometry of edeTerrainGeometries(-0.025)) {
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    if (geometry.index && geometry.attributes.position.count > 65 * 65 && min.x === embankment.minX && min.z === embankment.minZ
        && max.x <= min.x + 64 * embankment.step) {
      clippedChunk = geometry;
      break;
    }
  }
  assert.ok(clippedChunk, 'the surveyed embankment chunk contains grade cuts');
  const { position, normal } = clippedChunk.attributes;
  const normalsAt = new Map();
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getZ(i)].join('/');
    const vector = [normal.getX(i), normal.getY(i), normal.getZ(i)];
    if (normalsAt.has(key)) assert.deepEqual(vector, normalsAt.get(key));
    else normalsAt.set(key, vector);
  }
  assert.ok(normalsAt.size < position.count, 'clipped geometry has vertices shared by position');
  assert.ok([...normalsAt.values()].some(([, y]) => y > 0 && y < 0.95), 'normals retain the slope');
});

test('De Eder Kuil keeps smooth terrain normals on the paths batched into the theatre model', async ({ mock }) => {
  const three = await import('../vendor/three/build/three.webgpu.js');
  const terrain = await import('../js/terrain.js');
  mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  await terrain.loadTerrain();
  const read = name => readFileSync(path.join(__dirname, '../js', name), 'utf8');
  const civic = loadModule(read('ede-civic-landmarks.js'), { imports: {
    'three/webgpu': three, 'three/tsl': await import('../vendor/three/build/three.tsl.js'),
    './bag3d.js': {}, './ede-grade.js': { buildingPassageOpenings: () => [] }, './ede-geodata.js': {}, './terrain.js': terrain,
    './ede-wind-props.js': {}, './aerial-colors.js': {}, './ede-facades.js': {}, './ede-facade-material.js': {},
    './ede-roof-surface.js': {},
  } });
  const geometry = loadModule(read('ede-geometry.js').replace('export function* edeTerrainGeometries', 'function* edeTerrainGeometries'), {
    imports: {
      'three/webgpu': three, './city-config.js': {}, './terrain.js': terrain, './ede-road-surfaces.js': {},
      './ede-road-cell-query.js': {}, './ede-grade.js': await import('../js/ede-grade.js'),
      './ede-surface-geometry.js': await import('../js/ede-surface-geometry.js'),
    },
  });
  const { createEderKuil } = loadModule(read('ede-next-landmarks.js'), { imports: {
    'three/webgpu': three, './ede-civic-landmarks.js': civic, './ede-geometry.js': geometry, './terrain.js': terrain,
    './ede-grade.js': await import('../js/ede-grade.js'),
    './city-config.js': {}, './ede-next-survey.js': await import('../js/ede-next-survey.js'),
    './ede-memorial-plaque.js': { createMemorialPlaque: () => new three.Group() },
  } });
  const { position, color, normal } = createEderKuil().children[0].geometry.attributes;
  const [red, green, blue] = new three.Color(0xa59c87).toArray().map(Math.fround);
  const normalsAt = new Map();
  let duplicates = 0;
  for (let i = 0; i < position.count; i++) {
    if (color.getX(i) !== red || color.getY(i) !== green || color.getZ(i) !== blue) continue;
    const x = position.getX(i), z = position.getZ(i);
    assert.ok(Math.abs(position.getY(i) - terrain.terrainHeightAt(x, z) - 0.046) < 0.001);
    const key = [x, z].join('/');
    const vector = [normal.getX(i), normal.getY(i), normal.getZ(i)];
    if (normalsAt.has(key)) {
      assert.deepEqual(vector, normalsAt.get(key));
      duplicates++;
    } else normalsAt.set(key, vector);
  }
  assert.ok(duplicates > 0);
  assert.ok([...normalsAt.values()].some(([, y]) => y > 0 && y < 0.95));
});

test('draped faces keep their offset across terrain cells and both sides of the diagonal', async () => {
  const { sampleTerrain } = await import('../js/terrain.js');
  const terrain = {
    step: 10, columns: 3, rows: 2, minX: 0, minZ: 0,
    heights: [0, 1, 7, 3, 8, 2]
  };
  const heightAt = (x, z) => sampleTerrain(terrain, x, z);
  assert.ok(Math.abs(heightAt(2, 3) - 1.1) < 1e-8);
  assert.ok(Math.abs(heightAt(8, 7) - 4.9) < 1e-8);

  class Attribute {
    constructor(array, size) { this.array = array; this.count = array.length / size; }
    getX(i) { return this.array[i * 3]; }
    getY(i) { return this.array[i * 3 + 1]; }
    getZ(i) { return this.array[i * 3 + 2]; }
  }
  class Geometry {
    attributes = {};
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name]; }
    computeVertexNormals() {}
    dispose() {}
  }
  const source = readFileSync(path.join(__dirname, '../js/ede-geometry.js'), 'utf8');
  const { drapeEdeSurface } = loadModule(source.replace('export function* edeTerrainGeometries', 'function* edeTerrainGeometries'), {
    imports: {
      'three/webgpu': { BufferGeometry: Geometry, BufferAttribute: Attribute, Float32BufferAttribute: Attribute },
      './city-config.js': {},
      './terrain.js': { getTerrain: () => terrain, getTerrainPatch: () => null, terrainHeightAt: heightAt },
      './ede-road-surfaces.js': {},
      './ede-road-cell-query.js': {},
      './ede-surface-geometry.js': await import('../js/ede-surface-geometry.js'),
      './ede-grade.js': {}
    }
  });
  const surface = new Geometry();
  const offset = 0.06;
  surface.setAttribute('position', new Attribute([2, offset, 1, 4, offset, 9, 18, offset, 4], 3));
  const draped = drapeEdeSurface(surface).getAttribute('position');
  let area = 0;
  assert.ok(draped.count > 3);
  for (let i = 0; i < draped.count; i += 3) {
    const points = [i, i + 1, i + 2].map(j => [draped.getX(j), draped.getY(j), draped.getZ(j)]);
    const [[ax, , az], [bx, , bz], [cx, , cz]] = points;
    const expected = heightAt((ax + bx + cx) / 3, (az + bz + cz) / 3);
    const actual = (points[0][1] + points[1][1] + points[2][1]) / 3;
    assert.ok(Math.abs(actual - expected - offset) < 1e-6);
    area += Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax)) / 2;
  }
  assert.ok(Math.abs(area - 61) < 1e-6);
});

test('surveyed station footway shares a continuous grade with pavement in both directions', async () => {
  const THREE = await import('../vendor/three/build/three.core.js');
  const terrain = await import('../js/terrain.js');
  const grade = await import('../js/ede-grade.js');
  const file = name => readFileSync(path.join(__dirname, '../assets', name));
  const load = globalThis.fetch;
  try {
    globalThis.fetch = async url => new Response(readFileSync(url));
    await terrain.loadTerrain();
  } finally {
    globalThis.fetch = load;
  }
  const { sites } = JSON.parse(file('ede-ahn-surfaces.json'));
  grade.setEdeGrade({ sites });
  const profile = sites[0].profiles[0];
  const [wayId] = profile.wayIds;
  const [x, z] = profile.points[0];
  const [endX, endZ] = profile.points.at(-1);
  const length = Math.hypot(endX - x, endZ - z);
  const dx = (endX - x) / length, dz = (endZ - z) / length;
  const point = (s, t = 0) => [x + dx * s - dz * t, z + dz * s + dx * t];
  const ground = (x, z) => grade.gradeWayAt(wayId, x, z)?.y ?? terrain.terrainHeightAt(x, z);
  const heading = Math.atan2(dx, dz);
  for (let i = 0; i <= 100; i++) {
    const [px, pz] = point(length * i / 100);
    const y = ground(px, pz);
    assert.ok(y >= terrain.terrainHeightAt(px, pz));
    for (const direction of [heading, heading + Math.PI]) {
      assert.ok(Math.abs((grade.gradeProfileAt(px, pz, 'person', direction, y)?.y ?? y) - y) < 0.0001);
    }
    if (i > 0 && i < 100) assert.ok(grade.gradeProfileAt(px, pz, 'person', heading, y));
    for (const t of [-1.5, 1.5]) {
      const side = point(length * i / 100, t);
      assert.equal(ground(...side), terrain.terrainHeightAt(...side));
    }
  }
  for (const end of [point(0), point(length), point(-0.02), point(length + 0.02)]) {
    assert.ok(Math.abs(ground(...end) - terrain.terrainHeightAt(...end)) < 0.0001);
  }
  const source = readFileSync(path.join(__dirname, '../js/ede-geometry.js'), 'utf8');
  const geometry = loadModule(source.replace('export function* edeTerrainGeometries', 'function* edeTerrainGeometries'), {
    imports: {
      'three/webgpu': THREE, './city-config.js': {}, './terrain.js': terrain, './ede-road-surfaces.js': {},
      './ede-road-cell-query.js': {}, './ede-surface-geometry.js': await import('../js/ede-surface-geometry.js'),
      './ede-grade.js': grade,
    },
  });
  const asPoint = ([x, z]) => ({x, z});
  const input = geometry.edeStrip(asPoint(point(-2)), asPoint(point(length + 2)), 1.5, 0.055);
  const mesh = geometry.drapeEdeSurface(input, true, wayId).getAttribute('position');
  let area = 0, maxError = 0;
  for (let i = 0; i < mesh.count; i += 3) {
    const j = i + 1, k = i + 2;
    const x = (mesh.getX(i) + mesh.getX(j) + mesh.getX(k)) / 3;
    const y = (mesh.getY(i) + mesh.getY(j) + mesh.getY(k)) / 3;
    const z = (mesh.getZ(i) + mesh.getZ(j) + mesh.getZ(k)) / 3;
    maxError = Math.max(maxError, Math.abs(y - ground(x, z) - 0.055));
    area += Math.abs((mesh.getX(j) - mesh.getX(i)) * (mesh.getZ(k) - mesh.getZ(i))
      - (mesh.getX(k) - mesh.getX(i)) * (mesh.getZ(j) - mesh.getZ(i))) / 2;
  }
  assert.ok(maxError < 0.025, `pavement height error ${maxError}`);
  assert.ok(Math.abs(area - (length + 4) * 3) < 0.001, `footway area ${area}`);
  assert.ok(mesh.count < 1000, `footway vertices ${mesh.count}`);

  const adjacent = geometry.edeStrip(asPoint(point(-2)), asPoint(point(length + 2)), 1.5, 0.065);
  const mapped = geometry.drapeEdeSurface(adjacent, true, undefined, true).getAttribute('position');
  assert.equal(mapped.count, mesh.count);
  for (let i = 0; i < mapped.count; i++) {
    assert.equal(mapped.getX(i), mesh.getX(i));
    assert.equal(mapped.getZ(i), mesh.getZ(i));
    assert.ok(Math.abs(mapped.getY(i) - mesh.getY(i) - 0.01) < 0.0001);
  }

  const { EDE_DATA } = await import('../js/ede-geodata.js');
  const { resolveEdeRoadLanes } = await import('../js/ede-road-lanes.js');
  const adjoiningRoad = EDE_DATA.roads.find(road => road.id === profile.wayIds[1]);
  const [ax, az, bx, bz] = adjoiningRoad.pts;
  const roadLength = Math.hypot(bx - ax, bz - az);
  const [ux, uz] = [(bx - ax) / roadLength, (bz - az) / roadLength];
  for (const [direction, layout] of resolveEdeRoadLanes(adjoiningRoad, adjoiningRoad.modes).entries()) {
    for (const { offset } of layout.lanes) {
      for (const wheel of [-1.18, 0, 1.18]) {
        const across = (offset + wheel) * (direction ? -1 : 1);
        for (let s = 0; s <= roadLength; s += 0.25) {
          const x = ax + ux * s - uz * across, z = az + uz * s + ux * across;
          assert.equal(grade.gradeWayAt(adjoiningRoad.id, x, z, 1.2), null);
        }
      }
    }
  }
});

test('the Ginkelse Heide detail resolves both sand areas with continuous terrain, collision and paths', async ({ mock }) => {
  const three = await import('../vendor/three/build/three.webgpu.js');
  const terrain = await import('../js/terrain.js');
  const root = path.join(__dirname, '..');
  const file = name => readFileSync(path.join(root, 'assets/ede-terrain-tiles', name));
  let detailAvailable = true;
  mock.method(globalThis, 'fetch', async url => !detailAvailable && url.pathname.endsWith('/ginkel-detail.bin')
    ? new Response(null, { status: 404 }) : new Response(readFileSync(url)));
  await terrain.loadTerrain({ expanded: true });
  const { detail, field, manifest } = terrain.getExpansionTerrain();
  assert.equal(detail.step, 1.25);
  assert.deepEqual([detail.minX, detail.minZ, detail.maxX, detail.maxZ], [4000, 1000, 4500, 1250]);

  const testEdges = (count, point) => {
    for (let i = 0; i < count; i++) {
      const [x, z] = point(i * detail.step);
      assert.ok(Math.abs(terrain.sampleTerrain(detail, x, z) - terrain.sampleTerrain(field, x, z)) < 5e-7);
    }
  };
  for (const z of [detail.minZ, detail.maxZ]) testEdges(detail.columns, offset => [detail.minX + offset, z]);
  for (const x of [detail.minX, detail.maxX]) testEdges(detail.rows, offset => [x, detail.minZ + offset]);

  const { tileGeometry } = loadModule(readFileSync(path.join(root, 'js/ede-terrain-tiles.js'), 'utf8'), {
    imports: {
      './ede-landscape-geometry.js': await import('../js/ede-landscape-geometry.js'),
      './ede-landscape-jobs.js': {}, './ede-grade.js': { expansionGradeCuts: () => [] },
      'three/webgpu': three, 'three/tsl': {}, './aerial-colors.js': {},
      './ede-snow.js': { applySnowMaterial: material => material },
      './tsl-materials.js': {}, './ede-playable-boundary.js': {}, './ede-coverage.js': {}, './terrain.js': terrain,
    },
  });
  const tileFor = id => {
    const tile = manifest.tiles[id];
    const geometry = tileGeometry(Uint8Array.from(file(id + '.bin')).buffer,
      { ...tile, detail, skirts: [3, 3, 3, 3] }, terrain.getTerrain(), field);
    assert.equal(geometry.index.count, (200 * 200 + 4 * 200) * 6);
    return new three.Mesh(geometry);
  };
  const west = tileFor('250_4000_1000'), east = tileFor('250_4250_1000');
  const posWest = west.geometry.getAttribute('position'), posEast = east.geometry.getAttribute('position');
  const normalWest = west.geometry.attributes.normal, normalEast = east.geometry.attributes.normal;
  for (let row = 0; row <= 200; row++) {
    assert.equal(posWest.getY(row * 201 + 200), posEast.getY(row * 201));
    for (let axis = 0; axis < 3; axis++) {
      assert.equal(normalWest.getComponent(row * 201 + 200, axis), normalEast.getComponent(row * 201, axis));
    }
  }

  for (const [x, z, depth] of [[4267.5, 1117.5, 0.28], [4377.5, 1073.75, 0.59]]) {
    const floor = terrain.terrainHeightAt(x, z);
    assert.ok(terrain.sampleTerrain(field, x, z) - floor > depth);
    const ray = new three.Raycaster(new three.Vector3(x, 15, z), new three.Vector3(0, -1, 0));
    assert.ok(Math.abs(ray.intersectObject(east)[0].point.y - (floor - 0.025)) < 1e-6);
  }

  const source = readFileSync(path.join(root, 'js/ede-geometry.js'), 'utf8');
  const { drapeEdeSurface, edePolygonGeometry } = loadModule(source.replace('export function* edeTerrainGeometries', 'function* edeTerrainGeometries'), {
    imports: {
      'three/webgpu': three, './city-config.js': {}, './terrain.js': terrain, './ede-road-surfaces.js': {},
      './ede-road-cell-query.js': {}, './ede-surface-geometry.js': await import('../js/ede-surface-geometry.js'),
      './ede-grade.js': {},
    },
  });
  const lift = 0.06;
  const pieces = [[{ x: 4245, z: 1090 }, { x: 4256, z: 1091 }, { x: 4245, z: 1094 }]];
  const pathGeometry = edePolygonGeometry(pieces[0], [], lift);
  const flat = drapeEdeSurface(pathGeometry.clone());
  const smooth = drapeEdeSurface(pathGeometry, false, undefined, false, undefined, undefined, false, true);
  const { position: draped, normal } = smooth.attributes;
  assert.deepEqual(draped.array, flat.attributes.position.array);
  assert.notDeepEqual(normal.array, flat.attributes.normal.array);
  assert.ok(normal.array.every(Number.isFinite));
  const { buildPavingTile } = await import('../js/ede-paving-worker.js');
  const { EDE_PAVING_STYLE } = await import('../js/ede-road-surfaces.js');
  const context = terrain.captureTerrainContext([4245, 1090, 4256, 1094], true);
  const [tile] = buildPavingTile({ context, roads: new Map(), ground: [], jobs: [
    { pieces, cuts: [], rise: lift, material: 'mapped', style: EDE_PAVING_STYLE.sand, angle: 0, smoothGround: true },
  ] });
  assert.deepEqual(tile.attributes.find(([name]) => name === 'normal')[1], normal.array);
  assert.ok(draped.count > 40);
  for (let i = 0; i < draped.count; i += 3) {
    const mean = fn => (fn(i) + fn(i + 1) + fn(i + 2)) / 3;
    const mx = mean(j => draped.getX(j)), mz = mean(j => draped.getZ(j));
    assert.ok(Math.abs(mean(j => draped.getY(j)) - terrain.terrainHeightAt(mx, mz) - lift) < 0.0002);
  }

  detailAvailable = false;
  mock.method(console, 'warn', () => {});
  await terrain.loadTerrain({ expanded: true });
  assert.equal(terrain.getExpansionTerrain().detail, null);
  assert.equal(terrain.terrainHeightAt(4377.5, 1073.75), terrain.sampleTerrain(field, 4377.5, 1073.75));
});
