// Small, articulated animals for the mapped ponds, woodland, heath and sand.
// Each pose returns the height of the point to focus on, relative to its root.
import * as THREE from 'three/webgpu';
import { CivicBatch } from './ede-civic-landmarks.js';
import { oval, rod, wingPanels } from './ede-wildlife-models.js';
import { createForestAnimal } from './ede-wildlife-encounters.js';

const SIDES = [-1, 1];
const BLACK = 0x211e20, WHITE = 0xf3edda;
const { sin, cos, atan2, PI } = Math;
const TAU = 2 * PI;

function walker(kind) {
  const roe = kind === 'roe-deer', fox = kind === 'fox';
  const group = new THREE.Group();
  const body = new CivicBatch(), head = new CivicBatch();
  const fur = roe ? 0xb57842 : fox ? 0xc6531d : 0x736e69;
  const belly = roe ? 0xe9c69c : fox ? WHITE : 0x343032;
  const hip = roe ? .64 : fox ? .36 : .235;
  const half = roe ? .46 : fox ? .31 : .35;
  const width = roe ? .165 : fox ? .11 : .165;
  oval(body, fur, 0, hip, 0, width, width * 1.25, half * 1.13);
  oval(body, belly, 0, hip - width * .73, .04, width * .83, width * .58, half * .8);
  if (roe) {
    oval(body, WHITE, 0, hip + .018, -.435, .11, .13, .082);
    oval(head, fur, 0, .185, .091, .09, .27, .104, .46);
    oval(head, fur, 0, .407, .245, .084, .093, .164, -.37);
    oval(head, 0x48342c, 0, .35, .39, .061, .043, .048);
  } else {
    oval(head, fox ? fur : WHITE, 0, .04, .09, .101, .092, .143, -.25);
    rod(head, fox ? fur : WHITE, [0, .035, .15], [0, -.01, .31], .077, .026);
    oval(head, BLACK, 0, -.007, .31, .024, .023, .025);
    if (fox) oval(head, WHITE, 0, -.03, .112, .085, .06, .105);
    else rod(body, 0x514b47, [0, .27, -.29], [0, .16, -.47], .055, .029);
  }
  for (const side of SIDES) {
    if (roe) {
      oval(head, fur, side * .098, .497, .16, .046, .105, .035, -.35, -side * .67);
      oval(head, BLACK, side * .073, .435, .27, .014, .016, .018);
    } else {
      if (fox) {
        rod(head, BLACK, [side * .054, .112, .074], [side * .085, .218, .057], .048, .004);
        oval(head, 0xea9c67, side * .064, .14, .093, .024, .04, .01, -.28);
      } else {
        oval(head, BLACK, side * .064, .055, .151, .034, .038, .141, .35, side * .12);
        oval(head, WHITE, side * .075, .11, .022, .035, .038, .021);
        oval(head, BLACK, side * .075, .111, .032, .027, .031, .016);
      }
      oval(head, BLACK, side * .071, .057, .18, .012, .012, .015);
    }
  }
  const neck = head.mesh();
  neck.position.set(0, hip + (roe ? .045 : fox ? .052 : -.035), half * .66);
  group.add(body.mesh(), neck);
  let brush;
  if (fox) {
    const tail = new CivicBatch();
    rod(tail, fur, [0, 0, 0], [0, -.135, -.22], .043, .085);
    rod(tail, fur, [0, -.135, -.22], [0, -.184, -.365], .085, .056);
    rod(tail, WHITE, [0, -.184, -.365], [0, -.171, -.49], .056, .005);
    brush = tail.mesh();
    brush.position.set(0, hip + .022, -.285);
    group.add(brush);
  }
  const legs = [];
  for (const front of SIDES) for (const side of SIDES) {
    const limb = new CivicBatch();
    const knee = [0, -hip * .56, front * hip * .075];
    const foot = [0, -hip + .026, 0];
    rod(limb, fur, [0, 0, 0], knee, width * .46, .031);
    rod(limb, roe ? 0x845431 : BLACK, knee, foot, .031, .021);
    oval(limb, BLACK, 0, -hip + .023, .018, .029, .023, .045);
    const leg = limb.mesh();
    leg.position.set(side * width * .58, hip, front * half * .64);
    group.add(leg);
    legs.push(leg);
  }
  return {
    group,
    pose(t, site, heightAt) {
      // Join both directions with walking turns. The distance is continuous
      // across each end, so the animal never freezes on one raised paw.
      const dx = site.dx ?? (roe ? 1 : fox ? 10 : 9);
      const dz = site.dz ?? (roe ? 5 : fox ? 4 : -1);
      const length = Math.hypot(dx, dz), radius = roe ? .72 : fox ? .53 : .42;
      const straight = length - 2 * radius, leg = straight + PI * radius;
      const speed = fox ? 1.07 : roe ? .59 : .54;
      const travelled = speed * t + (roe ? .39 * (cos(.62 * t) - 1) : .084 * sin(t * 1.05));
      const distance = travelled + (site.dx == null ? straight * .5 : 0);
      const direction = distance % (2 * leg) < leg ? 1 : -1;
      const along = distance % leg, turn = Math.max(0, (along - straight) / radius);
      const middle = site.dx == null ? 0 : .5;
      const u = middle + direction * (Math.min(along, straight) - straight * .5 + radius * sin(turn)) / length;
      const v = -direction * radius * cos(turn) / length;
      const x = site.x + u * dx + v * dz, z = site.z + u * dz - v * dx;
      group.position.set(x, heightAt(x, z), z);
      group.rotation.y = atan2(dx, dz) + (direction > 0 ? 0 : PI) + turn;
      if (this.rig) {
        const graze = roe ? .5 + .5 * Math.tanh(3 * sin(.62 * t)) : 0;
        this.rig.walk(travelled, graze);
        return hip;
      }
      const phase = travelled * TAU / (fox ? .577 : roe ? .76 : .35);
      neck.rotation.x = roe ? 1.1 + .83 * Math.tanh(3 * sin(.62 * t)) : .11 + .105 * sin(t * 3);
      if (brush) brush.rotation.y = .22 * sin(phase * .5);
      for (let i = 0; i < legs.length; i++) {
        const step = phase + (i % 2) * PI + (i < 2 ? .82 * PI : 0);
        legs[i].rotation.x = .42 * sin(step);
        legs[i].position.y = hip * cos(legs[i].rotation.x) + .04 * Math.max(0, cos(step));
      }
      return hip;
    },
  };
}

