import * as THREE from 'three/webgpu';
import { PersonCrowd, PersonRig } from './pedestrians.js';
import { terrainHeightAt } from './terrain.js';
import { frame, collider } from './ede-market.js';
import { CENTRUM_SITES, TERRACES, centrumSchedule } from './ede-centrum-schedule.js';
import { TABLES, SEAT, terrace, drinks, salesStand, pastryTrailer, performer } from './ede-centrum-models.js';

const ground = (_, x, z) => terrainHeightAt(x, z) + 0.045;
const tau = Math.PI * 2;
const hands = [new THREE.Vector3(), new THREE.Vector3()];
const jugglingColors = [0xff4c27, 0xffc526, 0x31bdd0];
// Two hatch lamps, a busker's light and a small lantern on each table.
export const CENTRUM_LIGHT_CAPACITY = 3 + TABLES.length * TERRACES.length;

function steamPlume() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,.16)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const material = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas),
    transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const wisps = new THREE.InstancedMesh(new THREE.PlaneGeometry(), material, 10);
  wisps.frustumCulled = false;
  const matrix = new THREE.Matrix4();
  wisps.animate = (t, wind) => {
    for (let i = 0; i < wisps.count; i++) {
      const phase = (t * 0.72 + i * 0.1) % 1;
      const size = 0.38 * Math.sin(Math.PI * phase);
      matrix.makeScale(size, size * 1.8, 1).setPosition(0.74 + Math.sin(t * 3 + i) * 0.07 + wind * phase * 0.01,
        1.43 + phase * 0.92, 1.29 + 0.3 * phase);
      wisps.setMatrixAt(i, matrix);
    }
    wisps.instanceMatrix.needsUpdate = true;
  };
  return wisps;
}

// Three-ball cascade. Alternating throws cross to the other hand, which
// carries the ball inward before releasing it again. Distances are in metres.
const beat = 0.34, flight = 0.86, dwell = 3 * beat - flight;
function cascade(balls, t) {
  for (const [i, ball] of balls.entries()) {
    const age = (t + i * 2 * beat) % (6 * beat);
    const side = age < 3 * beat ? 1 : -1;
    const time = age % (3 * beat);
    const arc = Math.min(1, time / flight);
    const carry = Math.max(0, (time - flight) / dwell);
    ball.position.set(side * (0.17 - arc * 0.51 + carry * 0.17),
      1.13 + 4.905 * flight * flight * arc * (1 - arc) - 0.085 * Math.sin(carry * Math.PI), 0.35);
    ball.updateMatrixWorld();
  }
  for (const [i, hand] of hands.entries()) {
    const phase = (t + i * beat) % (2 * beat);
    const returnTime = 2 * beat - dwell;
    const f = phase < returnTime ? phase / returnTime : (2 * beat - phase) / dwell;
    hand.set((i ? -1 : 1) * (0.17 + 0.17 * f),
      0.13 + (phase < returnTime ? 0.056 : -0.085) * Math.sin(Math.PI * f), 0.35);
  }
}

function buildModel(row, kind, props) {
  let model;
  if (kind === 'terrace') {
    row.heights = TABLES.map(u => ground(null, ...row.toWorld(u, 0)) - row.y);
    model = terrace(row.color, row.heights);
    row.cups = TABLES.map((u, i) => {
      const cup = props.drinks.clone();
      cup.position.set(u, row.heights[i], 0);
      model.add(cup);
      return cup;
    });
  } else if (kind === 'oliebollen') {
    model = pastryTrailer();
    row.steam = steamPlume();
    model.add(row.steam);
  } else if (kind === 'juggler' || kind === 'guitar') {
    model = props[kind].clone();
    if (kind === 'juggler') {
      row.balls = props.balls.map(ball => ball.clone());
      model.add(...row.balls);
    }
  } else {
    model = (props[kind] ??= salesStand(kind)).clone();
  }
  model.name = row.name + ' · ' + kind;
  model.position.set(row.x, row.y, row.z);
  model.rotation.y = row.yaw;
  row.group.add(model);
  model.updateMatrixWorld(true);
  return model;
}

