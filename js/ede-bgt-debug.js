import * as THREE from 'three/webgpu';
import { indexPathPaving } from './ede-path-paving.js';

const REACH = 250;
const colors = {
  foot: 0x16b78c, bikes: 0x3265d7, motor: 0x996c49, island: 0xffd24b, access: 0xa581cb,
};

// Draw the original footprint (including holes), independently of the OSM
// geometry and any paths fitted to it. Only tessellate near the camera.
export function createBgtDebug(scene, surfaces, heightAt, onCoverage) {
  const material = new THREE.MeshBasicNodeMaterial({ vertexColors: true, side: THREE.DoubleSide,
    transparent: true, opacity: 0.6, depthWrite: false, fog: false, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.name = 'BGT paving debug';
  mesh.visible = false;
  mesh.renderOrder = 3;
  scene.add(mesh);
  const tints = Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, new THREE.Color(v)]));
  let enabled = false, index, lastX = Infinity, lastZ = Infinity;

  function update({ x, z }) {
    if (!enabled || Math.hypot(x - lastX, z - lastZ) < 40) return;
    lastX = x;
    lastZ = z;
    index ??= indexPathPaving(surfaces, true);
    const positions = [], rgb = [];
    // Split long edges so triangles follow the terrain over sloping streets.
    function triangle(a, b, c, tint) {
      if (Math.max(a.x, b.x, c.x) < x - REACH || Math.min(a.x, b.x, c.x) > x + REACH ||
          Math.max(a.y, b.y, c.y) < z - REACH || Math.min(a.y, b.y, c.y) > z + REACH) return;
      const ab = a.distanceToSquared(b), bc = b.distanceToSquared(c), ca = c.distanceToSquared(a);
      if (Math.max(ab, bc, ca) > 8 ** 2) {
        if (bc >= ab && bc >= ca) [a, b, c] = [b, c, a];
        else if (ca >= ab) [a, b, c] = [c, a, b];
        const mid = a.clone().lerp(b, 0.5);
        triangle(a, mid, c, tint);
        triangle(mid, b, c, tint);
        return;
      }
      for (const point of [a, b, c]) {
        point.groundY ??= heightAt(point.x, point.y) + 0.23;
        positions.push(point.x, point.groundY, point.y);
        rgb.push(tint.r, tint.g, tint.b);
      }
    }
    for (const { rings, use } of index.nearby(x, z, REACH)) {
      const outlines = rings.map(ring => {
        const points = [];
        for (let i = 0; i < ring.length; i += 2) points.push(new THREE.Vector2(ring[i], ring[i + 1]));
        return points;
      });
      const faces = THREE.ShapeUtils.triangulateShape(outlines[0], outlines.slice(1));
      const points = outlines.flat();
      for (const [a, b, c] of faces) triangle(points[a], points[b], points[c], tints[use]);
    }
    mesh.geometry.dispose();
    mesh.geometry = new THREE.BufferGeometry();
    mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
    mesh.visible = positions.length > 0;
    onCoverage?.(mesh.visible);
  }

  return {
    update,
    setEnabled(value) {
      enabled = value;
      if (!enabled) mesh.visible = false;
      lastX = Infinity;
    },
    conflicts(mode, track, x, z) {
      if (!enabled || !index || track.structure || track.layer || track.crossing || track.kind === 'connector') return false;
      const use = index.at(x, z);
      if (!use || use === mode || use === 'access') return false;
      if (mode === 'foot') return !['steps', 'bridleway', 'track', 'square'].includes(track.kind);
      return mode === 'bikes' && !(track.kind === 'lane' && use === 'motor');
    },
  };
}
