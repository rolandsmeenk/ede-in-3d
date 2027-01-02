// The Blender clips deform the animal. These paths place the feet, branches
// and water contact in world metres and move the binocular target with them.
import * as THREE from 'three/webgpu';
import { CivicBatch } from './ede-civic-landmarks.js';
import { oval, rod } from './ede-wildlife-models.js';

const { sin, cos, atan2, PI } = Math;
const TAU = 2 * PI;
const { smoothstep: ease } = THREE.MathUtils;
const bark = 0x684d39;

// Immediate silhouettes while the glTF loads, also available offline.
function body(batch) {
  const group = new THREE.Group();
  group.add(batch.mesh());
  return group;
}

function bird(color, scale, diving = false) {
  const b = new CivicBatch(), s = scale;
  oval(b, color, 0, 0, 0, .03 * s, .046 * s, .031 * s, diving ? 1.15 : .54);
  oval(b, color, 0, .043 * s, .025 * s, .025 * s, .026 * s, .028 * s);
  oval(b, color, 0, -.044 * s, -.038 * s, .018 * s, .011 * s, .045 * s, -.77);
  rod(b, 0x35312b, [0, .043 * s, .046 * s], [0, .04 * s, .097 * s], .008 * s, .001 * s);
  if (diving) oval(b, 0xc36625, 0, -.006 * s, .018 * s, .024 * s, .025 * s, .032 * s);
  else if (s > 1) oval(b, 0xc92b29, 0, .065 * s, .027 * s, .019 * s, .008 * s, .022 * s);
  return body(b);
}

function tree(b, z, h) {
  rod(b, bark, [0, -.46, z], [0, h, z], .185, .091);
  // Stagger the short plates of bark on the near part of the trunk.
  for (let i = 0; i < 80; i++) {
    const a = i * 2.4, y = (h - .6) * ((i * .3183) % 1);
    const r = .18 - .094 * (y + .46) / (h + .46);
    const len = .18 + .16 * (1 + sin(i * 3.13));
    const end = r - .094 * len / (h + .46);
    rod(b, [0x473527, 0x745741, 0x5c4232, 0x846b51][i % 4],
      [r * sin(a), y, z + r * cos(a)], [end * sin(a + .1), y + len, z + end * cos(a + .1)], .016, .004);
  }
  for (let i = 0; i < 9; i++) {
    const x = sin(i * 2.4), dz = cos(i * 2.4);
    const y = h - .72 + .15 * i;
    rod(b, bark, [0, h - .95, z], [x, y, z + dz], .057, .013);
    oval(b, [0x526132, 0x3e562d, 0x455b2e][i % 3], x, y + .42, z + dz, .92, .86, 1.09);
  }
}

function trunkBird(nuthatch) {
  const b = new CivicBatch(), group = new THREE.Group();
  const perched = bird(nuthatch ? 0x617b96 : 0x201e25, nuthatch ? .86 : 2.26);
  tree(b, 0, 5);
  group.add(b.mesh(), perched);
  return {
    group, perched,
    pose(t, site, heightAt) {
      group.position.set(site.x, heightAt(site.x, site.z), site.z);
      const u = (t + 1.65) % 8;
      const down = ease(u, 0, 3.6) - ease(u, 4, 7.6);
      const turn = ease(u, 3.6, 4) + ease(u, 7.6, 8);
      const h = nuthatch ? 2.31 - 1.23 * down : 1.8;
      const a = nuthatch ? 1.02 + .24 * down : -2.35;
      const r = .185 - .094 * (h + .46) / 5.46 + (nuthatch ? .055 : .155);
      perched.position.set(r * sin(a), h, r * cos(a));
      // Eight taps followed by a pause with the beak drawn back.
      const phase = nuthatch ? 1.9 * t : Math.min(8, 3.6 * (t % 3));
      const roll = nuthatch ? PI * (1 - turn) : 0;
      const pitch = nuthatch ? -.215 * cos(roll) : -.267 + .009 * Math.max(0, sin(TAU * phase)) ** 4;
      perched.rotation.set(pitch, a + PI, roll, 'YXZ');
      this.rig?.sample(phase);
      return 0;
    },
  };
}

