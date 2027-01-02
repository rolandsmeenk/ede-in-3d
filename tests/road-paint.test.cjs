const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadModule } = require('./helpers/module.cjs');

// Minimal Three.js math/object stub sufficient for road-paint.js and scene-culling.js
class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  applyMatrix4(m) {
    const e = m.elements;
    const x = this.x, y = this.y, z = this.z;
    this.x = e[0] * x + e[4] * y + e[8] * z + e[12];
    this.y = e[1] * x + e[5] * y + e[9] * z + e[13];
    this.z = e[2] * x + e[6] * y + e[10] * z + e[14];
    return this;
  }
}

class Matrix4 {
  constructor() { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  copy(m) { this.elements = m.elements.slice(); return this; }
  fromArray(a, o = 0) { this.elements = Array.from(a.slice(o, o + 16)); return this; }
  multiplyMatrices(a, b) {
    const ae = a.elements, be = b.elements, te = this.elements;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        te[j * 4 + i] = ae[i] * be[j * 4] + ae[i + 4] * be[j * 4 + 1] + ae[i + 8] * be[j * 4 + 2] + ae[i + 12] * be[j * 4 + 3];
      }
    }
    return this;
  }
  getMaxScaleOnAxis() { return 1; }
}

class Sphere {
  constructor(center = new Vector3(), radius = 0) { this.center = center; this.radius = radius; }
  clone() { return new Sphere(new Vector3(this.center.x, this.center.y, this.center.z), this.radius); }
  applyMatrix4(m) {
    this.center.applyMatrix4(m);
    return this;
  }
}

class BufferAttribute {
  constructor(array, itemSize) {
    this.array = ArrayBuffer.isView(array) ? array : new Float32Array(array);
    this.itemSize = itemSize;
    this.count = this.array.length / itemSize;
  }
  getX(i) { return this.array[i * this.itemSize]; }
}
class Float32BufferAttribute extends BufferAttribute {
  constructor(array, itemSize) { super(new Float32Array(array), itemSize); }
}
class Uint16BufferAttribute extends BufferAttribute {
  constructor(array, itemSize) { super(new Uint16Array(array), itemSize); this.isUint16 = true; }
}
class Uint32BufferAttribute extends BufferAttribute {
  constructor(array, itemSize) { super(new Uint32Array(array), itemSize); this.isUint32 = true; }
}

class BufferGeometry {
  constructor() {
    this.attributes = {};
    this.index = null;
    this.boundingSphere = null;
    this.groups = [];
    this.drawRange = { start: 0, count: Infinity };
  }
  setAttribute(name, attr) { this.attributes[name] = attr; return this; }
  setIndex(idx) {
    this.index = idx instanceof BufferAttribute ? idx : new Uint32BufferAttribute(idx, 1);
    return this;
  }
  computeBoundingSphere() {
    const pos = this.attributes.position.array;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]);
      minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]);
      minZ = Math.min(minZ, pos[i + 2]); maxZ = Math.max(maxZ, pos[i + 2]);
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    let r2 = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const dx = pos[i] - cx, dy = pos[i + 1] - cy, dz = pos[i + 2] - cz;
      r2 = Math.max(r2, dx * dx + dy * dy + dz * dz);
    }
    this.boundingSphere = new Sphere(new Vector3(cx, cy, cz), Math.sqrt(r2));
  }
}

class Object3D {
  constructor() {
    this.name = '';
    this.children = [];
    this.parent = null;
    this.visible = true;
    this.frustumCulled = true;
    this.castShadow = false;
    this.receiveShadow = false;
    this.renderOrder = 0;
    this.layers = { mask: 1, set(l) { this.mask = 1 << l; }, enable(l) { this.mask |= 1 << l; } };
    this.userData = {};
    this.position = new Vector3();
    this.quaternion = { x: 0, y: 0, z: 0, w: 1, copy() {} };
    this.scale = new Vector3(1, 1, 1);
    this.matrixAutoUpdate = true;
    this.matrix = new Matrix4();
    this.matrixWorld = new Matrix4();
  }
  add(child) {
    child.parent = this;
    this.children.push(child);
    return this;
  }
  remove(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) { this.children.splice(i, 1); child.parent = null; }
  }
  updateMatrixWorld() {
    this.matrixWorld.elements[12] = this.position.x;
    this.matrixWorld.elements[13] = this.position.y;
    this.matrixWorld.elements[14] = this.position.z;
    for (const c of this.children) c.updateMatrixWorld();
  }
  traverse(fn) {
    fn(this);
    for (const c of this.children) c.traverse(fn);
  }
}

class Group extends Object3D {
  constructor() { super(); this.isGroup = true; }
}
class Scene extends Object3D {}
class Mesh extends Object3D {
  constructor(geometry, material) {
    super();
    this.isMesh = true;
    this.geometry = geometry;
    this.material = material;
  }
}