function siteRow(site, index, group, colliders) {
  const x = site.x + (site.dx ?? 0), z = site.z + (site.dz ?? 0);
  const y = ground(null, x, z);
  const row = { ...site, x, z, y, ...frame(x, z, site.yaw), group, models: {}, rigs: [],
    voice: { id: site, kind: 'market', seed: 3661 + index, x, y: y + 1.3, z, intensity: 0.34 } };
  // Keep a fixed light count across schedule changes and camera culling.
  function lamp(u, v, h, range) {
    const light = new THREE.PointLight(0xffcd90, 0, range, 1.65);
    const [lx, lz] = row.toWorld(u, v);
    light.position.set(lx, (site.color ? ground(null, lx, lz) : y) + h, lz);
    group.add(light);
    return light;
  }
  if (site.id === 'W4') row.lights = [-1.12, 1.12].map(u => lamp(u, 1.58, 2.08, 6));
  if (site.id === 'W3') row.lights = [lamp(-0.49, 0.95, 0.32, 3.2)];
  const obstacle = (u, v, hx, hz, height, enabled) =>
    colliders.push(collider(row, u, v, hx, hz, y - 0.16, y + height, enabled));
  if (site.color) {
    row.lights = TABLES.map(u => lamp(u, -0.17, 1.06, 2.35));
    for (const u of TABLES) obstacle(u, 0, 0.92, 0.25, 0.96, () => true);
  } else {
    if (site.id === 'W4') obstacle(0, 0, 2.2, 1.11, 2.85, () => row.state?.kind === 'oliebollen');
    if (['W1', 'W2', 'W4', 'W6', 'W7'].includes(site.id)) {
      obstacle(0, 0.13, 1.43, 0.82, 1.3, () => ['fruit', 'flowers', 'cheese'].includes(row.state?.kind));
    }
  }
  return row;
}