function sandLizard() {
  const group = new THREE.Group(), body = new CivicBatch(), tail = new CivicBatch();
  const green = 0x477821, brown = 0x674526;
  oval(body, green, 0, .024, 0, .021, .017, .052);
  oval(body, brown, 0, .036, -.002, .012, .007, .046);
  oval(body, green, 0, .03, .055, .018, .015, .027);
  for (const side of SIDES) {
    oval(body, BLACK, side * .015, .036, .064, .003, .003, .004);
    for (let i = 0; i < 6; i++) {
      oval(body, 0x443825, side * .014, .035, i * .012 - .031, .0035, .003, .004);
    }
    for (const front of SIDES) {
      const knee = [.035 * side, .013, front * .03];
      rod(body, green, [side * .01, .022, front * .019], knee, .007, .005);
      rod(body, green, knee, [side * .039, .003, front * .01], .005, .003);
    }
  }
  rod(tail, brown, [0, 0, 0], [.014, -.009, -.075], .014, .008);
  rod(tail, brown, [.014, -.009, -.075], [-.009, -.014, -.153], .008, .001);
  const tip = tail.mesh();
  tip.position.set(0, .021, -.033);
  group.add(body.mesh(), tip);
  return {
    group,
    pose(t, site, heightAt) {
      const phase = t * .42 - 1.5;
      const motion = Math.tanh(8 * sin(phase));
      const x = site.x + .26 * motion;
      group.position.set(x, heightAt(x, site.z) + (this.rig ? 0 : .008), site.z);
      group.rotation.y = .5 * PI * Math.tanh(6 * cos(phase)) + .14 * sin(t * 1.6);
      if (this.rig) this.rig.sample(3 * (1 + motion), 1 - motion * motion);
      else tip.rotation.y = .27 * sin(t * 5) * (1 - motion * motion);
      return .03;
    },
  };
}