const THREE = {
  MathUtils: require('../vendor/three/build/three.core.js').MathUtils,
  Color: class { constructor(hex) { this.r = ((hex >> 16) & 255) / 255; this.g = ((hex >> 8) & 255) / 255; this.b = (hex & 255) / 255; } },
  Vector3,
  Matrix4,
  BufferAttribute,
  Float32BufferAttribute,
  Uint16BufferAttribute,
  Uint32BufferAttribute,
  BufferGeometry,
  Object3D,
  Group,
  Scene,
  Mesh
};

const sharedMat = { name: 'RoadPaintMat', transparent: true };
const roadPaintSrc = readFileSync(join(__dirname, '../js/road-paint.js'), 'utf8');
const sceneCullingSrc = readFileSync(join(__dirname, '../js/scene-culling.js'), 'utf8');

let laneGeometry;
test.before(async () => { laneGeometry = await import('../js/ede-lane-geometry.js'); });
const { buildRoadPaint, createRoadPaintChunkBuilder } = loadModule(roadPaintSrc, {
  filename: 'road-paint.js',
  imports: {
    'three/webgpu': THREE,
    './tsl-materials.js': { createRoadPaintMaterial: () => sharedMat },
    './ede-lane-geometry.js': {
      fittedBikeBorderPoint: (...args) => laneGeometry.fittedBikeBorderPoint(...args),
      fittedLanePoint: (...args) => laneGeometry.fittedLanePoint(...args),
      mappedRoadPath: (...args) => laneGeometry.mappedRoadPath(...args),
      mappedRoadPoint: (...args) => laneGeometry.mappedRoadPoint(...args),
    }
  }
});

const { setupSceneCulling, updateSceneCulling } = loadModule(sceneCullingSrc, {
  filename: 'scene-culling.js',
  imports: { 'three/webgpu': THREE }
});

test('Ede lane boundaries use resolved offsets and treat advisory and bus boundaries differently', () => {
  const strips = [];
  const builder = { strip3D: (...args) => strips.push(args), build: () => new Group() };
  const laneDefinition = {
    lanes: [{ offset: -1.8, width: 3.6 }, { offset: 1.8, width: 3.6, busOnly: true }],
    centers: [], markings: true, bikes: [{ offset: 4.4, width: 1.2, kind: 'advisory' }]
  };
  const edge = { from: { id: 0, shape: true }, to: { id: 1, shape: true }, x0: 0, z0: 0, sx: 0, sz: 0,
    dx: 1, dz: 0, rx: 0, rz: 1, len: 20, span: 20, half: 5, lanes: [-1.8], laneDefinition, wayId: 'test' };
  buildRoadPaint(new Scene(), { paintEdges: [edge] }, builder);
  assert.equal(strips.length, 2);
  const [busBorder, bikeBorder] = strips;
  assert.equal(busBorder[2], 0);
  assert.equal(busBorder[9], 1);
  assert.ok(Math.abs(bikeBorder[2] - 3.8) < 1e-9);
  assert.equal(bikeBorder[9], 0.5);
});

test('advisory stripes on a shared road follow both surveyed borders without a centre divider', () => {
  const strips = [];
  const builder = { strip3D: (...args) => strips.push(args), build: () => new Group() };
  const laneDefinition = { lanes: [{ offset: 0.65, width: 2.6 }], centers: [], markings: false,
    bikes: [{ offset: 1.4, width: 1.5, kind: 'advisory' }] };
  const paintEdges = [1, -1].map((dir, i) => {
    const edge = { from: { id: i, shape: true }, to: { id: 1 - i, shape: true }, wayId: 'test',
      x0: i * 20, z0: 0, sx: i * 20, sz: 0, dx: dir, dz: 0, rx: 0, rz: dir, len: 20, span: 20,
      half: 4, lanes: [0.65], driveLanes: laneDefinition.lanes, laneDefinition };
    edge.bikeBorder = laneGeometry.sectionLanes(edge, [[0, 2.6], [100, 2.6]])[0];
    return edge;
  });
  buildRoadPaint(new Scene(), { paintEdges }, builder);
  assert.deepEqual(new Set(strips.map(strip => Math.round(strip[2] * 100))), new Set([-260, 260]));
  assert.ok(strips.every(strip => strip[9] === 0.5));
});

test('circulating lanes do not generate stop bars at roundabout entries', () => {
  const strips = [];
  const edge = { from: { id: 0 }, to: { id: 1 }, sx: 0, sz: 0, dx: 1, dz: 0, rx: 0, rz: 1,
    len: 4, span: 4, half: 2, lanes: [0], wayId: 'ring',
    laneDefinition: { lanes: [{ offset: 0, width: 3.6 }], centers: [], bikes: [] } };
  const builder = { strip3D: (...args) => strips.push(args), build: () => new Group() };
  buildRoadPaint(new Scene(), { paintEdges: [{ ...edge, roundabout: true }] }, builder);
  assert.equal(strips.length, 0);
  buildRoadPaint(new Scene(), { paintEdges: [edge] }, builder);
  assert.equal(strips.length, 1);
});

