import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();

function release(root) {
  root.traverse(part => {
    part.geometry?.dispose();
    part.skeleton?.dispose();
    const texture = part.material?.map;
    texture?.image?.close?.();
    texture?.dispose();
    part.material?.dispose();
  });
}

export function disposeWildlifeAnimal(animal) {
  animal.disposed = true;
  animal.group.removeFromParent();
  release(animal.group);
}

// Express a turn about a model axis in the joint's bind frame. This lets
// sightings blend a grazing or folded-wing pose with the authored motion.
function turn(scene, name, axis, radians) {
  const bone = scene.getObjectByName(name);
  axis.applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert());
  const delta = new THREE.Quaternion();
  const animated = bone.quaternion.clone();
  return {
    reset() { bone.quaternion.copy(animated); },
    apply(amount) {
      animated.copy(bone.quaternion);
      bone.quaternion.multiply(delta.setFromAxisAngle(axis, radians * amount));
    },
  };
}

// Half-width and length of the diffuse shadow under the body, in metres.
// The pasture and the hare's verge have an extra surface above the terrain.
const footprints = {
  fox: [.22, .49], badger: [.25, .48], 'roe-deer': [.29, .62], 'red-deer': [.43, .94],
  wolf: [.34, .69], 'wild-boar': [.36, .8], 'new-forest-pony': [.61, 1.14, .12],
  sayaguesa: [.67, 1.27, .12], 'brown-hare': [.173, .34, .045],
  'green-woodpecker': [.076, .15], 'sand-lizard': [.03, .092],
};

function contactShadow(host, [width, length, lift = 0], walker) {
  const geometry = new THREE.PlaneGeometry(2, 2, 10, 10).rotateX(-Math.PI / 2);
  const position = geometry.attributes.position;
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    const r2 = position.getX(i) ** 2 + position.getZ(i) ** 2;
    colors.push(.016, .012, .008, .38 * Math.max(0, 1 - r2) ** 2);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  const shade = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true,
    polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }));
  shade.name = 'Contact shadow';
  shade.scale.set(width, 1, length);
  shade.visible = false;
  host.add(shade);
  return heightAt => {
    // Sample the local slope along the animal's axes. Keep the patch on
    // the ground when the hare jumps or the woodpecker pitches forward.
    const { x, y, z } = host.position;
    const radius = length * host.scale.x;
    const dx = Math.cos(host.rotation.y) * radius, dz = Math.sin(host.rotation.y) * radius;
    const across = heightAt(x + dx, z - dz) - heightAt(x - dx, z + dz);
    const along = heightAt(x + dz, z + dx) - heightAt(x - dz, z - dx);
    shade.visible = true;
    shade.rotation.set(-host.rotation.x, 0, 0);
    shade.position.set(0, (heightAt(x, z) + lift + .004 - y) / host.scale.y, 0).applyQuaternion(shade.quaternion);
    const pitch = -Math.atan2(along, 2 * radius), bank = Math.atan2(across, 2 * radius);
    shade.rotateX(pitch);
    shade.rotateZ(bank);
    if (walker) walker.rotation.set(THREE.MathUtils.clamp(pitch, -.3, .3), 0,
      THREE.MathUtils.clamp(bank, -.22, .22));
  };
}

// Mean wingbeats per second, cadence variation and modulation frequency.
const beats = {
  buzzard: [2.8, .14, 2.4], peregrine: [4.25, .16, 2.1], kestrel: [5.65, .21, 2.9],
  skylark: [9, .27, 4.1], nightjar: [5.8, .22, 3.2],
};

