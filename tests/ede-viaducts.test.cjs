const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');

test('Ede viaduct clearance with the shipped structures and barriers', async t => {
  // Resolve the game's import map without a browser or a WebGPU device.
  const vendor = pathToFileURL(join(__dirname, '../vendor/three/'));
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === 'three' || name === 'three/webgpu') name = new URL('build/three.webgpu.js', vendor).href;
      if (name === 'three/tsl') name = new URL('build/three.tsl.js', vendor).href;
      if (name.startsWith('three/addons/')) name = new URL(name.replace('three/addons/', 'examples/jsm/'), vendor).href;
      return next(name, context);
    }
  });
  t.after(() => hooks.deregister());
  t.mock.method(globalThis, 'fetch', async url => new Response(readFileSync(url)));
  const THREE = await import('three/webgpu');
  const terrain = await import('../js/terrain.js');
  const grade = await import('../js/ede-grade.js');
  const { buildEdeBgtWorld } = await import('../js/ede-bgt-world.js');
  const { buildEdeGradeWorld } = await import('../js/ede-grade-world.js');
  const { loadEdeDetail, buildEdeDetail } = await import('../js/ede-detail.js');
  const { ThirdPersonControllerManager } = await import('../js/controllers.js');
  const town = await terrain.loadTerrain({ expanded: true });
  const { sites } = await grade.loadEdeGrade();
  const scene = new THREE.Scene();
  const structures = await buildEdeBgtWorld(scene, grade.structureGradeAt);
  const roads = buildEdeGradeWorld(scene, structures.bridgeFootprints);
  const { features } = await loadEdeDetail({ directional: false });
  const barriers = buildEdeDetail(scene, features.filter(f => f.collidable && ['guardrail', 'fence',
    'balustrade', 'bollard', 'noiseBarrier'].includes(f.type)), { deckProfiles: structures.deckProfiles });
  assert.ok(barriers.colliders.length > 0);
  const controller = Object.create(ThirdPersonControllerManager.prototype);
  controller.colliders = [...structures.colliders, ...roads.colliders, ...barriers.colliders];

  await t.test('road and excavation sections remain convex at portal and span boundaries', () => {
    for (const site of sites) {
      const excavation = site.kind === 'underpass' ? grade.underpassExcavation(site) : site.excavation;
      for (const profile of site.profiles.concat(excavation ?? [])) {
        for (const { a, b } of grade.gradeSections(profile)) {
          // Both terrain clippers use the intersection of four inward half-planes.
          const ring = [a.left, a.right, b.right, b.left];
          for (let i = 0; i < 4; i++) {
            const u = ring[i], v = ring[(i + 1) % 4], w = ring[(i + 2) % 4];
            assert.ok((v.x - u.x) * (w.z - v.z) < (v.z - u.z) * (w.x - v.x),
              `${profile.id} folds at ${a.distance} m`);
          }
        }
      }
    }
  });

  await t.test('the car can follow the lower surface in both directions and off centre', () => {
    const car = { type: 'car', speed: 10 };
    controller.activeMode = 'car';
    controller.entities = { car };
    const profiles = sites.filter(s => s.kind === 'underpass').flatMap(s => s.profiles)
      .filter(p => p.modes.includes('motor'));
    assert.ok(profiles.length >= 46);
    for (const profile of profiles) {
      const sections = grade.gradeSections(profile, 0.7);
      const offset = Math.min(2, profile.width * 0.2);
      for (const path of [sections, [...sections].reverse()]) for (const side of [-offset, 0, offset]) {
        let y;
        for (const { a, b } of path) {
          car.heading = Math.atan2(b.x - a.x, b.z - a.z) + (path === sections ? 0 : Math.PI);
          const x = a.x - side * Math.cos(car.heading), z = a.z + side * Math.sin(car.heading);
          y = controller.getGroundHeight(x, z, 'car', y ?? a.y, car.heading);
          car.position = { x, y, z };
          controller.resolveHorizontalCollision(car.position, 1.35, car, car, 0);
          assert.ok(Math.abs(y - a.y) < 0.6 && Math.hypot(car.position.x - x, car.position.z - z) < 0.001,
            `${profile.id} blocked or changed level at ${x}, ${z}`);
        }
      }
    }
  });

  await t.test('the rail openings have a continuous floor and no internal walls', async () => {
    const { buildTerrainGeometry } = await import('../js/ede-landscape-geometry.js');
    const bytes = readFileSync(join(__dirname, '../assets/ede-terrain-tiles/250_2750_2750.bin'));
    const tile = buildTerrainGeometry(Uint8Array.from(bytes).buffer, {
      bounds: [2750, 2750, 3000, 3000], skirts: [3, 3, 3, 3],
      gradeCuts: grade.expansionGradeCuts({ minX: 2750, minZ: 2750, maxX: 3000, maxZ: 3000 }),
    }, town, terrain.getExpansionTerrain().field, terrain.expansionSeamOffset);
    const meshes = [...roads.group.children, ...structures.group.children,
      new THREE.Mesh(tile, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))].filter(m => m.isMesh);
    const ray = new THREE.Raycaster();
    const path = sites.find(s => s.id === 'a12-hartogsweg').profiles[0];
    for (const { a, b } of grade.gradeSections(path, 1)) {
      ray.set(new THREE.Vector3(a.x, a.y + 1.6, a.z), new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize());
      ray.far = b.distance - a.distance;
      assert.equal(ray.intersectObjects(meshes, false).length, 0, `blocked path at ${a.x}, ${a.z}`);
    }
    for (const [site, origin] of [['a30-rail-bridge', -3722], ['a12-spoorviaduct', 2928]]) {
      const { excavation } = sites.find(s => s.id === site);
      for (const { a, b } of grade.gradeSections(excavation, 2)) {
        if (Math.abs(a.x - origin) > 48) continue;
        const across = new THREE.Vector3(a.z - b.z, 0, b.x - a.x).normalize();
        for (const lift of [0.25, 2, 5.5]) {
          ray.set(new THREE.Vector3(a.x, a.y + lift, a.z).addScaledVector(across, -4), across);
          ray.far = 8;
          assert.equal(ray.intersectObjects(meshes, false).length, 0, `wall across ${site} at ${a.x}, ${a.z}`);
        }
        ray.set(new THREE.Vector3(a.x, a.y + 6, a.z), new THREE.Vector3(0, -1, 0));
        const [floor] = ray.intersectObjects(meshes, false);
        assert.ok(floor && Math.abs(floor.point.y - a.y) < 0.05, `rail bed at ${a.x}, ${a.z}`);
      }
    }
  });
});