test('Dutch arrows have filled heads, mirrored turns and a shared shaft for combined directions', () => {
  const fills = [], strips = [];
  const builder = { fill: points => fills.push(points), strip3D: (...args) => strips.push(args), build: () => new Group() };
  const lanes = [['left'], ['through'], ['through', 'right'], ['right']].map((turns, i) =>
    ({ offset: (i - 1.5) * 3.2, width: 3.2, turns }));
  const edge = {
    from: { id: 0 }, to: { id: 1 }, sx: 0, sz: 0, x0: 0, z0: 0, dx: 1, dz: 0, rx: 0, rz: 1,
    len: 30, span: 40, wayId: 'approach', lanes: lanes.map(l => l.offset), turnTagsAtEnd: true, stopBar: { x: 30, z: 0 },
    laneDefinition: { lanes, centers: [], bikes: [], markings: true },
  };
  buildRoadPaint(new Scene(), { paintEdges: [edge] }, builder);
  assert.equal(fills.length, lanes.length);
  for (const shape of fills) {
    assert.equal(Math.min(...shape.map(p => p[0])), 20);
    assert.equal(Math.max(...shape.map(p => p[0])), 25);
    assert.equal(shape.filter(p => p[0] === 20).length, 2);
  }
  assert.equal(strips.find(strip => strip[6] === 0.45)[0], 30);
  assert.equal(strips.filter(strip => strip[0] === 20 && strip[3] === 30 && strip[9] === 1).length, 3);
  for (let i = 0; i < fills[0].length; i++) {
    assert.ok(Math.abs(fills[0][i][1] - lanes[0].offset + fills[3][i][1] - lanes[3].offset) < 1e-9);
  }
  assert.ok(fills[2].some(([x, z]) => x < 23 && z - lanes[2].offset > 1));
});

test('generated lane dividers follow an accepted curved lane band', async () => {
  const { bindEdeFittedLanes } = laneGeometry;
  const strips = [];
  const builder = { strip3D: (...args) => strips.push(args), build: () => new Group() };
  const laneDefinition = {
    lanes: [{ offset: -1.8, width: 3.6 }, { offset: 1.8, width: 3.6 }],
    centers: [], markings: true, bikes: []
  };
  const edge = { from: { id: 0, shape: true }, to: { id: 1, shape: true }, x0: 0, z0: 0, sx: 0, sz: 0,
    dx: 1, dz: 0, rx: 0, rz: 1, len: 20, span: 20, half: 4, lanes: [-1.8, 1.8], laneDefinition, wayId: 'test' };
  const lanes = edge.lanes.map(o => [0,0,o,0,3.6, 10,10,o+2,10.2,3.6, 20,20,o,20.4,3.6]);
  const network = { edges: [edge], paintEdges: [{ ...edge }] };
  bindEdeFittedLanes(network, { edges: { test: { start: [0,0], lanes } } }, e => e.wayId);
  buildRoadPaint(new Scene(), network, builder);
  assert.ok(strips.length >= 5);
  assert.ok(strips.some(row => row[2] > 1.4 && row[5] > 1.4));
});

test('generated paint traverses the mapped bend in either direction without moving the traffic edge', () => {
  const laneDefinition = {
    lanes: [{ offset: -1.8, width: 3.6 }, { offset: 1.8, width: 3.6 }],
    centers: [], markings: true, bikes: []
  };
  const paintPath = [{ x: 0, z: 0 }, { x: 50, z: 12 }, { x: 100, z: 0 }];
  for (const direction of [0, 1]) {
    const sign = direction ? -1 : 1, x = direction * 100;
    const edge = { from: { id: 0, shape: true }, to: { id: 1, shape: true }, x0: x, z0: 0, sx: x, sz: 0,
      dx: sign, dz: 0, rx: 0, rz: sign, len: 100, span: 100, half: 4, laneDefinition, wayId: 'bend', direction, paintPath };
    const strips = [];
    const builder = { strip3D: (...args) => strips.push(args), build: () => new Group() };
    buildRoadPaint(new Scene(), { paintEdges: [edge] }, builder);
    assert.deepEqual(strips.map(row => [row[0], row[2], row[3], row[5]]),
      [[x, 0, 50, 12], [50, 12, 100 - x, 0]]);
    assert.ok(Math.abs(strips[1][10] - Math.hypot(50, 12)) < 1e-9);
    assert.equal(edge.len, 100);
  }
});