function waterbird(kind, index) {
  const heron = kind === 'heron', coot = kind === 'coot';
  const group = new THREE.Group(), body = new CivicBatch(), head = new CivicBatch();
  if (heron) {
    const grey = 0x8493a3, gold = 0xd89534;
    oval(body, grey, 0, .48, 0, .115, .142, .295, -.24);
    for (const s of SIDES) {
      rod(body, 0xb1975e, [s * .038, -.19, -.04], [s * .038, .46, 0], .012, .017);
      oval(body, 0x616d80, s * .072, .482, -.066, .062, .105, .24, -.25);
      oval(head, BLACK, s * .039, .494, .117, .013, .018, .067);
      oval(head, gold, s * .046, .481, .151, .009, .011, .012);
    }
    rod(head, WHITE, [0, 0, 0], [0, .176, .06], .072, .052);
    rod(head, WHITE, [0, .176, .06], [0, .31, -.015], .052, .045);
    rod(head, WHITE, [0, .31, -.015], [0, .481, .106], .045, .042);
    oval(head, WHITE, 0, .482, .107, .048, .049, .087);
    rod(head, gold, [0, .473, .173], [0, .467, .36], .022, .001);
    rod(head, BLACK, [0, .502, .082], [0, .45, -.086], .016, .001);
  } else {
    const coat = coot ? 0x333438 : index ? 0x956f49 : 0x958c7c;
    const bill = coot ? WHITE : index ? 0xd99a40 : BLACK;
    oval(body, coat, 0, .046, 0, .103, .096, .214, .03);
    oval(body, BLACK, 0, .073, -.17, .082, .049, .088, .24);
    oval(head, coot ? BLACK : 0x826952, 0, .071, .026, .063, .068, .075);
    oval(head, bill, 0, .055, .112, .031, .015, .056, .1);
    if (coot) oval(head, WHITE, 0, .103, .088, .024, .034, .012, -.31);
    for (const s of SIDES) {
      oval(head, coot ? 0xd94b32 : BLACK, s * .058, .085, .045, .008, .008, .009);
      if (!coot) {
        oval(body, index ? 0x704d32 : 0x675e55, s * .065, .088, -.026, .04, .052, .153);
        oval(body, WHITE, s * .087, .101, -.112, .013, .019, .042);
      }
    }
  }
  const neck = head.mesh();
  neck.position.set(0, heron ? .54 : .085, heron ? .18 : .128);
  group.add(body.mesh(), neck);
  if (coot) group.scale.setScalar(.81);
  return {
    group,
    pose(t, site, heightAt, level) {
      const a = t * .19;
      const x = site.x + (heron ? 0 : 1.65 * cos(a) + index * 1.18);
      const z = site.z + (heron ? 0 : 2.45 * sin(a) - index * .83);
      const depth = coot ? 1 - THREE.MathUtils.smoothstep(Math.abs(t % 14 - 8), 1.1, 1.8) : 0;
      group.position.set(x, (level ?? heightAt(x, z)) - depth * .65 + (heron ? 0 : .009 * sin(3 * t)), z);
      group.rotation.y = heron ? -.4 : atan2(-1.65 * sin(a), 2.45 * cos(a));
      group.rotation.x = coot ? .79 * sin(PI * depth) * (t % 14 < 8 ? 1 : -1) : 0;
      if (this.rig) this.rig.sample((t * (heron ? .78 : 1.47) + index) / TAU);
      else {
        neck.rotation.y = .4 * sin(t * .95 + index);
        neck.rotation.x = heron ? .12 + .85 * Math.max(0, sin(t * .78)) ** 16 : .1 * sin(3 * t);
      }
      if (depth > .27) return null;
      return heron ? .59 : .14;
    },
  };
}