function climber(squirrel) {
  const b = new CivicBatch(), fur = new CivicBatch(), group = new THREE.Group();
  const c = squirrel ? 0x9f4624 : 0x503125, s = squirrel ? .47 : 1;
  oval(fur, c, 0, .143 * s, 0, .076 * s, .084 * s, .236 * s);
  oval(fur, c, 0, .185 * s, .22 * s, .066 * s, .072 * s, .094 * s);
  oval(fur, c, 0, .19 * s, -.316 * s, .065 * s, .058 * s, .212 * s, squirrel ? .95 : -.16);
  const perched = body(fur);
  const h = squirrel ? 2.55 : 4.15, x = -.154;
  const left = squirrel ? 0 : -2.17, right = squirrel ? 2.57 : 2.17;
  for (const z of [left, right]) {
    tree(b, z, h + 2.55);
    const end = squirrel ? (z === left ? .77 : 1.54) : 0;
    const fork = z * .44 + end * .56;
    rod(b, bark, [x, h - .071, z], [x, h - .049, fork], .08, .056);
    rod(b, bark, [x, h - .049, fork], [x, h - .043, end], .056, .045);
    rod(b, 0x57412f, [x, h - .07, fork], [.34, h + .085, fork - .19], .044, .017);
    rod(b, bark, [.34, h + .085, fork - .19], [.51, h + .22, fork - .14], .017, .003);
    rod(b, bark, [0, h - .56, z], [x, h - .07, z * .74 + end * .26], .074, .041);
  }
  group.add(b.mesh(), perched);
  return {
    group, perched,
    pose(t, site, heightAt) {
      group.position.set(site.x, heightAt(site.x, site.z), site.z);
      if (squirrel) {
        // Up, over the fork, leap, turn and retrace the same route.
        const u = (t + 1.23) % 10, travel = Math.min(u, 10 - u);
        const climb = ease(travel, .3, 2.24), run = ease(travel, 2.28, 4.63);
        const z = 2.22 * run, jump = THREE.MathUtils.clamp((z - .71) / .89, 0, 1);
        const corner = ease(travel, 1.97, 2.61), back = ease(u, 4.69, 5.31);
        const flip = ease(u, 0, .29) + ease(u, 9.71, 10);
        const lift = .055 * sin(PI * corner) + 1.28 * jump * (1 - jump);
        perched.position.set(x, h - 1.11 * (1 - climb) + lift, z - .065 * (1 - corner));
        const leap = -.68 * sin(TAU * jump);
        const tilt = (1 - corner) * PI / 2;
        perched.rotation.set(-tilt + leap, tilt, 0, 'YXZ');
        perched.rotateY(PI * (back + flip - 1));
        const cycles = 4 * climb + 6 * run;
        this.rig?.sample(u < 5 ? cycles : 20 - cycles, .25 + .75 * Math.max(sin(PI * climb), sin(PI * run)));
      } else {
        const a = t * .91, speed = Math.abs(cos(a));
        perched.position.set(x, h, 1.64 * sin(a));
        perched.rotation.y = PI * ease(-cos(a), -.25, .25);
        this.rig?.sample(3 * (1 + sin(a) * Math.sign(cos(a))), .24 + .76 * speed);
      }
      return squirrel ? .08 : .15;
    },
  };
}

function hare() {
  const b = new CivicBatch(), c = 0x957153;
  oval(b, c, 0, .19, 0, .107, .117, .261);
  oval(b, c, 0, .26, .225, .071, .071, .092);
  for (const s of [-1, 1]) {
    rod(b, c, [s * .027, .29, .2], [s * .037, .43, .167], .022, .009);
    for (const z of [-.16, .125]) oval(b, c, s * .053, .088, z, .029, .091, .037);
  }
  const group = body(b);
  return {
    group,
    pose(t, site, heightAt) {
      const u = t % 7.6, leg = u % 3.8;
      const progress = ease(leg, .85, 2.4);
      const dx = (u < 3.8 ? 1 : -1) * (7.4 * progress - 3.7);
      const x = site.x + dx, z = site.z - .18 * dx;
      const speed = ease(leg, .85, 1.23) - ease(leg, 2.02, 2.4);
      const stride = 4 * progress;
      const hop = this.rig ? 0 : speed * .078 * (.5 + .5 * sin(TAU * stride));
      group.position.set(x, heightAt(x, z) + hop, z);
      group.rotation.y = atan2(1, -.18) + PI * (Math.floor(u / 3.8) + ease(leg, 2.96, 3.54));
      this.rig?.sample(stride, speed);
      return .21;
    },
  };
}