test('generated paint follows uncollapsed road endpoints when a junction collapse shifts a node sideways', () => {
  const laneDefinition = {
    lanes: [{ offset: -1.8, width: 3.6 }, { offset: 1.8, width: 3.6 }],
    centers: [], markings: true, bikes: []
  };
  // Traffic edge rotated toward a collapsed node 5.5m sideways, while true road runs along z = 0
  const span = Math.hypot(40, 5.5);
  const edge = {
    from: { id: 0, shape: true }, to: { id: 1, shape: true },
    x0: 0, z0: 0, sx: 0, sz: 0, dx: 40 / span, dz: 5.5 / span, rx: -5.5 / span, rz: 40 / span,
    len: span, span, half: 4, laneDefinition, wayId: 'shifted', direction: 0,
    paintPath: [{ x: 0, z: 0 }, { x: 40, z: 0 }]
  };
  const strips = [];
  buildRoadPaint(new Scene(), { paintEdges: [edge] }, {
    strip3D: (...args) => strips.push(args),
    build: () => new Group()
  });
  assert.equal(strips.length, 1);
  assert.ok(Math.abs(strips[0][2]) < 1e-6 && Math.abs(strips[0][5]) < 1e-6, 'centerline stays on true z = 0 axis');
});

test('off-pavement intervals are clipped without restarting their dash pattern', () => {
  const laneDefinition = {
    lanes: [{ offset: -1.8, width: 3.6 }, { offset: 1.8, width: 3.6 }],
    centers: [], markings: true, bikes: []
  };
  const edge = { from: { id: 0, shape: true }, to: { id: 1, shape: true }, x0: 0, z0: 0, sx: 0, sz: 0,
    dx: 1, dz: 0, rx: 0, rz: 1, len: 20, span: 20, half: 4, laneDefinition, wayId: 'test' };
  const strips = [];
  const builder = { strip3D: (...args) => strips.push(args), build: () => new Group() };
  buildRoadPaint(new Scene(), { paintEdges: [edge] }, builder, undefined,
    { pavementAt: x => x <= 6.5 || x >= 12.5 });
  assert.equal(strips.length, 2);
  const [first, last] = strips;
  assert.equal(first[0], 0.9);
  assert.ok(first[3] <= 6.5 && first[3] > 6.375);
  assert.ok(last[0] >= 12.5 && last[0] < 12.625);
  assert.equal(last[3], 19.1);
  assert.equal(first[10], 0);
  assert.ok(Math.abs(last[10] - (last[0] - first[0])) < 1e-9);
});

test('surveyed motorway paint replaces only the overlapping divider on its own way', () => {
  const strips = [];
  const builder = { strip3D: (...args) => strips.push(args), build: () => new Group() };
  const laneDefinition = { lanes: [{ offset: -1.8, width: 3.6 }, { offset: 1.8, width: 3.6 }],
    centers: [], markings: true, fast: true, bikes: [] };
  const edge = { from: { id: 0, shape: true }, to: { id: 1, shape: true }, x0: 0, z0: 0, sx: 0, sz: 0,
    dx: 1, dz: 0, rx: 0, rz: 1, len: 20, span: 20, half: 4, laneDefinition, wayId: 'upper' };
  const lower = { ...edge, from: { id: 2, shape: true }, to: { id: 3, shape: true }, wayId: 'lower' };
  const mark = { wayId: 'upper', points: [[4, 0.2], [10, 0.2]], width: 0.2, period: 8, duty: 0.3 };
  buildRoadPaint(new Scene(), { paintEdges: [edge, lower] }, builder, undefined, { surveyed: [mark] });
  assert.deepEqual(strips.filter(s => s[12] === edge && s[2] === 0).map(s => [s[0], s[3]]), [[0, 4], [10, 20]]);
  assert.deepEqual(strips.filter(s => s[12] === lower && s[2] === 0).map(s => [s[0], s[3]]), [[0, 20]]);
  assert.equal(strips.filter(s => s[12] === mark)[0][8], 8);
});

