const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');

const vendor = pathToFileURL(join(__dirname, '../vendor/three/'));
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'three' || name === 'three/webgpu') name = new URL('build/three.webgpu.js', vendor).href;
    if (name === 'three/tsl') name = new URL('build/three.tsl.js', vendor).href;
    if (name.startsWith('three/addons/')) name = new URL(name.replace('three/addons/', 'examples/jsm/'), vendor).href;
    return next(name, context);
  },
});
test.after(() => hooks.deregister());

async function harness(t) {
  const three = await import('../vendor/three/build/three.webgpu.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const rigs = await import('../js/ede-wildlife-rigs.js');
  // Parse the real GLBs with the game's loader. Only browser image decoding
  // and transport are substituted in Node.
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async blob => ({ size: blob.size });
  t.after(() => {
    delete globalThis.createImageBitmap;
    delete globalThis.self;
  });
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function(url) {
    const bytes = readFileSync(new URL(url));
    return this.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  });
  return { ...rigs, three };
}

test('every checklist animal has working skin weights and animated vertices at game scale', async t => {
  const { three, loadWildlifeRig, disposeWildlifeAnimal } = await harness(t);
  const { WILDLIFE_GUIDE } = await import('../js/ede-wildlife-activity.js');
  const names = new Set();
  for (const kind of Object.keys(WILDLIFE_GUIDE)) {
    for (let i = 0; i < (kind === 'gadwall' ? 2 : 1); i++) {
      const animal = { group: new three.Group() };
      await loadWildlifeRig(animal, kind, i);
      assert.ok(animal.rig, kind);
      let body;
      animal.group.traverse(mesh => {
        if (!mesh.isSkinnedMesh || mesh.name === 'Antlers') return;
        body = mesh;
        const { position, skinWeight, skinIndex, color, uv } = mesh.geometry.attributes;
        assert.ok(color && skinWeight.count === position.count && mesh.skeleton.bones.length >= 4, kind);
        assert.ok(uv.count === position.count && uv.array.every(Number.isFinite), kind);
        assert.ok(mesh.material.map.image.size > 0, kind);
        assert.ok(skinIndex.array.every(j => j < mesh.skeleton.bones.length), kind);
        const weights = new three.Vector4();
        for (let j = 0; j < position.count; j++) {
          weights.fromBufferAttribute(skinWeight, j);
          assert.ok(Math.abs(weights.manhattanLength() - 1) < .001, kind);
        }
      });
      assert.ok(body && !names.has(body.name), kind);
      names.add(body.name);
      function vertices(phase) {
        animal.rig.sample(phase);
        animal.group.updateMatrixWorld(true);
        const box = new three.Box3();
        const points = [];
        for (let j = 0; j < body.geometry.attributes.position.count; j++) {
          const point = body.getVertexPosition(j, new three.Vector3());
          box.expandByPoint(point);
          points.push(point);
        }
        const size = box.getSize(new three.Vector3()).length();
        assert.ok(size > .03 && size < 4, kind);
        return points;
      }
      const start = vertices(.08), moved = vertices(.32);
      assert.ok(start.some((v, j) => v.distanceTo(moved[j]) > .0001), kind);
      if (['red-deer', 'roe-deer', 'wild-boar', 'fox', 'badger', 'wolf'].includes(kind)) {
        assert.ok(animal.group.getObjectByName(kind).userData.strideLength > 0);
        animal.rig.walk(.25, kind === 'roe-deer' ? 1 : 0);
        animal.group.updateMatrixWorld(true);
        assert.ok(body.skeleton.bones.every(b => b.matrixWorld.elements.every(Number.isFinite)));
      }
      if (kind === 'red-deer') {
        const rack = animal.group.getObjectByName('Antlers');
        animal.rig.walk(.2, 0, false);
        assert.equal(rack.visible, false);
        animal.rig.walk(.3, 0, true);
        assert.equal(rack.visible, true);
      }
      disposeWildlifeAnimal(animal);
    }
  }
  assert.equal(names.size, 31);
});