function airborne(kind) {
  const buzzard = kind === 'buzzard', kestrel = kind === 'kestrel';
  const bat = !buzzard && !kestrel, longEars = kind === 'long-eared-bat';
  const group = new THREE.Group(), body = new CivicBatch();
  const panels = [];
  if (bat) {
    const hide = 0x43332a;
    oval(body, hide, 0, 0, 0, .019, .018, .046);
    oval(body, 0xb59a7d, 0, -.01, .006, .015, .012, .031);
    oval(body, 0x665045, 0, .01, .036, .016, .017, .017);
    for (const s of SIDES) {
      oval(body, 0x8b6557, s * .012, longEars ? .03 : .021, .03, .009, longEars ? .025 : .009, .004, -.35, -s * .3);
    }
    const tip = longEars ? .14 : .125;
    // Radiating fingers divide each membrane into tapered, scalloped panels.
    const wrist = [.06, .016, .044];
    const edge = [[tip, 0, .018], [.111, 0, -.001], [.103, -.005, -.023], [.079, 0, -.02],
      [.062, -.008, -.04], [.04, -.005, -.035], [0, -.002, -.061], [0, 0, .016], [0, 0, .024]];
    for (let i = 1; i < edge.length; i++) panels.push([i % 2 ? 0x483a35 : 0x574039, wrist, edge[i - 1], edge[i]]);
    panels.push([hide, [0, 0, .024], wrist, edge[0]]);
  } else {
    const coat = buzzard ? 0x654633 : 0xa96033, head = buzzard ? 0x483429 : 0x78838c;
    const belly = buzzard ? 0xcbb89a : 0xe9c9a0;
    oval(body, coat, 0, 0, 0, .095, .09, .203);
    oval(body, belly, 0, -.042, .027, .08, .069, .172);
    oval(body, head, 0, .02, .189, .071, .07, .084);
    rod(body, 0xe9ae49, [0, .012, .248], [0, -.016, .305], .029, .005);
    for (const s of SIDES) oval(body, BLACK, s * .059, .037, .221, .011, .012, .013);
    for (let i = -3; i <= 3; i++) {
      oval(body, head, i * .027, 0, -.212, .031, .012, .137 - .005 * Math.abs(i), -.08, 0);
      oval(body, BLACK, i * .027, .005, -.308 + .004 * Math.abs(i), .03, .011, .018);
    }
    if (buzzard) {
      panels.push([coat, [0, .02, .084], [.27, .046, .14], [.55, .03, .087], [.54, .02, -.09],
        [.31, .024, -.153], [0, 0, -.108]]);
      for (let i = 0; i < 6; i++) {
        const z = .098 - .037 * i;
        panels.push([0x3c3028, [.42, .025, z], [.62 - .004 * i * i, .044, z - .04 - i * .012],
          [.58 - .004 * i * i, .038, z - .063 - i * .012], [.41, .02, z - .043]]);
      }
      panels.push([belly, [.08, .003, .088], [.28, .028, .1], [.42, .012, .07], [.345, .005, -.05], [.18, .008, -.082]]);
    } else {
      panels.push([coat, [0, .02, .085], [.245, .058, .162], [.59, .018, -.047], [.31, .017, -.08], [0, 0, -.073]],
        [0x423731, [.29, .06, .14], [.6, .024, -.043], [.3, .035, -.068]]);
      group.scale.setScalar(.64);
    }
  }
  const [left, right] = SIDES.map(s => wingPanels(panels, s));
  group.add(body.mesh(), left, right);
  return {
    group,
    pose(t, site, heightAt, level) {
      const a = t * (bat ? .66 : buzzard ? .094 : .51);
      const rx = longEars ? 1.7 : bat ? 2.8 : buzzard ? 39 : 1.5;
      const rz = longEars ? 1.6 : bat ? 3.65 : buzzard ? 39 : 1;
      const x = site.x + rx * sin(a), z = site.z + rz * cos(a);
      const lift = buzzard ? .11 + .38 * sin(t * TAU * 2.7) * Math.max(0, sin(t * 1.4)) ** 4
        : (.62 + .18 * sin(t * 2)) * sin(t * TAU * (bat ? 9 : 5.2));
      if (this.rig) {
        if (bat) this.rig.sample(t * 9, .84 + .15 * sin(t * 2));
        else this.rig.fly(t);
      } else {
        left.rotation.z = -lift;
        right.rotation.z = lift;
      }
      const y = bat ? (longEars ? 7.3 + .42 * sin(2 * a) : .49 + .19 * sin(2 * a))
        : buzzard ? 59 + 5 * sin(a * 2) : 24 + .42 * sin(a * 3);
      group.position.set(x, (level ?? heightAt(site.x, site.z)) + y, z);
      const yaw = kestrel ? -.4 + .25 * sin(a) : atan2(rx * cos(a), -rz * sin(a));
      const roll = bat ? -.38 : buzzard ? -.15 - .03 * sin(t) : .064 * sin(2 * a);
      group.rotation.set(kestrel ? .26 + .046 * cos(3 * a) : -.08 * cos(a * 2), yaw, roll, 'YXZ');
      return 0;
    },
  };
}