test('surveyed motorway paint suppresses offset procedural stripes, junction shoot-through, and way-split stubs', () => {
  const strips = [];
  const builder = { strip3D: (...args) => strips.push(args), build: () => new Group() };
  const laneDefinition = {
    lanes: [{ offset: -3.6, width: 3.6 }, { offset: 0, width: 3.6 }, { offset: 3.6, width: 3.6 }],
    centers: [], markings: true, fast: true, width: 14, bikes: []
  };
  // Main surveyed ramp ending at a non-shape cross-street junction (setback 10m at end)
  const ramp = {
    from: { id: 10, shape: true }, to: { id: 11, shape: false },
    x0: 0, z0: 0, sx: 0, sz: 0, dx: 1, dz: 0, rx: 0, rz: 1,
    len: 30, span: 40, half: 7, laneDefinition, wayId: 'ramp',
    stopBar: { ends: [[30, -7], [30, 7]] }
  };
  // Short connector at node 10 with no markings on its own wayId, inheriting coverage from ramp
  const seam = {
    from: { id: 9, shape: true }, to: { id: 10, shape: true },
    x0: -2, z0: 0, sx: -2, sz: 0, dx: 1, dz: 0, rx: 0, rz: 1,
    len: 2, span: 2, half: 7, laneDefinition, wayId: 'seam'
  };
  // Single surveyed shoulder marking laterally offset > 1.25m from procedural dividers, covering x in [-2, 30]
  // Also tests split-wayId (~2) normalization matching the base wayId.
  const mark = { wayId: 'ramp~2', points: [[-2, 5.5], [30, 5.5]], width: 0.2 };
  buildRoadPaint(new Scene(), { paintEdges: [seam, ramp] }, builder, undefined, { surveyed: [mark] });
  assert.equal(strips.filter(s => s[12] === ramp).length, 0, 'no procedural stripes leak onto surveyed ramp or into junction');
  assert.equal(strips.filter(s => s[12] === seam).length, 0, 'short connector inherits adjacent surveyed coverage');
  assert.equal(strips.filter(s => s[12] === mark).length, 1, 'surveyed marking itself is still emitted');
});

test('municipal paint draws arrows, teeth and gore polygons and replaces the generated stop bar', () => {
  const strips = [], fills = [];
  const builder = { strip3D: (...args) => strips.push(args), fill: (...args) => fills.push(args), build: () => new Group() };
  const edge = { wayId: 'w1', from: { id: 1 }, to: { id: 2, signal: true }, sx: 0, sz: 0,
    dx: 1, dz: 0, rx: 0, rz: 1, len: 20, span: 20, half: 2, lanes: [0], signalInsets: [4],
    laneDefinition: { lanes: [{ offset: 0, width: 3 }], centers: [], bikes: [] } };
  const surveyPaint = [
    { kind: 'arrow', angle: 0, turns: ['through'], point: [8,0], length: 5 },
    { kind: 'island', fills: [[[1,2],[5,3],[2,4]]] },
    { kind: 'teeth', angle: 0, points: [[2,2],[2,4]], size: [.5,.5] },
    { kind: 'stop', points: [[16,-1.5],[16,1.5]], width: .3 },
  ].map(m => ({ ...m, wayId: 'w1', level: 0 }));
  buildRoadPaint(new Scene(), { paintEdges: [edge], surveyPaint }, builder);
  assert.deepEqual(fills.map(a => a[3].kind), ['arrow','island','teeth','teeth']);
  assert.equal(strips.length, 1);
  assert.equal(strips[0][0], 16);
  assert.equal(strips[0][12].kind, 'stop');
});

test('buildRoadPaint chunks markings into compact spatial cells with shared pipeline and padded bounds', () => {
  const makeEdge = (id0, id1, x0, z, len) => ({
    from: { id: id0, shape: false },
    to: { id: id1, shape: false },
    x0, z0: z, sx: x0, sz: z,
    dx: 1, dz: 0, rx: 0, rz: 1,
    len, span: len, half: 7.0,
    axis: 'ave',
    lanes: [-3.5, 0, 3.5]
  });

  const scene = new Scene();
  // Two streets 3.2 km apart in Z (wholly inside cellX = 0) -> must land in 2 separate 450 m spatial chunks
  const network = {
    edges: [
      makeEdge(1, 2, 100, -1600, 160),
      makeEdge(3, 4, 100, 1600, 160)
    ],
    isRoadClear: () => true
  };

  const group = buildRoadPaint(scene, network);
  assert.equal(group.name, 'RoadMarkings');
  assert.equal(group.children.length, 2, 'distant blocks split into separate spatial chunks');

  const [c0, c1] = group.children;
  assert.equal(c0.material, sharedMat);
  assert.equal(c1.material, sharedMat);
  assert.equal(c0.renderOrder, -1);
  assert.equal(c1.renderOrder, -1);
  assert.equal(c0.receiveShadow, true);
  assert.equal(c0.userData.cullDistance, 1650);
  assert.equal(c0.userData.sharesPipelineWith, undefined, 'first chunk owns the pipeline');
  assert.equal(c1.userData.sharesPipelineWith, c0, 'subsequent chunks share first chunk pipeline');
  assert.ok(c0.geometry.index.isUint16, 'compact chunks use 16-bit index buffers');
  const paddedRadius = c0.geometry.boundingSphere.radius;
  c0.geometry.computeBoundingSphere();
  assert.equal(paddedRadius, c0.geometry.boundingSphere.radius + 16, 'bounds include screen-space widen padding');
  c0.geometry.boundingSphere.radius = paddedRadius;

  // Verify scene-culling hides distant road-paint chunks and keeps nearby ones visible
  setupSceneCulling(scene, [group], null);
  updateSceneCulling({ x: 180, y: 10, z: -1600 });
  assert.equal(c0.visible, true, 'nearby chunk stays visible');
  assert.equal(c1.visible, false, 'chunk 3.2 km away is distance-culled');

  updateSceneCulling({ x: 180, y: 10, z: 1600 });
  assert.equal(c0.visible, false);
  assert.equal(c1.visible, true);
});