test('all four planted feet hold still in world space before toe-off', async t => {
  const { three, loadWildlifeRig } = await harness(t);
  for (const kind of ['fox', 'wolf', 'badger', 'red-deer', 'roe-deer', 'wild-boar']) {
    const group = new three.Group(), animal = { group };
    await loadWildlifeRig(animal, kind);
    const { strideLength, stanceFraction, hindLead } = group.getObjectByName(kind).userData;
    const skin = group.getObjectByName(kind + '-skin');
    const indices = skin.geometry.attributes.skinIndex;
    for (const leg of ['HindR', 'HindL', 'ForeR', 'ForeL']) {
      const bone = group.getObjectByName('Foot' + leg);
      const offset = (leg.startsWith('Hind') ? hindLead : 0) + (leg.endsWith('L') ? .5 : 0);
      const vertices = [];
      for (let i = 0; i < indices.count; i++) {
        if (skin.skeleton.bones[indices.getX(i)] === bone) vertices.push(i);
      }
      const point = new three.Vector3();
      let plant, highest = 0;
      for (let frame = 0; frame < 60; frame++) {
        const phase = frame / 60;
        const distance = (1 + phase - offset) * strideLength;
        group.position.z = distance;
        animal.rig.walk(distance);
        group.updateMatrixWorld(true);
        let sole = Infinity;
        for (const i of vertices) sole = Math.min(sole, skin.getVertexPosition(i, point).applyMatrix4(skin.matrixWorld).y);
        assert.ok(sole > -.002, kind + leg);
        if (phase < stanceFraction - .09) {
          const foot = bone.getWorldPosition(point);
          plant ??= foot.clone();
          assert.ok(foot.distanceTo(plant) < .002 && sole < .002, kind + leg);
        }
        highest = Math.max(highest, sole);
      }
      assert.ok(highest > .025, kind + leg);
    }
  }
});

test('the forefeet land before the hind feet during a bound', async t => {
  const { three, loadWildlifeRig } = await harness(t);
  for (const kind of ['red-squirrel', 'pine-marten', 'brown-hare']) {
    const group = new three.Group(), animal = { group };
    await loadWildlifeRig(animal, kind);
    const height = (phase, leg) => {
      animal.rig.sample(phase);
      group.updateMatrixWorld(true);
      return group.getObjectByName('Paw' + leg + 'R').getWorldPosition(new three.Vector3()).y;
    };
    assert.ok(height(.5, 'Front') < height(.5, 'Back'), kind);
    assert.ok(height(.75, 'Back') < height(.75, 'Front'), kind);
    assert.ok(height(.07, 'Front') > height(.5, 'Front') + .02, kind);
  }
});

test('the extended downstroke is wider than recovery and the primary tips lag the wrist', async t => {
  const { three, loadWildlifeRig } = await harness(t);
  for (const kind of ['buzzard', 'peregrine', 'kestrel', 'nightjar', 'skylark']) {
    const group = new three.Group(), animal = { group };
    await loadWildlifeRig(animal, kind);
    const skin = group.getObjectByName(kind + '-skin');
    const tip = group.getObjectByName('PrimariesL');
    function stroke(phase) {
      animal.rig.sample(phase);
      group.updateMatrixWorld(true);
      skin.computeBoundingBox();
      const wrist = group.getObjectByName('WristL').getWorldPosition(new three.Vector3());
      const hand = tip.getWorldPosition(new three.Vector3());
      return { span: skin.boundingBox.getSize(new three.Vector3()).x, flex: hand.y - wrist.y };
    }
    const down = stroke(.25), up = stroke(.72);
    assert.ok(down.span > up.span * 1.08, kind);
    assert.ok(down.flex > 0 && up.flex < 0, kind);
    const angleAt = seconds => {
      animal.rig.fly(seconds);
      return tip.quaternion.clone();
    };
    const glide = angleAt(4.6);
    angleAt(.38);
    assert.ok(glide.angleTo(angleAt(4.6)) < .001, kind);
  }
});

test('contact shadows follow the slope while the animal jumps or pecks', async t => {
  const { three, loadWildlifeRig } = await harness(t);
  const { createForestAnimal } = await import('../js/ede-wildlife-encounters.js');
  const height = (x, z) => 3 + .08 * x - .12 * z;
  for (const [kind, lift] of [['green-woodpecker', 0], ['brown-hare', .045], ['new-forest-pony', .12]]) {
    const animal = createForestAnimal(kind, 1);
    await loadWildlifeRig(animal, kind);
    const shade = animal.group.getObjectByName('Contact shadow');
    for (const t of [.18, .64, 1.31]) {
      animal.pose(t, { x: 5, z: 8 }, height);
      animal.rig.ground(height);
      animal.group.updateMatrixWorld(true);
      for (const [x, z] of [[0, 0], [1, 0], [0, -1]]) {
        const p = shade.localToWorld(new three.Vector3(x, 0, z));
        assert.ok(Math.abs(p.y - height(p.x, p.z) - lift - .004) < .002, kind);
      }
    }
  }
});

