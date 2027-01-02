import * as THREE from 'three/webgpu';
import { color, mix, mx_noise_float, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';
import { cityUniforms, transparentEffectMRT } from './tsl-materials.js';
import {
  downstreamGround,
  fountainSites,
  gateHeight,
  pumpsOn,
  spillProfile,
  weirInMap,
  ZONNEOORD_POND,
} from './ede-fountain-sites.js';
import { fountainModel } from './ede-fountain-models.js';
import { terrainHeightAt } from './terrain.js';

const up = new THREE.Vector3(0, 1, 0);
const { clamp } = THREE.MathUtils;

// One instance buffer per effect across all visible sites. Only the populated prefix is uploaded.
function pool(root, geometry, material, count, name) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = mesh.visible = mesh.castShadow = false;
  mesh.userData.snow = false;
  material.mrtNode = transparentEffectMRT;
  root.add(mesh);
  return mesh;
}

function pools(root, clock, compact) {
  const opts = { transparent: true, depthWrite: false };
  const quality = compact ? 1 : 2;
  const water = new THREE.MeshStandardNodeMaterial({
    ...opts,
    color: 0xbadae4,
    roughness: 0.14,
    metalness: 0.12,
    opacity: 0.68,
    emissive: 0x36494e,
  });
  const jets = pool(root, new THREE.CylinderGeometry(1, 1, 1, 6), water, 440 * quality, 'Water jets');
  const drops = pool(
    root,
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardNodeMaterial({
      ...opts,
      color: 0xe6f8ff,
      emissive: 0x566976,
      opacity: 0.78,
      roughness: 0.18,
    }),
    700 * quality,
    'Spray and turbulence'
  );
  const light = smoothstep(-0.15, 0.3, cityUniforms.uSkySunDir.y).mul(0.82).add(0.18);
  const p = uv().sub(0.5),
    r = p.length();
  const fog = new THREE.MeshBasicNodeMaterial(opts);
  fog.colorNode = color(0xe4f6fb).mul(light);
  const cloud = mx_noise_float(vec3(p.mul(4.5), clock.mul(0.48)))
    .mul(0.38)
    .add(0.68);
  fog.opacityNode = smoothstep(0.015, 0.5, r).oneMinus().mul(cloud).mul(0.24);
  const mist = pool(root, new THREE.PlaneGeometry(), fog, 105 * quality, 'Wind-blown water mist');

  const film = new THREE.MeshBasicNodeMaterial({ ...opts, side: THREE.DoubleSide });
  film.forceSinglePass = true;
  const stream = mx_noise_float(vec2(p.x.mul(27), p.y.mul(0.87).sub(clock.mul(2.4))));
  const ripple = mx_noise_float(vec2(p.x.mul(18), p.y.mul(15).sub(clock.mul(5))));
  film.colorNode = mix(color(0x326b83), color(0xeeffff), stream.mul(0.5).add(ripple.mul(0.17)).add(0.5)).mul(light);
  film.opacityNode = stream.mul(0.19).add(0.77);
  const sheets = pool(root, new THREE.PlaneGeometry(), film, 96, 'Running water');

  // Reflected spray is broken up by concentric waves. The pond itself retains its normal SSR.
  const surface = new THREE.MeshBasicNodeMaterial(opts);
  const grain = mx_noise_float(vec2(p.x.mul(14), p.y.mul(85).sub(clock.mul(2))));
  const wave = r.mul(119).sub(clock.mul(4.7)).add(grain.mul(1.7)).cos();
  const ring = smoothstep(0.76, 1, wave).mul(smoothstep(0.46, 0.49, r).oneMinus());
  const mirror = smoothstep(0, 0.095, p.x.add(grain.mul(0.085)).abs())
    .oneMinus()
    .mul(smoothstep(-0.42, -0.05, p.y))
    .mul(smoothstep(-0.02, 0.06, p.y).oneMinus());
  const foam = smoothstep(0.01, 0.19, r.add(grain.mul(0.05))).oneMinus();
  surface.opacityNode = ring
    .mul(0.27)
    .add(mirror.mul(0.48))
    .add(foam.mul(0.55))
    .mul(smoothstep(0.26, 0.5, r).oneMinus());
  surface.colorNode = mix(color(0x8dbecf), color(0xf6ffff), foam.add(grain.mul(0.33))).mul(light);
  const waves = pool(root, new THREE.PlaneGeometry(), surface, 96, 'Ripples and fountain reflections');
  return { jets, drops, mist, sheets, waves };
}