export function buildEdeCentrum(scene) {
  const group = new THREE.Group(), people = new THREE.Group(), colliders = [];
  group.name = 'Ede Centrum · street life';
  people.name = 'Performers, vendors and café guests';
  group.add(people);
  scene.add(group);
  const rows = [...CENTRUM_SITES, ...TERRACES].map((s, i) => siteRow(s, i, group, colliders));
  const crowd = new PersonCrowd(48, { castShadow: false });
  people.add(...crowd.meshes);
  const props = { guitar: performer(true), juggler: performer(false), drinks: drinks(),
    balls: jugglingColors.map(color => new THREE.Mesh(new THREE.IcosahedronGeometry(0.064, 1),
      new THREE.MeshStandardMaterial({ color, roughness: 0.45 }))) };
  let last, schedule, t = 0, audioSource, guitar;
  const near = (row, camera) => (camera.x - row.x) ** 2 + (camera.z - row.z) ** 2;

  function person(row, i, u, v, angle, camera, gesture, seatY) {
    let rig = row.rigs[i];
    if (!rig) {
      const seed = Math.abs(Math.sin(row.x * 17 + i * 2.17));
      rig = row.rigs[i] = new PersonRig({ seed, female: seed < 0.5,
        scale: i === 0 || seatY !== undefined ? 1 : 0.89 + 0.16 * seed, hair: seed * 0.81 });
    }
    if (!rig.placed) {
      const [x, z] = row.toWorld(u, v);
      rig.reset(x, z, row.yaw + angle, ground);
      if (seatY !== undefined) rig.sit(seatY);
    }
    rig.time = t + rig.seed * 7.3;
    rig.solve(null, null, gesture);
    crowd.add(rig, Math.hypot(camera.x - rig.x, camera.z - rig.z));
  }

  function animate(row, camera, activity) {
    const { kind, guests } = row.state;
    const phase = t * 1.7 + row.x;
    if (kind === 'terrace') {
      for (let i = 0; i < guests; i++) {
        const j = Math.floor(i / 2), side = i % 2 ? 1 : -1;
        const gesture = Math.max(0, Math.sin(phase + i * 2.6)) ** 4;
        hands[0].set(0.16, 0.245, 0.39);
        hands[1].set(-0.15, 0.245 + 0.17 * gesture, 0.34 - 0.14 * gesture);
        person(row, i, TABLES[j] + side * SEAT, 0, -side * Math.PI / 2, camera, hands, row.y + row.heights[j] + 0.46);
      }
    } else if (kind === 'juggler' || kind === 'guitar') {
      if (kind === 'juggler') cascade(row.balls, t + Math.abs(row.x));
      else {
        row.voice.stroke = Math.floor((t + 0.45) / 0.6);
        const fret = 0.42 + Math.sin(Math.floor(t / 2.4) * 2.1) * 0.07;
        hands[0].set(fret, 0.10 + fret * 0.255, 0.285);
        hands[1].set(-0.054, 0.08 + 0.083 * Math.cos(t * tau / 0.6), 0.334);
      }
      person(row, 0, 0, 0, 0, camera, hands);
      for (let i = 0; i < guests; i++) {
        const a = [-0.24, 0.24, -0.64, 0.64][i], r = 2.35 + (i % 2) * 0.36;
        person(row, i + 1, Math.sin(a) * r, Math.cos(a) * r, Math.PI + a, camera);
      }
    } else {
      const pastry = kind === 'oliebollen';
      if (pastry) {
        row.steam.visible = activity.temperature < 15;
        if (row.steam.visible) row.steam.animate(t, activity.windSpeed ?? 0);
      }
      hands[0].set(0.17, 0.23, 0.39);
      hands[1].set(-0.17 + 0.1 * Math.sin(phase), 0.24 + 0.08 * Math.cos(phase), 0.32);
      person(row, 0, 0, pastry ? 0.22 : -0.16, 0, camera, hands);
      for (let i = 0; i < guests; i++) {
        const u = pastry ? (i % 2 ? -0.23 : 0.05) : [0.07, -0.88, 0.98][i];
        const v = pastry ? 1.84 + i * 0.8 : 1.46 + (i % 2) * 0.13;
        // The customer at the counter reaches over as the vendor leans in.
        const reach = Math.max(0, Math.sin(phase * 0.38)) ** 4;
        hands[0].set(0.24, -0.09, 0.05);
        hands[1].set(-0.15, 0.13 + 0.19 * reach, 0.23 + 0.22 * reach);
        person(row, i + 1, u, v, Math.PI + Math.atan2(u, v), camera, i === 0 ? hands : null);
      }
    }
  }

  return {
    colliders,
    get schedule() { return schedule; },
    get audioSource() { return audioSource; },
    get guitar() { return guitar; },
    update(dt, camera, activity) {
      t += Math.min(dt, 0.1);
      if (last !== activity) {
        last = activity;
        schedule = centrumSchedule(activity);
        for (const row of rows) {
          const state = schedule[row.id];
          if (row.state?.kind !== state?.kind) {
            if (row.model) row.model.visible = false;
            row.model = null;
            row.rigs.length = 0;
          }
          row.state = state;
          if (row.lights) {
            const dusk = !activity.daylight || activity.sunElevation < 5;
            for (const [i, light] of row.lights.entries()) {
              if (state?.kind === 'oliebollen' && state.open) light.intensity = 3.2;
              else if (dusk && state?.kind === 'guitar') light.intensity = 1.85;
              else if (dusk && state?.kind === 'terrace' && i * 2 < state.guests) light.intensity = 0.95;
              else light.intensity = 0;
            }
          }
        }
      }
      crowd.begin();
      audioSource = guitar = null;
      let closest = 33 ** 2;
      for (const row of rows) {
        if (!row.state) continue;
        const dist = near(row, camera);
        const { kind, open, guests, parasols } = row.state;
        const showPeople = open && dist <= 82 ** 2 && Math.abs(camera.y - row.y) <= 40;
        if (dist > 160 ** 2 || (!showPeople && (kind === 'guitar' || kind === 'juggler'))) {
          if (row.model) row.model.visible = false;
          continue;
        }
        row.model ??= row.models[kind] ??= buildModel(row, kind, props);
        row.model.visible = true;
        if (kind === 'terrace') {
          row.model.setOpen(parasols);
          row.cups.forEach((cup, i) => { cup.visible = 2 * i < guests; });
        } else if (kind === 'oliebollen') {
          row.model.setOpen(open);
          row.steam.visible = false;
        }
        if (!showPeople) continue;
        animate(row, camera, activity);
        if (kind === 'guitar') guitar = row.voice;
        if (guests >= 2 && dist < closest) {
          audioSource = row.voice;
          closest = dist;
        }
      }
      crowd.end();
    },
  };
}
