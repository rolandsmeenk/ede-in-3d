// Sample the game's movement paths for the optional Blender playback scenes.
import { registerHooks } from 'node:module';

const modules = {
  three: 'three.webgpu.js',
  'three/webgpu': 'three.webgpu.js',
  'three/tsl': 'three.tsl.js',
};
registerHooks({
  resolve(name, context, next) {
    if (modules[name]) name = new URL('../../vendor/three/build/' + modules[name], import.meta.url).href;
    if (name.startsWith('three/addons/')) {
      name = new URL(name.replace('three/addons/', '../../vendor/three/examples/jsm/'), import.meta.url).href;
    }
    return next(name, context);
  },
});
const { createForestAnimal } = await import('../../js/ede-wildlife-encounters.js');
const { WILDLIFE_GUIDE } = await import('../../js/ede-wildlife-activity.js');

function sample(kind, index, seconds) {
  const animal = createForestAnimal(kind, index);
  const model = animal.perched ?? animal.group;
  const frames = [];
  let phase, weight;
  animal.rig = { sample(t, blend = 1) { phase = t % 1; weight = blend; } };
  for (let frame = 0; frame <= Math.round(24 * seconds); frame++) {
    animal.pose(frame / 24, { x: 0, z: 0 }, () => 0, 0);
    const { x, y, z } = model.position, q = model.quaternion;
    // Three.js Y-up to Blender Z-up, with forward along -Y.
    frames.push([[x, -z, y], [q.w, q.x, -q.z, q.y], phase, weight]);
  }
  const support = animal.perched && animal.group.children[0].geometry.attributes;
  return {
    frames, scale: model.scale.x,
    support: support && { vertices: [...support.position.array], colors: [...support.color.array] },
  };
}

const scenes = {};
for (const pair of process.argv.slice(2)) {
  const [kind, seconds] = pair.split('=');
  const count = WILDLIFE_GUIDE[kind].site.count ?? 1;
  scenes[kind] = Array.from({ length: count }, (_, i) => sample(kind, i, Number(seconds)));
}
process.stdout.write(JSON.stringify(scenes));