test('animated bills reach the bark and soil at the peak of each peck', async t => {
  const { three, loadWildlifeRig } = await harness(t);
  const { createForestAnimal } = await import('../js/ede-wildlife-encounters.js');
  for (const [kind, rate] of [['green-woodpecker', 1.46], ['black-woodpecker', 3.6]]) {
    const animal = createForestAnimal(kind, 0);
    await loadWildlifeRig(animal, kind);
    const mesh = animal.group.getObjectByName(kind + '-skin');
    const point = new three.Vector3();
    const distance = phase => {
      animal.pose(phase / rate, { x: 0, z: 0 }, () => 0);
      animal.group.updateMatrixWorld(true);
      let closest = Infinity;
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        if (mesh.skeleton.bones[mesh.geometry.attributes.skinIndex.getX(i)].name !== 'Head') continue;
        const { x, y, z } = mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
        const trunkRadius = .185 - .094 * (y + .46) / 5.46;
        closest = Math.min(closest, animal.perched ? Math.hypot(x, z) - trunkRadius : y);
      }
      return closest;
    };
    assert.ok(distance(0) > .05, kind);
    assert.ok(Math.abs(distance(.25)) < .01, kind);
  }
});

test('the kingfisher spreads its wings and the grazers raise their heads independently', async t => {
  const { three, loadWildlifeRig } = await harness(t);
  const { createForestAnimal } = await import('../js/ede-wildlife-encounters.js');
  const bird = createForestAnimal('kingfisher', 0);
  await loadWildlifeRig(bird, 'kingfisher');
  const skin = bird.group.getObjectByName('kingfisher-skin');
  assert.equal(bird.rig.ground, undefined);
  function span(phase) {
    bird.rig.sample(phase);
    bird.group.updateMatrixWorld(true);
    skin.computeBoundingBox();
    return skin.boundingBox.getSize(new three.Vector3()).x;
  }
  assert.ok(span(.4) > 2 * span(0) && span(.5) < .08);
  for (const id of ['new-forest-pony', 'sayaguesa']) {
    const herd = await Promise.all([0, 1].map(async index => {
      const animal = createForestAnimal(id, index);
      await loadWildlifeRig(animal, id, index);
      animal.pose(.9, { x: 0, z: 0 }, () => 0);
      return animal;
    }));
    const heads = herd.map(({ group }) => group.getObjectByName('Head'));
    assert.notEqual(heads[0], heads[1]);
    const heights = heads.map(head => head.getWorldPosition(new three.Vector3()).y);
    assert.ok(heights[1] - heights[0] > .45);
    const jaw = herd[0].group.getObjectByName('Jaw'), start = jaw.quaternion.clone();
    herd[0].rig.sample(.05);
    assert.ok(jaw.quaternion.angleTo(start) > .01);
  }
});

test('one sighting can disappear while another uses the same asset and the perch remains intact', async t => {
  const { three, loadWildlifeRig, disposeWildlifeAnimal } = await harness(t);
  const bird = { group: new three.Group(), perched: new three.Group() };
  const branch = new three.Group();
  bird.group.add(branch, bird.perched);
  await loadWildlifeRig(bird, 'stonechat');
  assert.equal(branch.parent, bird.group);
  assert.ok(bird.perched.getObjectByName('Head').isBone);
  const pair = [{ group: new three.Group() }, { group: new three.Group() }];
  const loading = pair.map(animal => loadWildlifeRig(animal, 'butterfly'));
  disposeWildlifeAnimal(pair[0]);
  await Promise.all(loading);
  assert.equal(pair[0].group.children.length, 0);
  assert.ok(pair[1].rig);
});

test('a transient network failure at a busy pond can recover the animated skin', async t => {
  const { three, loadWildlifeRig } = await harness(t);
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const request = GLTFLoader.prototype.loadAsync.mock;
  request.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
  const animal = { group: new three.Group() };
  await loadWildlifeRig(animal, 'gadwall', 1);
  assert.equal(request.callCount(), 2);
  assert.ok(animal.group.getObjectByName('gadwall-female-skin')?.isSkinnedMesh);
});

test('a failed asset request retains the immediate animal and its spotting target', async t => {
  const { three, loadWildlifeRig } = await harness(t);
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  GLTFLoader.prototype.loadAsync.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
  const warning = t.mock.method(console, 'warn', () => {});
  const group = new three.Group(), original = new three.Mesh();
  group.add(original);
  const target = { species: 'fox', position: group.position };
  const animal = { group, target };
  await loadWildlifeRig(animal, 'fox');
  assert.equal(warning.mock.callCount(), 1);
  assert.equal(animal.rig, undefined);
  assert.equal(original.parent, group);
  assert.equal(animal.target, target);
});