test('createRoadPaintChunkBuilder subdivides long strips across cells with continuous dash phase and ramp height', () => {
  const builder = createRoadPaintChunkBuilder('ShoreHighwayMarkings', { cellSize: 450 });
  // 700 m sloped highway stripe from y=0.012 to y=7.012 with period=12, duty=0.25, phase=3.5
  builder.strip3D(0, 0.012, 0, 0, 7.012, 700, 0.15, { r: 1, g: 1, b: 1 }, 12, 0.25, 3.5, 1);
  const group = builder.build();
  assert.equal(group.children.length, 2, '700 m run spans two 450 m cells after 200 m subdivision');

  // Collect all 4-vertex quads in Z order and verify continuous u (paint.x) and y ramp
  const quads = [];
  for (const chunk of group.children) {
    const pos = chunk.geometry.attributes.position.array;
    const pnt = chunk.geometry.attributes.paint.array;
    assert.deepEqual([pnt[3], pnt[7], pnt[11], pnt[15]], [-1, 1, 1, -1]);
    for (let v = 0; v < pos.length / 3; v += 4) {
      quads.push({
        y0: pos[v * 3 + 1],
        z0: pos[v * 3 + 2],
        y1: pos[(v + 2) * 3 + 1],
        z1: pos[(v + 2) * 3 + 2],
        u0: pnt[v * 4],
        u1: pnt[(v + 2) * 4]
      });
    }
  }
  quads.sort((a, b) => a.z0 - b.z0);
  assert.equal(quads.length, 4, 'ceil(700 / 200) = 4 sub-quads');
  assert.ok(Math.abs(quads[0].u0 - 3.5) < 1e-5);
  assert.ok(Math.abs(quads[3].u1 - 703.5) < 1e-4);
  assert.ok(Math.abs(quads[3].y1 - 7.012) < 1e-4);
  for (let i = 1; i < quads.length; i++) {
    assert.ok(Math.abs(quads[i].z0 - quads[i - 1].z1) < 1e-4, 'seamless Z join');
    assert.ok(Math.abs(quads[i].y0 - quads[i - 1].y1) < 1e-4, 'seamless Y ramp');
    assert.ok(Math.abs(quads[i].u0 - quads[i - 1].u1) < 1e-4, 'continuous dash phase');
  }
});

test('an ordinary junction keeps its stop bar and has no zebra with no crossing asset', () => {
  const edge = { from: { id: 1 }, to: { id: 2 }, x0: 0, z0: 0, sx: 0, sz: 0,
    dx: 1, dz: 0, rx: 0, rz: 1, len: 20, span: 20, half: 3, lanes: [0] };
  const painted = [];
  const builder = {
    strip3D(x, ay, z, bx, by, bz, width, color, period) { painted.push({ x, width, period }); },
    build: () => new Group()
  };
  buildRoadPaint(new Scene(), { edges: [edge] }, builder);
  assert.deepEqual(painted.map(p => p.period), [1]);
  assert.equal(painted[0].width, 0.45);
  assert.equal(painted[0].x, edge.len - 0.35);
});

test('unsignalized Ede intersections omit synthetic stop bars while signalized ones keep them', () => {
  const makeEdge = (signal) => ({
    from: { id: 1, signal: false }, to: { id: 2, signal },
    x0: 0, z0: 0, sx: 0, sz: 0, dx: 1, dz: 0, rx: 0, rz: 1,
    len: 20, span: 20, half: 3, lanes: [0], wayId: 'w144959104',
    laneDefinition: { lanes: [{ offset: 0, width: 3.0 }], centers: [], bikes: [], markings: true }
  });
  const run = (edge) => {
    const painted = [];
    buildRoadPaint(new Scene(), { paintEdges: [edge] }, {
      strip3D(x, ay, z, bx, by, bz, width) { painted.push(width); },
      build: () => new Group()
    });
    return painted.filter(w => w === 0.45).length;
  };
  assert.equal(run(makeEdge(false)), 0, 'unsignalized Ede node has no synthetic stop bar');
  assert.equal(run(makeEdge(true)), 1, 'signalized Ede node keeps its stop bar');
  // Fork node tagged as signalized without a crossing arm gets no mid-road stop bar
  const forkIn = makeEdge(true);
  const forkOut = { ...makeEdge(false), from: forkIn.to, to: { id: 3, signal: false }, dx: 0.99, dz: 0.14, rx: -0.14, rz: 0.99, wayId: 'w2' };
  const forkStrips = [];
  buildRoadPaint(new Scene(), { paintEdges: [forkIn, forkOut] }, {
    strip3D(x, ay, z, bx, by, bz, width) { forkStrips.push(width); },
    build: () => new Group()
  });
  assert.equal(forkStrips.filter(w => w === 0.45).length, 0, 'fork/merge node without a crossing arm gets no stop bar');
  // Short internal connector between two signalized nodes gets no stop bar
  const median = { ...makeEdge(true), from: { id: 1, signal: true }, len: 6, span: 10 };
  assert.equal(run(median), 0, 'short internal median connector between signalized nodes gets no stop bar');
});