function animator({ scene, animations }, kind) {
  const mixer = new THREE.AnimationMixer(scene);
  const clip = animations[0];
  const action = mixer.clipAction(clip).play();
  const stride = scene.getObjectByName(kind)?.userData.strideLength;
  const antlers = scene.getObjectByName('Antlers');
  const turns = [], glide = [];
  if (kind === 'roe-deer') {
    turns.push(turn(scene, 'Neck', new THREE.Vector3(1, 0, 0), 1.86),
      turn(scene, 'Head', new THREE.Vector3(1, 0, 0), -.38));
  } else if (kind === 'nightjar') {
    for (const [side, sign] of [['L', 1], ['R', -1]]) {
      turns.push(turn(scene, 'Wing' + side, new THREE.Vector3(0, 1, 0), sign * 1.27),
        turn(scene, 'Wrist' + side, new THREE.Vector3(0, 1, 0), sign * .47));
    }
  }
  if (kind === 'buzzard' || kind === 'peregrine') {
    const soar = kind === 'buzzard';
    for (const [side, sign] of [['L', 1], ['R', -1]]) {
      glide.push(turn(scene, 'Wing' + side, new THREE.Vector3(0, 0, 1), sign * (soar ? .17 : .066)),
        turn(scene, 'Wrist' + side, new THREE.Vector3(0, 0, 1), -sign * (soar ? .13 : .09)),
        turn(scene, 'Primaries' + side, new THREE.Vector3(0, 1, 0), sign * (soar ? .072 : .28)));
    }
    glide.push(turn(scene, 'Head', new THREE.Vector3(1, 0, 0), .106));
  }
  scene.traverse(part => {
    if (!part.isSkinnedMesh) return;
    part.castShadow = part.receiveShadow = true;
    // The encounter already has a distance gate. A bind-pose sphere can
    // otherwise incorrectly cull moving wing tips in the binocular view.
    part.frustumCulled = false;
  });
  return {
    stride,
    walk(metres, graze = 0, hasAntlers = true) {
      this.sample(metres / stride, 1, graze, hasAntlers);
    },
    fly(seconds, spread = 1) {
      const [rate, variation, frequency] = beats[kind];
      // Modulate phase rather than multiplying time by a varying speed.
      const cycles = seconds * rate + variation * Math.sin(seconds * frequency);
      let effort;
      if (glide.length) {
        const pulse = Math.sin(seconds * (kind === 'buzzard' ? .86 : 1.33) + .43 * Math.sin(seconds * .57));
        effort = THREE.MathUtils.smoothstep(pulse, .25, .86);
      } else {
        effort = .91 + .088 * Math.sin(seconds * 2.19);
      }
      this.sample(cycles, spread * effort, 1 - spread, true, (1 - effort) * (.93 + .14 * Math.sin(seconds * 1.4)));
    },
    sample(cycles, weight = 1, pose = 0, hasAntlers = true, soaring = 0) {
      if (antlers) antlers.visible = hasAntlers;
      for (const joint of turns) joint.reset();
      for (const joint of glide) joint.reset();
      action.setEffectiveWeight(weight);
      mixer.setTime((cycles % 1) * clip.duration);
      for (const joint of turns) joint.apply(pose);
      for (const joint of glide) joint.apply(soaring);
    },
  };
}

// A live animal owns its skeleton and mixer, including both butterflies.
// Keep the immediate procedural mesh if the file is unavailable.
export async function loadWildlifeRig(animal, kind, index = 0) {
  const id = kind === 'gadwall' && index ? 'gadwall-female' : kind;
  let gltf;
  try {
    const url = new URL(`../assets/ede-wildlife/${id}.glb?v=20261231-motion`, import.meta.url);
    try {
      gltf = await loader.loadAsync(url.href);
    } catch (error) {
      // Fetch can lose a connection when many tiles and wildlife arrive
      // together. Retry once while this encounter is still active.
      if (animal.disposed || !(error instanceof TypeError) || !/fetch|network|load failed/i.test(error.message)) throw error;
      await new Promise(resolve => setTimeout(resolve, 750));
      if (animal.disposed) return;
      gltf = await loader.loadAsync(url.href);
    }
    if (animal.disposed) {
      release(gltf.scene);
      return;
    }
    const rig = animator(gltf, kind);
    const host = animal.perched ?? animal.group;
    for (const child of host.children) release(child);
    host.clear();
    host.scale.setScalar(1);
    host.add(gltf.scene);
    if (footprints[kind]) rig.ground = contactShadow(host, footprints[kind], rig.stride && gltf.scene);
    host.updateMatrixWorld(true);
    animal.rig = rig;
  } catch (error) {
    if (gltf) release(gltf.scene);
    console.warn(`Keeping the simple ${id} model`, error);
  }
}