export function buildEdeFountains(scene, meta, pondLevels, weirs = [], compact = false) {
  const root = new THREE.Group(),
    colliders = [],
    clock = uniform(0);
  root.name = 'Ede fountains and flowing water';
  scene.add(root);
  const batch = pools(root, clock, compact),
    meshes = Object.values(batch);
  const treeClearance = [];
  const sites = fountainSites(meta).map((site, i) => {
    const group = new THREE.Group();
    group.name = site.name;
    const y = pondLevels?.get(site.water)?.y ?? terrainHeightAt(site.x, site.z) + (site.water ? 0.005 : 0);
    group.position.set(site.x, y, site.z);
    group.rotation.y = site.yaw ?? 0;
    root.add(group);
    const first = colliders.length;
    const model = fountainModel(site, group, colliders);
    // Keep mapped trunks inside the planter and streamed LiDAR stems out of the new pond.
    if (site.id !== 'museumplein-water') treeClearance.push(...colliders.slice(first));
    if (site.water === ZONNEOORD_POND.id) {
      const outer = [];
      const { ring } = ZONNEOORD_POND;
      for (let j = 0; j < ring.length; j += 2) outer.push({ x: ring[j], z: ring[j + 1] });
      const box = new THREE.Box2().setFromPoints(outer.map(p => new THREE.Vector2(p.x, p.z)));
      treeClearance.push({
        minX: box.min.x,
        maxX: box.max.x,
        minZ: box.min.y,
        maxZ: box.max.y,
        minY: y - 2,
        maxY: y + 2,
        polygon: { outer, holes: [] },
      });
    }
    const audio = {
      id: group,
      kind: 'fountain',
      x: site.x,
      z: site.z,
      y: y + 0.38,
      seed: 1910 + i,
      range: site.plume > 3 ? 87 : 28,
      intensity: site.plume > 3 ? 0.95 : site.id === 'nevelstenen' ? 0.15 : 0.5,
    };
    return { ...site, ...model, group, audio, y, cs: Math.cos(group.rotation.y), sn: Math.sin(group.rotation.y) };
  });
  const gates = weirs
    .filter(w => weirInMap(w, meta))
    .map((w, i) => {
      const cs = Math.cos(w.heading),
        sn = Math.sin(w.heading);
      const ground = downstreamGround(w, terrainHeightAt);
      const steady = w.code === 'KST-1106' ? null : spillProfile(w, null, ground);
      return {
        ...w,
        cs,
        sn,
        ground,
        steady,
        audio: {
          id: w,
          kind: 'weir',
          x: w.x,
          z: w.z,
          y: w.y + gateHeight(w),
          seed: 610 + i,
          range: 32,
          intensity: Math.min(0.95, 0.42 + w.width * 0.09),
        },
      };
    });
  const obj = new THREE.Object3D(),
    axis = new THREE.Vector3(),
    matrix = new THREE.Matrix4();
  const start = new THREE.Vector3(),
    finish = new THREE.Vector3(),
    prev = new THREE.Vector3(),
    next = new THREE.Vector3();
  const across = new THREE.Vector3(),
    normal = new THREE.Vector3();
  const counts = { fountains: sites.length, weirs: gates.length, running: 0, spills: 0 };
  let t = 0,
    wx = 0,
    wz = 0,
    nearest = null,
    nearestDistance,
    view;

  function local(target, site, x, y, z) {
    return target.set(site.x + x * site.cs + z * site.sn, site.y + y, site.z - x * site.sn + z * site.cs);
  }
  function put(mesh) {
    if (mesh.count === mesh.instanceMatrix.count) return;
    obj.updateMatrix();
    mesh.setMatrixAt(mesh.count++, obj.matrix);
  }
  function bead(x, y, z, r, stretch = 1) {
    obj.position.set(x, y, z);
    obj.quaternion.identity();
    obj.scale.set(r, r * stretch, r);
    put(batch.drops);
  }
  function line(a, b, r) {
    axis.subVectors(b, a);
    const len = axis.length();
    if (len < 0.0001) return;
    obj.quaternion.setFromUnitVectors(up, axis.multiplyScalar(1 / len));
    obj.position.lerpVectors(a, b, 0.5);
    obj.scale.set(r, len + 0.005, r);
    put(batch.jets);
  }
  function sheet(a, b, width, yaw) {
    if (batch.sheets.count === batch.sheets.instanceMatrix.count) return;
    across.set(Math.cos(yaw) * width, 0, -Math.sin(yaw) * width);
    axis.subVectors(b, a);
    normal.crossVectors(across, axis).normalize();
    matrix.makeBasis(across, axis, normal).setPosition((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    batch.sheets.setMatrixAt(batch.sheets.count++, matrix);
  }
  function rings(x, y, z, size) {
    obj.position.set(x, y, z);
    obj.rotation.set(-Math.PI / 2, Math.atan2(view.position.x - x, view.position.z - z), 0, 'YXZ');
    obj.scale.set(size, size, 1);
    put(batch.waves);
  }
  function cloud(center, size, seed, amount) {
    obj.quaternion.copy(view.quaternion);
    for (let i = 0; i < amount; i++) {
      const age = (t * (0.29 + 0.027 * (i % 6)) + i * 0.618 + seed) % 1;
      const a = i * 2.4 + seed,
        spread = size * (0.11 + 0.49 * age);
      const drift = age * age * Math.min(size, 1.8) * 0.096;
      obj.position.set(
        center.x + Math.cos(a) * spread + wx * drift,
        center.y + size * (0.18 + age * 0.72),
        center.z + Math.sin(a) * spread + wz * drift
      );
      const s = size * (0.95 + age) * Math.sin(Math.PI * age);
      obj.scale.set(s * 1.35, s, 1);
      put(batch.mist);
    }
  }
  function spray(site, jet, index, near) {
    local(start, site, ...jet.from);
    local(finish, site, ...jet.to);
    const rise = jet.rise * (1 + jet.pulse * Math.sin(t * 2.15 + index * 2.34));
    const peak = Math.max(start.y, finish.y) + rise;
    const ascent = Math.sqrt((peak - start.y) / 4.905);
    const duration = ascent + Math.sqrt((peak - finish.y) / 4.905);
    const dx = finish.x - start.x,
      dz = finish.z - start.z;
    const drift = site.plume ? Math.min(0.13, 0.013 * rise) : 0;
    const steps = near ? 12 : 6;
    prev.copy(start);
    for (let i = 1; i <= steps; i++) {
      const u = i / steps,
        age = u * duration;
      const wobble = jet.radius * 0.52 * Math.sin(i * 1.6 - t * 8 + index) * u;
      next.set(
        start.x + u * dx + wx * drift * u * u + wobble,
        peak - 4.905 * (age - ascent) ** 2,
        start.z + u * dz + wz * drift * u * u - wobble
      );
      line(prev, next, jet.radius * (1 - 0.35 * u));
      prev.copy(next);
    }
    const n = near ? (site.plume ? 23 : 8) : 5;
    for (let j = 0; j < n; j++) {
      const a = j * 2.4 + index,
        u = (t / duration + j * 0.618 + index * 0.217) % 1;
      const spread = u * (jet.radius * 3 + rise * 0.075) * (0.6 + 0.4 * Math.cos(a * 4));
      const y = peak - 4.905 * (u * duration - ascent) ** 2;
      bead(
        start.x + dx * u + spread * Math.cos(a) + wx * drift * u * u,
        y - spread * u * 0.12,
        start.z + dz * u + spread * Math.sin(a) + wz * drift * u * u,
        jet.radius * (0.6 + 0.28 * Math.sin(a)),
        1 + 1.6 * Math.abs(u - 0.5)
      );
    }
    if (!site.plume && near && site.id !== 'waterkunstwerk' && site.id !== 'museumplein-water') {
      rings(next.x, next.y + 0.012, next.z, 0.54);
    }
  }
  function fountain(site, distance) {
    const near = distance < (compact ? 45 : 95);
    for (let i = 0; i < site.jets.length; i++) spray(site, site.jets[i], i, near);
    for (const film of site.sheets) {
      local(start, site, ...film.from);
      local(finish, site, ...film.to);
      sheet(start, finish, film.width, (site.yaw ?? 0) + film.angle);
    }
    if (site.plume) {
      const level = site.y + (site.basin ? 0.39 : 0.023);
      rings(site.x, level, site.z, site.plume * 2.1);
      const n = near ? 44 : 15;
      for (let i = 0; i < n; i++) {
        const a = i * 2.4,
          u = (t * 2.5 + i * 0.613) % 1,
          d = site.plume * (0.34 + 0.2 * u);
        bead(
          site.x + d * Math.cos(a),
          level + site.plume * 0.26 * u * (1 - u),
          site.z + d * Math.sin(a),
          0.012 + site.plume * 0.004
        );
      }
    }
    // The mist comes in bursts. Fade the edges of the estimated 30-second cycle.
    const pulse = site.id === 'nevelstenen' ? clamp(Math.min((t % 30) + 0.2, 21 - (t % 30)) / 3, 0, 1) : 1;
    for (let i = 0; i < site.mist.length; i++) {
      const [x, y, z, size] = site.mist[i];
      local(start, site, x, y, z);
      cloud(start, size * pulse, i * 0.37, near ? (site.id === 'nevelstenen' ? 16 : 9) : 5);
    }
  }
  function spill(site, flow, near) {
    const { lip, drop, side, end, width } = flow;
    const h = lip - site.y;
    // The thin film rolls over the lip and accelerates, then breaks into white water.
    local(prev, site, 0, h + 0.006, site.type === 'gate' ? -0.14 : -0.37);
    for (let i = 0; i <= 5; i++) {
      const u = i / 5;
      local(next, site, 0, h - drop * u * u, side + (end - side) * u);
      sheet(prev, next, width, site.heading);
      prev.copy(next);
    }
    const n = Math.min(near ? 100 : 38, Math.ceil(width * (near ? 31 : 10)) + 8);
    for (let i = 0; i < n; i++) {
      const u = (t * (1.9 + (i % 4) * 0.19) + 0.618 * i) % 1;
      const a = width * (((i * 0.382) % 1) - 0.5);
      const height = Math.min(0.32, drop * 0.55) * 4 * u * (1 - u);
      local(start, site, a, h - drop + 0.028 + height * (0.45 + 0.44 * Math.sin(i)), end + u * 0.45 - 0.09);
      bead(start.x, start.y, start.z, 0.019 + 0.019 * (i % 3), 0.56 + u);
    }
    for (let j = 0, m = Math.ceil(width / 1.5); j < m; j++) {
      local(start, site, width * ((j + 0.5) / m - 0.5), h - drop + 0.023, end + 0.29);
      rings(start.x, start.y, start.z, Math.min(width, 1.8));
    }
  }
  function listen(source, distance) {
    if (distance < source.range && distance < nearestDistance) {
      nearest = source;
      nearestDistance = distance;
    }
  }
  return {
    root,
    colliders,
    treeClearance,
    counts,
    sites,
    get audioSource() {
      return nearest;
    },
    update(dt, camera, activity, weather, levels) {
      view = camera;
      const { x, y, z } = camera.position;
      t = clock.value = (t + Math.min(dt, 0.15)) % 3600;
      wx = clamp(weather.windX ?? 0, -10, 10);
      wz = clamp(weather.windZ ?? 0, -10, 10);
      nearest = null;
      nearestDistance = Infinity;
      counts.running = counts.spills = 0;
      for (const mesh of meshes) mesh.count = 0;
      const ice = weather.waterIce ?? 0,
        on = pumpsOn(activity, ice);
      for (const s of sites) {
        const d2 = (s.x - x) ** 2 + (s.z - z) ** 2 + (s.y - y) ** 2;
        const range = s.plume > 3 ? 430 : 175;
        s.group.visible = d2 < range * range;
        if (!on || !s.group.visible || (!s.plume && d2 > 120 * 120)) continue;
        if (s.id === 'nevelstenen' && t % 30 >= 21) continue;
        const distance = Math.sqrt(d2);
        fountain(s, distance);
        listen(s.audio, distance);
        counts.running++;
      }
      if (ice < 0.7)
        for (const gate of gates) {
          const d2 = (gate.x - x) ** 2 + (gate.z - z) ** 2 + (gate.y - y) ** 2;
          if (d2 > 125 * 125) continue;
          const flow = gate.steady ?? spillProfile(gate, levels, gate.ground);
          if (!flow) continue;
          spill(gate, flow, d2 < 45 * 45);
          listen(gate.audio, Math.sqrt(d2));
          counts.spills++;
        }
      for (const mesh of meshes) {
        mesh.visible = mesh.count > 0;
        if (!mesh.visible) continue;
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