function perched(kind) {
  const woodpecker = kind === 'lesser-spotted-woodpecker';
  const group = new THREE.Group(), perch = new CivicBatch(), bird = new CivicBatch();
  const bark = 0x67503d;
  if (woodpecker) {
    rod(perch, bark, [0, -.24, 0], [0, 3.24, 0], .165, .093);
    rod(perch, bark, [0, 2.6, 0], [-.3, 3.25, .24], .094, .038);
    rod(perch, 0x92745b, [0, 3.23, 0], [.05, 3.46, 0], .091, .019);
    for (let i = 0; i < 8; i++) {
      const x = sin(i * 2.4), z = cos(i * 2.4);
      rod(perch, 0x473326, [x * .153, 0, z * .153], [x * .1, 2.96, z * .1], .016, .005);
    }
  } else {
    rod(perch, bark, [0, -.08, 0], [0, 1, 0], .031, .006);
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4, x = sin(a) * .23, z = cos(a) * .23, y = .37 + .06 * i;
      rod(perch, bark, [0, y - .27, 0], [x, y, z], .013, .004);
      oval(perch, i % 2 ? 0x616632 : 0x555930, x * .87, y - .05, z * .87, .116, .092, .106);
    }
  }
  oval(bird, BLACK, 0, 0, 0, .031, .052, .034, .48);
  oval(bird, woodpecker ? WHITE : 0xcb622b, 0, -.003, .019, .029, .043, .028, .48);
  oval(bird, BLACK, 0, .045, .023, .027, .028, .031);
  oval(bird, BLACK, 0, -.046, -.037, .018, .01, .043, -.65);
  if (woodpecker) oval(bird, 0xc3201c, 0, .068, .024, .022, .01, .019);
  rod(bird, 0x342c28, [0, .045, .045], [0, .043, woodpecker ? .083 : .065], .009, .001);
  for (const s of SIDES) {
    oval(bird, WHITE, s * .018, .028, .009, .01, .013, .022);
    oval(bird, BLACK, s * .024, 0, -.009, .011, .04, .023, .54);
    for (let i = 0; i < (woodpecker ? 4 : 1); i++) {
      oval(bird, WHITE, s * .034, .015 - i * .012, -.006 - i * .005, .003, .003, .015);
    }
    rod(bird, bark, [s * .012, -.03, 0], [s * .014, -.069, .01], .003, .002);
  }
  const model = new THREE.Group();
  model.add(bird.mesh());
  group.add(perch.mesh(), model);
  return {
    group, perched: model,
    pose(t, site, heightAt) {
      group.position.set(site.x, heightAt(site.x, site.z), site.z);
      if (woodpecker) {
        const h = 1.48 + .68 * THREE.MathUtils.smoothstep(t % 13, 1, 9);
        const radius = .165 - .072 * (h + .24) / 3.48 + .05;
        model.position.set(sin(1.14) * radius, h, -cos(1.14) * radius);
        model.rotation.set(this.rig ? 0 : .36 * Math.max(0, sin(t * 15)) ** 4, -1.14, 0, 'YXZ');
        this.rig?.sample(t * 15 / TAU);
      } else {
        model.position.set(0, 1.066 + .04 * Math.max(0, sin(t * 2)) ** 14, 0);
        model.rotation.y = 1.43 + .56 * sin(t * 1.3);
        this.rig?.sample(t * .38);
      }
      return 0;
    },
  };
}

export function createLocalAnimal(kind, index) {
  switch (kind) {
    case 'fox': case 'roe-deer': case 'badger': return walker(kind);
    case 'sand-lizard': return sandLizard();
    case 'heron': case 'gadwall': case 'coot': return waterbird(kind, index);
    case 'water-bat': case 'long-eared-bat': case 'buzzard': case 'kestrel': return airborne(kind);
    case 'stonechat': case 'lesser-spotted-woodpecker': return perched(kind);
    default: return createForestAnimal(kind, index);
  }
}