function kingfisher() {
  const b = new CivicBatch(), group = new THREE.Group(), perched = bird(0x1084a8, 1, true);
  rod(b, bark, [-2.46, -.74, -.72], [-1.57, .81, -.43], .101, .053);
  rod(b, bark, [-1.57, .81, -.43], [-.61, .922, -.34], .054, .032);
  rod(b, bark, [-.61, .922, -.34], [.11, 1.021, .062], .033, .018);
  rod(b, bark, [.11, 1.021, .062], [.34, 1.032, .36], .018, .003);
  rod(b, bark, [-1.16, .86, -.392], [-.81, 1.26, -.49], .035, .009);
  rod(b, bark, [-.92, 1.135, -.46], [-.87, 1.195, -.7], .014, .004);
  group.add(b.mesh(), perched);
  return {
    group, perched,
    pose(t, site, heightAt, level) {
      group.position.set(site.x, level ?? heightAt(site.x, site.z), site.z);
      // Phases match PlungeDive in tools/wildlife/woodbirds.py.
      const u = t / 6 % 1, dive = THREE.MathUtils.clamp((u - .32) / .18, 0, 1);
      const rise = THREE.MathUtils.clamp((u - .555) / .295, 0, 1);
      const d = 1.43 * (dive - ease(rise, 0, 1));
      const depth = .14 * sin(PI * THREE.MathUtils.clamp((u - .5) / .055, 0, 1));
      const y = 1.047 * (1 - dive * dive + rise) + .62 * sin(PI * rise) - depth;
      perched.position.set(.21 * d - .34 * sin(PI * rise), y, d);
      const yaw = .207 + PI * (ease(u, .505, .554) + ease(u, .822, .941));
      const pitch = 1.11 * ease(u, .323, .5) - 1.96 * ease(u, .5, .555) + 1.22 * ease(u, .565, .776) - .37 * ease(u, .79, .85);
      perched.rotation.set(pitch, yaw, 0, 'YXZ');
      this.rig?.sample(u);
      perched.visible = u < .5 || u >= .555;
      return perched.visible ? 0 : null;
    },
  };
}

function newt() {
  const b = new CivicBatch();
  oval(b, 0x516776, 0, 0, .022, .01, .008, .034);
  rod(b, 0x395b79, [0, 0, 0], [0, 0, -.054], .009, .001);
  const group = body(b);
  return {
    group,
    pose(t, site, heightAt, level) {
      const a = t * .39;
      group.position.set(site.x + .39 * cos(a), (level ?? heightAt(site.x, site.z)) + .004 + .002 * sin(t * 4), site.z + .78 * sin(a));
      group.rotation.y = atan2(-.39 * sin(a), .78 * cos(a));
      this.rig?.sample(t * 1.72);
      return 0;
    },
  };
}

function forager() {
  const group = bird(0x778236, 1.7);
  return {
    group,
    pose(t, site, heightAt) {
      const phase = t * 1.46, tap = Math.max(0, sin(TAU * phase)) ** 4;
      const step = Math.max(0, -sin(TAU * phase)) ** 6;
      const x = site.x + .13 * sin(t * .71), z = site.z + .07 * cos(t * .71);
      group.position.set(x, heightAt(x, z) + .124 - .012 * tap + .034 * step, z);
      group.rotation.set(.21 + .268 * tap, -.5 + .63 * sin(t * .71), 0, 'YXZ');
      this.rig?.sample(phase);
      return 0;
    },
  };
}

function grazer(pony, index) {
  const [dx, dz, yaw, size] = (pony
    ? [[0, 0, 1.98, 1], [-4.8, 1.3, -1.03, .86], [3.3, -4.5, -1.76, .965]]
    : [[0, 0, 1.21, 1], [4.4, 1.5, -1.31, .93]])[index];
  const b = new CivicBatch(), c = pony ? 0x844730 : 0x392b24;
  oval(b, c, 0, 1, 0, .324, .386, .84);
  rod(b, c, [0, 1.09, .52], [0, .62, 1.16], .26, .144);
  oval(b, c, 0, .535, 1.19, .145, .268, .19, -.57);
  for (const s of [-1, 1]) {
    for (const z of [-.57, .57]) rod(b, c, [s * .191, .88, z], [s * .192, 0, z], .106, .052);
    if (!pony) rod(b, 0xd5c4a4, [s * .099, .683, 1.16], [s * .475, .814, 1.32], .061, .016);
  }
  const group = body(b);
  return {
    group,
    pose(t, site, heightAt) {
      const x = site.x + dx, z = site.z + dz;
      group.position.set(x, heightAt(x, z), z);
      group.rotation.y = yaw;
      group.scale.setScalar(size);
      this.rig?.sample(t / (9 + .81 * index) + .361 * index + .41);
      return .94 * size;
    },
  };
}

export function createForestAnimal(kind, index) {
  switch (kind) {
    case 'red-squirrel': case 'pine-marten': return climber(kind === 'red-squirrel');
    case 'black-woodpecker': case 'nuthatch': return trunkBird(kind === 'nuthatch');
    case 'brown-hare': return hare();
    case 'kingfisher': return kingfisher();
    case 'alpine-newt': return newt();
    case 'green-woodpecker': return forager();
    case 'new-forest-pony': case 'sayaguesa': return grazer(kind === 'new-forest-pony', index);
  }
}