test('createRoadPaintMaterial caches one material, gates dry/distant noise, and fades smoothly before cull distance', () => {
  const source = readFileSync(join(__dirname, '../js/tsl-materials.js'), 'utf8');
  const sliceBetween = (a, b) => {
    const s = source.indexOf(a);
    const e = source.indexOf(b, s);
    assert.ok(s >= 0 && e > s, `slice ${a}..${b}`);
    return source.slice(s, e);
  };

  const helpers =
    sliceBetween('const wetFilm = ', '\n\n') + '\n' +
    sliceBetween('const hash2D = Fn(', 'const filteredPulse = Fn(') + '\n' +
    sliceBetween('function roadPuddleField(', 'let asphaltTile;');
  const roadPaintMatSrc = sliceBetween('let _roadPaintMaterial = null;', '/**\n * NYC Concrete Sidewalk');

  const env = {
    posWorld: [0, 0.012, 0],
    camPos: [0, 4, 20],
    wetness: 0,
    puddles: 0,
    noiseCalls: 0,
    paintAcross: 0,
    acrossFootprint: 0.2
  };

  const arr = (v) => (v instanceof TNode ? v.eval() : typeof v === 'number' ? [v] : v);
  const broadcast = (a, b, fn) => {
    const va = arr(a), vb = arr(b), n = Math.max(va.length, vb.length);
    return Array.from({ length: n }, (_, i) => fn(va[i % va.length], vb[i % vb.length]));
  };
  const smoothstepScalar = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  class TNode {
    constructor(fn) { this._fn = typeof fn === 'function' ? fn : () => fn; }
    eval() { return this._fn(); }
    get x() { return new TNode(() => [this.eval()[0]]); }
    get y() { return new TNode(() => [this.eval()[1]]); }
    get z() { return new TNode(() => [this.eval()[2]]); }
    get w() { return new TNode(() => [this.eval()[3]]); }
    get xy() { return new TNode(() => this.eval().slice(0, 2)); }
    get xz() { return new TNode(() => { const v = this.eval(); return [v[0], v[2]]; }); }
    add(b) { return new TNode(() => broadcast(this, b, (x, y) => x + y)); }
    sub(b) { return new TNode(() => broadcast(this, b, (x, y) => x - y)); }
    mul(b) { return new TNode(() => broadcast(this, b, (x, y) => x * y)); }
    div(b) { return new TNode(() => broadcast(this, b, (x, y) => x / y)); }
    negate() { return this.mul(-1); }
    max(b) { return new TNode(() => broadcast(this, b, Math.max)); }
    greaterThan(b) { return new TNode(() => broadcast(this, b, (x, y) => (x > y ? 1 : 0))); }
    toVar() {
      let slot = this.eval().slice();
      const v = new TNode(() => slot);
      v.assign = (rhs) => { slot = arr(rhs).slice(); };
      return v;
    }
  }
  const wrap = (v) => (v instanceof TNode ? v : new TNode(Array.isArray(v) ? v : [v]));
  const unary = (fn) => (a) => new TNode(() => arr(a).map(fn));

  const sandbox = {
    EDE_DATA: null,
    Math,
    THREE: { MeshStandardNodeMaterial: class { constructor(o) { Object.assign(this, o); } } },
    _transparentEffectMRT: {},
    canyonSkyAONode: () => wrap([1]),
    cityUniforms: {
      uRoadWetness: new TNode(() => [env.wetness]),
      uRoadPuddles: new TNode(() => [env.puddles]),
    },
    positionGeometry: wrap([0, 0.012, 0]),
    positionWorld: new TNode(() => env.posWorld),
    cameraPosition: new TNode(() => env.camPos),
    cameraProjectionMatrix: { mul: (v) => v },
    cameraViewMatrix: { mul: (v) => v },
    screenSize: wrap([1920, 1080]),
    attribute: (name) => (name === 'paint' ? new TNode(() => [3.0, 12.0, 1.0, env.paintAcross]) : wrap([0.065, 0.0])),
    varying: (v) => v,
    Fn: (builder) => (...args) => new TNode(() => {
      if (builder.toString().includes('pv = vec2(p)')) env.noiseCalls++;
      return arr(args.length ? builder(args) : builder());
    }),
    If: (cond, body) => { if (arr(cond)[0] > 0) body(); return { ElseIf() { return this; }, Else() { return this; } }; },
    float: wrap,
    vec2: (...args) => new TNode(() => args.flatMap(arr).slice(0, 2)),
    vec3: (...args) => new TNode(() => { const f = args.flatMap(arr); return f.length === 1 ? [f[0], f[0], f[0]] : f.slice(0, 3); }),
    vec4: (...args) => new TNode(() => args.flatMap(arr).slice(0, 4)),
    sin: unary(Math.sin),
    abs: unary(Math.abs),
    floor: unary(Math.floor),
    fract: unary((x) => x - Math.floor(x)),
    min: (a, b) => new TNode(() => broadcast(a, b, Math.min)),
    max: (a, b) => new TNode(() => broadcast(a, b, Math.max)),
    clamp: (v, lo, hi) => new TNode(() => broadcast(broadcast(v, lo, Math.max), hi, Math.min)),
    mix: (a, b, t) => new TNode(() => {
      const va = arr(a), vb = arr(b), vt = arr(t), n = Math.max(va.length, vb.length);
      return Array.from({ length: n }, (_, i) => va[i % va.length] * (1 - vt[i % vt.length]) + vb[i % vb.length] * vt[i % vt.length]);
    }),
    step: (e, x) => new TNode(() => broadcast(e, x, (a, b) => (b < a ? 0 : 1))),
    smoothstep: (e0, e1, x) => new TNode(() => {
      const v0 = arr(e0), v1 = arr(e1), vx = arr(x), n = Math.max(v0.length, v1.length, vx.length);
      return Array.from({ length: n }, (_, i) => smoothstepScalar(v0[i % v0.length], v1[i % v1.length], vx[i % vx.length]));
    }),
    dot: (a, b) => new TNode(() => { const va = arr(a), vb = arr(b); return [va.reduce((s, x, i) => s + x * vb[i], 0)]; }),
    length: (v) => new TNode(() => [Math.hypot(...arr(v))]),
    fwidth: (v) => new TNode(() => [arr(v)[0] === 0.25 ? 0.01 : env.acrossFootprint])
  };

  const { createRoadPaintMaterial, roadWetMasks } = vm.runInNewContext(
    `${helpers}\n${roadPaintMatSrc}\n({ createRoadPaintMaterial, roadWetMasks });`, sandbox);
  const m1 = createRoadPaintMaterial();
  const m2 = createRoadPaintMaterial();
  assert.equal(m1, m2, 'createRoadPaintMaterial returns a single cached material instance');
  assert.equal(m1.mrtNode, undefined, 'Fast paint only writes the color attachment');
  const ssrPaint = createRoadPaintMaterial(true);
  assert.equal(ssrPaint.mrtNode, sandbox._transparentEffectMRT);
  assert.equal(createRoadPaintMaterial(true), ssrPaint);

  env.camPos = [0, 8, 120];
  env.noiseCalls = 0;
  const opMid = m1.opacityNode.eval()[0];
  const colDry = m1.colorNode.eval();
  assert.equal(env.noiseCalls, 0, 'skips both wear noise (>70 m) and puddle noise (dry midday)');
  assert.ok(opMid > 0, 'visible at 120 m');
  const acrossStep = env.acrossFootprint / (m1.positionNode.eval()[0] + 0.065);
  env.paintAcross = acrossStep / 2;
  const edgePixel = m1.opacityNode.eval()[0];
  env.paintAcross = -acrossStep / 2;
  assert.ok(Math.abs(edgePixel + m1.opacityNode.eval()[0] - opMid) < 1e-10,
    'shifting a subpixel stripe to a pixel boundary preserves total coverage');
  env.paintAcross = 0;
  assert.deepEqual(colDry, [1, 1, 1]);
  assert.deepEqual(roadWetMasks(wrap(0.95)).eval(), [0, 0, 0]);

  env.wetness = 0.73;
  const dampColor = m1.colorNode.eval()[0];
  assert.ok(dampColor < 1 && m1.roughnessNode.eval()[0] < 0.62);
  assert.equal(env.noiseCalls, 0, 'drying paint still skips the puddle field');
  const drying = roadWetMasks(wrap(0.95)).eval();
  assert.ok(drying[0] > 0 && drying[1] === 0 && drying[2] > 0);
  env.puddles = 0.8;
  const raining = roadWetMasks(wrap(0.95)).eval();
  assert.deepEqual(raining, [drying[0], 0.8 * 0.55, drying[2]]);
  env.wetness = 0.45;
  const wetRoad = roadWetMasks(wrap(0.60)).eval();
  assert.equal(wetRoad[1], 0, 'standing water is limited to low spots');
  assert.ok(wetRoad[2] > 0.7, 'the film is visible away from puddles in moderate rain');

  // Smoothly fades to 0 by the 1,650 m chunk cull distance
  env.camPos = [0, 40, 1660];
  assert.equal(m1.opacityNode.eval()[0], 0, 'fades cleanly to zero before chunk cull distance');
});
