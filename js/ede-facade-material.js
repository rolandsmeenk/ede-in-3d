import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, color, float, floor, Fn, fract, fwidth, If, length, mix, mx_noise_float,
  normalGeometry, normalWorld, normalWorldGeometry, positionGeometry, positionView, positionWorld, smoothstep, step, texture,
  uniform, vec2, vec3, vec4, vertexColor } from 'three/tsl';
import { apartmentLight, bumpNormal, cityUniforms, displayLight, filteredPulse, WALL_KINDS } from './tsl-materials.js';
import { isCorridorFacade } from './ede-facades.js';
import { applySnowMaterial } from './ede-snow.js';
import { bakeFacadeMaskAtlas, mipBytes } from './ede-facade-atlas.js';
import { roofSurfaceColor } from './ede-roof-surface.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

function makeTexture(data, width, height, name, mipmaps = false, format = THREE.RGBAFormat) {
  const result = new THREE.DataTexture(data, width, height, format, THREE.UnsignedByteType);
  result.name = name;
  result.generateMipmaps = mipmaps;
  result.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
  result.magFilter = mipmaps ? THREE.LinearFilter : THREE.NearestFilter;
  result.colorSpace = THREE.NoColorSpace;
  result.needsUpdate = true;
  return result;
}

export function createFacadeSurfaceTexture() {
  const side = 64, data = new Uint8Array(side * side * 4);
  const noise = (i, j) => ((Math.imul(i + 1262, 374761393) ^ Math.imul(j + 254, 668265263)) >>> 16) / 65535;
  const mod = (value, divisor) => value % divisor;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const row = y >> 3, brick = mod(x + (row % 2) * 8, 16), stone = mod(x + (row % 4) * 8, 32);
    const grain = noise(x, y);
    const i = (y * side + x) * 4;
    data[i] = mod(y, 8) === 0 || brick === 0 ? 146 : 213 + 27 * noise((x + (row % 2) * 8) >> 4, row) + 14 * grain;
    data[i + 1] = mod(y, 16) === 0 || stone === 0 ? 155 : 215 + 23 * noise((x + (row % 4) * 8) >> 5, row >> 1) + 13 * grain;
    data[i + 2] = mod(y, 8) === 0 ? 160 : 221 + 33 * noise(x >> 3, row);
    data[i + 3] = 224 + 30 * grain;
  }
  const surface = makeTexture(data, side, side, 'EdeTileableMasonry', true);
  surface.wrapS = surface.wrapT = THREE.RepeatWrapping;
  return { texture: surface, byteLength: mipBytes(side, side) };
}

export function createFacadeMaskTextures(baked, walls) {
  if (!baked) return null;
  const { data, displays, rooms, width, height, paletteData, paletteHeight, rows, rects, physical, ...stats } = baked;
  return {
    ...stats,
    texture: makeTexture(data, width, height, 'EdeFacadeMaskAtlas', true),
    displays: displays && makeTexture(displays, width, height, 'EdeDisplayMask', true, THREE.RedFormat),
    rooms: rooms && makeTexture(rooms, width / 2, Math.ceil(height / 2), 'EdeRoomSwitches', false, THREE.RedFormat),
    palette: makeTexture(paletteData, 4, paletteHeight, 'EdeFacadeFinishes'),
    rows: new Map([...rows].map(([index, row]) => [walls[index], row])),
    rects: new Map([...rects].map(([index, rect]) => [walls[index], rect])),
    physical: new Set([...physical].map(index => walls[index])),
  };
}

export function buildFacadeMaskAtlas(walls) {
  const bake = bakeFacadeMaskAtlas(walls);
  let step;
  do step = bake.next(); while (!step.done);
  return createFacadeMaskTextures(step.value, walls);
}

async function buildFacadeMaskAtlasIncrementally(walls, stillWanted) {
  const bake = bakeFacadeMaskAtlas(walls);
  let start = performance.now();
  let step;
  while (!(step = bake.next()).done) {
    if (performance.now() - start < 5) continue;
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!stillWanted()) return null;
    start = performance.now();
  }
  return createFacadeMaskTextures(step.value, walls);
}

export { buildFacadeMaskAtlasIncrementally };

export function projectFacadeUv(wall, rect, x, y, z, bottomY = wall.minY) {
  const dx = wall.b[0] - wall.a[0], dz = wall.b[1] - wall.a[1];
  const u = ((x - wall.a[0]) * dx + (z - wall.a[1]) * dz) / (dx * dx + dz * dz);
  const v = (y - bottomY) / wall.height;
  const assigned = isCorridorFacade(wall) || wall.wallType === 'shared' ||
    wall.layoutMeasured !== false && (!wall.openings.length || rect[2] > 0) ? 1 : 0;
  return [rect[0] + clamp(u, 0, 1) * rect[2], rect[1] + clamp(v, 0, 1) * rect[3], assigned];
}

// These are shared across streamed tiles and fallback footprint materials. Both maps
// must be ready before their finish replaces the existing procedural windows.
let residentialAtlas;
function residentialFacadeAtlas() {
  if (residentialAtlas) return residentialAtlas;
  const loader = new THREE.TextureLoader();
  const ready = uniform(0);
  let loaded = 0;
  const load = (name, space) => {
    const url = new URL('../assets/ede-residential-facades/' + name, import.meta.url);
    url.searchParams.set('v', 'four-door-roles');
    const map = loader.load(url.href, () => {
      if (++loaded === 2) ready.value = 1;
    }, undefined, () => console.warn('[facades] Could not load ' + name));
    map.colorSpace = space;
    return map;
  };
  residentialAtlas = { ready, albedo: load('color.webp', THREE.SRGBColorSpace), glass: load('glass.png', THREE.NoColorSpace) };
  return residentialAtlas;
}

// A wall selects its own ground-floor door bays. Short runs have an exact bit mask;
// longer runs encode a count distributed between the first and last selected bays.
const houseDoorRole = Fn(([doors, u, v]) => {
  const role = float(0).toVar();
  const bay = floor(u);
  If(doors.w.greaterThan(0).and(v.greaterThanEqual(0)).and(v.lessThan(1))
    .and(bay.greaterThanEqual(doors.x)).and(bay.lessThanEqual(doors.z)), () => {
    const offset = bay.sub(doors.x);
    If(doors.y.lessThan(0), () => {
      const span = doors.z.sub(doors.x);
      const intervals = doors.y.negate().sub(1);
      const nearest = floor(offset.mul(intervals).div(span.max(1)).add(0.5));
      const selected = floor(nearest.mul(span).div(intervals.max(1)).add(0.5));
      role.assign(selected.equal(offset).select(doors.w, 0));
    }).Else(() => {
      const selected = floor(doors.y.div(offset.clamp(0, 23).exp2())).mod(2);
      role.assign(selected.mul(doors.w));
    });
  });
  return role;
});

// Use the same window proportions and finishes for streamed BAG and fallback footprints.
function neighbourhoodWindows(masonry, layout, u, v, visible, entrance = float(0), eaves = float(1e6), motorway = false, pattern = null, plannedDoor = null) {
  const x = fract(u), y = fract(v);
  const depth = positionView.z.negate();
  const brickNear = float(1).sub(smoothstep(16, 48, depth)).mul(visible);
  const course = v.mul(layout.y).div(0.078);
  const brick = u.mul(layout.x).div(0.218).add(floor(course).mul(0.5));
  const joints = float(1).sub(filteredPulse(fract(course), 0.07, 0.93, fwidth(course))
    .mul(filteredPulse(fract(brick), 0.025, 0.975, fwidth(u).mul(layout.x).div(0.218))));
  const tone = mx_noise_float(vec3(floor(brick), floor(course), 3)).mul(0.14).add(1);
  const brickwork = mix(masonry.mul(tone), mix(masonry, color(0x9c8d7e), 0.5), joints.mul(0.55));
  const coating = pattern ? floor(pattern.round().div(1024)) : float(0);
  let base = mix(masonry, brickwork, brickNear);
  if (pattern) {
    // Render/wood/sheet/concrete replace the default mortar courses. Derivatives
    // are evaluated before any divergent control flow on the GPU.
    const horizontal = v.mul(layout.y).div(.17);
    const vertical = u.mul(layout.x).div(.28);
    const board = filteredPulse(fract(horizontal), .01, .06, fwidth(horizontal));
    const seam = filteredPulse(fract(vertical), .01, .08, fwidth(vertical));
    const panels = step(3.5, coating).mul(step(coating, 4.5));
    const timber = step(2.5, coating).mul(step(coating, 3.5));
    const texture = board.mul(timber).add(seam.mul(panels)).mul(brickNear);
    base = mix(base, masonry.mul(float(1).sub(texture.mul(.23))), step(1.5, coating));
  }
  const fw = fwidth(u), fh = fwidth(v);
  const left = float(0.5).sub(layout.z.mul(0.5)), right = float(1).sub(left);
  const top = layout.w.mul(0.5).add(0.53), bottom = float(1.06).sub(top);
  const near = float(1).sub(motorway ? smoothstep(245, 550, depth) : smoothstep(80, 180, depth)).mul(visible);
  const fitsUnderRoof = step(floor(v).add(top).mul(layout.y).add(0.12), eaves);
  const doorBay = plannedDoor ? entrance.max(step(0.5, plannedDoor)) : entrance;
  const opening = filteredPulse(x, left, right, fw).mul(filteredPulse(y, bottom, top, fh))
    .mul(step(0.01, layout.z)).mul(float(1).sub(doorBay)).mul(fitsUnderRoof).mul(near);
  const glass = filteredPulse(x, left.add(0.022), right.sub(0.022), fw)
    .mul(filteredPulse(y, bottom.add(0.022), top.sub(0.022), fh))
    .mul(float(1).sub(filteredPulse(x, 0.491, 0.509, fw))).mul(opening);
  const band = filteredPulse(y, 0.14, 0.22, fh).mul(step(0.8, layout.z)).mul(near);
  const door = filteredPulse(x, 0.32, 0.68, fw).mul(filteredPulse(y, 0, 0.77, fh)).mul(entrance).mul(near);
  const walls = mix(base, color(0xbbb5a9), band.mul(0.68));
  const frames = mix(walls, color(0xcec8b7), opening);
  let finish = mix(mix(frames, color(0x354652), glass), color(0x42423c), door);
  let pane = glass;
  if (plannedDoor) {
    // Keep an identifiable entry and glazing on older/unthemed houses and at distances
    // where the atlas fades. This also supplies the matching night-light mask.
    const baseFinish = finish;
    const plannedFinish = Fn(() => {
      const result = vec4(baseFinish.rgb, glass).toVar();
      If(plannedDoor.greaterThan(0), () => {
        const garden = step(1.5, plannedDoor);
        const halfWidth = mix(.475, .89, garden).div(layout.x.max(1)).min(.46);
        const head = float(2.15).div(layout.y.max(1)).min(.94);
        const left = float(.5).sub(halfWidth), right = float(.5).add(halfWidth);
        const doorway = filteredPulse(x, left, right, fw).mul(filteredPulse(y, .01, head, fh))
          .mul(near).mul(fitsUnderRoof);
        const inset = float(.06).div(layout.x.max(1));
        const jamb = filteredPulse(x, left.add(inset), right.sub(inset), fw);
        const leaf = jamb.mul(filteredPulse(y, .035, head.sub(.025), fh)).mul(doorway);
        const glazedLeaf = jamb.mul(filteredPulse(y, .085, head.sub(.057), fh));
        const split = float(1).sub(filteredPulse(x, .49, .51, fw));
        const frontLight = filteredPulse(x, left.add(inset.mul(2)), float(.5).sub(inset), fw)
          .mul(filteredPulse(y, .23, head.sub(.12), fh));
        const doorGlass = mix(frontLight, glazedLeaf.mul(split), garden).mul(doorway);
        const surface = mix(mix(mix(baseFinish, color(0xc9c5b5), doorway), color(0x48534c), leaf), color(0x354652), doorGlass);
        result.assign(vec4(surface.rgb, glass.max(doorGlass)));
      });
      return result;
    })().toVar();
    finish = plannedFinish.rgb;
    pane = plannedFinish.a;
  }
  if (!pattern) return { finish, glass: pane };
  const maps = residentialFacadeAtlas();
  const surface = Fn(() => {
    // Evaluate derivatives before divergent control flow and before wrapping by bay.
    // Four gutter pixels protect through mip 2.
    const footprint = fw.max(fh).mul(120).toVar();
    const lod = footprint.max(1).log2().min(2).toVar();
    const blend = maps.ready.mul(step(0.5, pattern)).mul(step(0.01, layout.z))
      .mul(step(0, v)).mul(fitsUnderRoof).mul(near).mul(float(1).sub(smoothstep(4, 12, footprint))).toVar();
    const result = vec4(finish.rgb, pane).toVar();
    If(blend.greaterThan(0), () => {
      const upper = step(1, v);
      // The ground floor keeps its own entrance and garden door, the upper
      // floors can use the separate window pattern for this era and house type.
      const code = pattern.round().mod(1024);
      const profiled = step(32, code);
      const index = mix(code.mod(32), floor(code.div(32)), profiled.mul(upper)).sub(1).clamp(0, 19);
      const groundRole = plannedDoor ? entrance.mul(2).max(step(.5, plannedDoor).mul(plannedDoor.add(1))) : entrance.mul(2);
      const role = mix(groundRole, 1, upper);
      const cell = vec2(index.mod(4).mul(4).add(role), float(4).sub(floor(index.div(4))));
      const uv = cell.mul(128).add(4).add(vec2(x, y).mul(120)).div(vec2(2048, 640));
      const albedo = texture(maps.albedo, uv).level(lod).rgb;
      const glazing = texture(maps.glass, uv).level(lod).r;
      const amount = profiled.mul(.28).add(step(.5, coating).mul(.12)).add(step(1.5, coating).mul(.36));
      const surface = mix(masonry.rgb, base.rgb, step(.5, coating));
      const local = mix(albedo, surface, amount.mul(float(1).sub(glazing)));
      result.assign(mix(result, vec4(local, glazing), blend));
    });
    return result;
  })().toVar();
  return { finish: surface.rgb, glass: surface.a };
}

export function displayEmission(glass, rank, height) {
  // The head of the window catches most of the light from the display rail.
  const falloff = smoothstep(0.14, 0.82, height).mul(0.5).add(0.19);
  return mix(color(0xffc78d), color(0xfff0d7), rank).mul(displayLight(rank)).mul(glass).mul(falloff);
}

const windowEmission = Fn(([glass, levelY, bay, interpolatedKey, display]) => {
  const glow = vec3(0).toVar();
  const levels = cityUniforms.uWindowLights;
  If(levels.x.add(levels.y).add(levels.z).greaterThan(0), () => {
    // Recover the exact 13-bit building seed before hashing. Even a small
    // interpolation error can otherwise change the switch inside one pane.
    const key = interpolatedKey.mul(8192).round().div(8192);
    const use = floor(key).mod(8);
    const storey = floor(levelY);
    const shop = use.equal(3).or(use.equal(4).and(storey.lessThan(1)));
    const office = use.equal(2);
    const building = fract(key);
    // Use a separate switch per bay, floor and elevation. A single high
    // building seed used to black out entire towers, or light every window.
    const facing = floor(normalWorldGeometry.x.mul(11).add(normalWorldGeometry.z.mul(31)).add(0.5));
    const seed = building.mul(8741.43).add(storey.mul(32.17)).add(bay.mul(15.61)).add(facing);
    const rank = fract(seed.sin().mul(43758.5453)).toVar();
    const other = cityUniforms.uRoomLights;
    const apartment = key.greaterThanEqual(8);
    const livingFloor = storey.lessThan(1).or(use.equal(4)).or(use.equal(6));
    const living = bay.mod(2).equal(0).select(levels.x, other.x);
    const residential = apartment.select(apartmentLight(rank), livingFloor.select(living, other.y));
    const homes = use.equal(5).or(use.equal(7)).select(residential.mul(0.55), residential);
    const level = shop.select(levels.z, office.select(levels.y, homes));
    const lit = smoothstep(rank, rank.add(0.04), level).mul(step(1, use));
    const warm = mix(color(0xffb76b), color(0xfff0da), fract(rank.mul(43.7)));
    const power = fract(rank.mul(113.5)).mul(0.65).add(0.32);
    const interior = office.select(color(0xdce9ff).mul(0.68), warm).mul(glass.sub(display)).mul(lit).mul(power);
    glow.assign(interior.add(displayEmission(display, building, levelY)));
  });
  return glow;
});

// BAG shops and mapped shops with homes above. Keep the residential schedule
// upstairs and the existing conservative schedule on unconfirmed mixed use.
function proceduralEmission(glass, storey, bay, key) {
  const use = floor(key).mod(8);
  const display = use.equal(3).or(use.greaterThanEqual(6)).and(floor(storey).equal(0)).select(glass, 0);
  return windowEmission(glass, storey, bay, key, display);
}

function metalCladding(u, y, code) {
  const panel = step(4.5, code).mul(float(1).sub(step(5.5, code)));
  const weathering = step(5.5, code);
  const rib = u.div(mix(0.48, 1.20, panel.max(weathering)));
  const course = y.div(mix(2.7, 1.28, panel));
  const seam = float(1).sub(filteredPulse(fract(rib), 0.027, 0.973, fwidth(rib)))
    .max(float(1).sub(filteredPulse(fract(course), 0.012, 0.988, fwidth(course))).mul(0.6));
  const shade = mx_noise_float(vec2(floor(rib), floor(course)).mul(0.51)).mul(weathering.mul(0.24).add(0.08));
  return float(1.01).add(shade).sub(seam.mul(0.29));
}

export function createEdeFacadeBoxMaterial({ layout, motorway, cladding }) {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.91 });
  const box = attribute('box', 'vec4'), faces = attribute('faces', 'vec4');
  const appearance = attribute('facadeAppearance', 'vec4');
  const wallLayout = layout ? vec4(...layout) : attribute('facadeLayout', 'vec4');
  // The packed instance attribute carries the shed flag and residential pattern ID.
  const treatment = layout ? null : attribute('facadeShed', 'vec2');
  const shed = treatment?.x ?? float(0);
  const kind = mix(faces.z, faces.w, step(0, normalGeometry.z));
  const visible = step(0.5, normalGeometry.z.abs()).mul(step(kind, WALL_KINDS.rear));
  const pier = box.x.mul(0.2).min(0.38);
  const width = box.x.sub(pier.mul(2));
  const bays = mix(floor(width.div(wallLayout.x).add(0.5)).max(1), 1, shed);
  const along = positionGeometry.x.add(0.5).mul(box.x).sub(pier);
  const u = along.div(width).mul(bays);
  const nominalHeight = mix(wallLayout.y, appearance.w, step(0.1, appearance.w));
  const storeys = floor(box.y.div(nominalHeight).add(0.4)).max(1);
  const v = positionGeometry.y.add(0.5).mul(storeys);
  const entrance = step(kind.sub(WALL_KINDS.entry).abs(), 0.1).mul(step(u, 1)).mul(step(v, 1));
  const grain = mx_noise_float(positionWorld.mul(0.7)).mul(0.1).add(0.95);
  const hasEntrance = shed.max(wallLayout.z.greaterThan(0).select(1, 0));
  const plannedDoor = layout ? null : houseDoorRole(attribute('houseDoors', 'vec4'), u, v);
  const windows = neighbourhoodWindows(appearance.xyz.mul(grain), wallLayout, u, v,
    visible.mul(step(0, along)).mul(step(along, width)), entrance.mul(hasEntrance), float(1e6), motorway, treatment?.y, plannedDoor);
  material.colorNode = windows.finish;
  if (!layout || layout[2] > 0) {
    material.emissiveNode = proceduralEmission(windows.glass, v, floor(u), attribute('windowKey', 'float'));
  }
  if (cladding) {
    const lineRange = float(1).sub(smoothstep(100, 360, positionView.z.negate())).mul(visible);
    const finish = metalCladding(along, positionWorld.y, float(cladding));
    const walls = mix(appearance.xyz.mul(grain), appearance.xyz.mul(finish), lineRange);
    material.colorNode = mix(walls, material.colorNode, layout[2] > 0 ? 0.75 : 0);
  }
  return material;
}

export function createBagFacadeMaterial(atlas = null, surfaceTexture = null, useBuildingProfiles = true) {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const grain = mx_noise_float(positionWorld.mul(0.7)).mul(0.1).add(0.95);
  const masonry = vertexColor().mul(grain);
  let procedural = masonry;
  let proceduralGlow, measuredGlow;
  const atlasUv = atlas ? attribute('facadeUv', 'vec3') : null;
  if (useBuildingProfiles) {
    const wall = step(normalWorld.y.abs(), 0.35);
    const along = positionWorld.x.mul(normalWorld.z.abs()).add(positionWorld.z.mul(normalWorld.x.abs()));
    const height = attribute('buildingHeight', 'float');
    const u = along.div(3.1), v = height.div(3.2);
    const above = step(2.6, height);
    const win = smoothstep(0.18, 0.22, fract(u)).mul(smoothstep(0.82, 0.78, fract(u)))
      .mul(smoothstep(0.34, 0.38, fract(v))).mul(smoothstep(0.82, 0.78, fract(v))).mul(wall).mul(above);
    const generic = masonry.mul(float(1).sub(win.mul(0.55)));
    const layout = attribute('edeFacadeLayout', 'vec4');
    const bay = attribute('edeFacadeBay', 'vec4');
    const hasLayout = step(0.1, layout.x);
    const storey = height.div(mix(3.2, layout.y, hasLayout));
    const entrance = step(bay.w, -0.5).mul(step(0, storey)).mul(step(storey, 1)).mul(step(bay.x, 1));
    const pattern = atlasUv ? bay.w.abs().mul(atlasUv.z.lessThan(0.5).select(1, 0)) : bay.w.abs();
    const plannedDoor = houseDoorRole(attribute('houseDoors', 'vec4'), bay.x, storey);
    const local = neighbourhoodWindows(masonry, layout, bay.x,
      storey, wall.mul(step(0.15, height)), entrance, bay.y, false, pattern, plannedDoor);
    procedural = mix(generic, local.finish, hasLayout);
    proceduralGlow = proceduralEmission(mix(win, local.glass, hasLayout), storey,
      floor(mix(u, bay.x, hasLayout)), bay.z);
    measuredGlow = (glass, display) => {
      const label = atlas.rooms ? texture(atlas.rooms, atlasUv.xy).r.mul(255).round() : float(0);
      const floorId = label.greaterThan(0).select(step(128, label), storey);
      return windowEmission(glass, floorId, label.sub(1).max(0), bay.z, display);
    };
  }
  material.colorNode = roofSurfaceColor(procedural);
  material.emissiveNode = proceduralGlow ?? null;
  if (!atlas) return applySnowMaterial(material);

  const style = attribute('facadeStyle', 'vec3');
  const relief = attribute('facadeRelief', 'vec2');
  const distance = length(positionGeometry.sub(cameraPosition));
  const shape = float(1).sub(smoothstep(18, 42, distance));
  material.positionNode = positionGeometry.add(vec3(relief.x, 0, relief.y).mul(shape));

  const viewDistance = positionView.z.negate();
  const assigned = step(0.5, atlasUv.z);
  const masked = assigned.mul(float(1).sub(step(1.5, atlasUv.z)));
  const trim = step(2.5, atlasUv.z);
  material.maskNode = trim.lessThan(0.5).or(viewDistance.lessThan(37));
  const finish = index => texture(atlas.palette, vec2((index + 0.5) / 4, style.z));
  const glazing = finish(0);
  const encoded = glazing.a.mul(255).round();
  const motorway = step(15.5, encoded);
  const masonryCode = encoded.sub(motorway.mul(16));
  const near = float(1).sub(atlas.motorway
    ? mix(smoothstep(100, 220, viewDistance), smoothstep(245, 550, viewDistance), motorway)
    : smoothstep(100, 220, viewDistance));
  const masks = texture(atlas.texture, atlasUv.xy).mul(masked.mul(near));
  const door = masks.g;
  const glass = masks.r.min(float(1).sub(door));
  if (measuredGlow) {
    const display = atlas.displays ? texture(atlas.displays, atlasUv.xy).r.min(glass) : float(0);
    material.emissiveNode = mix(proceduralGlow, measuredGlow(glass, display), assigned);
  }
  const frame = masks.b.min(float(1).sub(glass.add(door)).max(0));
  const sill = masks.a.min(float(1).sub(glass.add(door).add(frame)).max(0));
  const bare = float(1).sub(glass.add(door).add(frame).add(sill)).max(0);
  const pattern = texture(surfaceTexture, style.xy.mul(vec2(1 / 1.04, 1 / 0.64)));
  const brick = step(0.5, masonryCode).mul(float(1).sub(step(1.5, masonryCode)));
  const stone = step(1.5, masonryCode).mul(float(1).sub(step(2.5, masonryCode)));
  const metal = step(3.5, masonryCode);
  const cladding = step(2.5, masonryCode).mul(float(1).sub(metal));
  const textureGrain = pattern.a.mul(float(1).sub(brick.add(stone).add(cladding)))
    .add(pattern.r.mul(brick)).add(pattern.g.mul(stone)).add(pattern.b.mul(cladding));
  const materialRange = float(1).sub(smoothstep(35, 95, viewDistance)).mul(assigned).mul(float(1).sub(trim));
  const textureBlend = mix(1, textureGrain.mul(0.32).add(0.72), materialRange.mul(float(1).sub(metal)));
  let wallRgb = mix(procedural, masonry, assigned).mul(textureBlend).mul(bare);
  if (atlas.metal) {
    const metalRange = float(1).sub(smoothstep(140, 420, viewDistance)).mul(assigned).mul(metal);
    wallRgb = wallRgb.mul(mix(1, metalCladding(style.x, style.y, masonryCode), metalRange));
  }
  material.colorNode = roofSurfaceColor(wallRgb.add(glazing.rgb.mul(glass)).add(finish(1).rgb.mul(door))
    .add(finish(2).rgb.mul(frame).mul(0.82)).add(finish(3).rgb.mul(sill)));
  material.roughnessNode = bare.mul(0.92).add(glass.mul(0.2)).add(door.mul(0.59))
    .add(frame.mul(0.62)).add(sill.mul(0.67));
  material.metalnessNode = glass.mul(0.20).add(frame.mul(0.02));
  const close = float(1).sub(smoothstep(8, 35, viewDistance));
  material.normalNode = bumpNormal(frame.mul(0.003).add(sill.mul(0.007))
    .add(textureGrain.sub(0.9).mul(materialRange).mul(bare).mul(0.003)).mul(close));
  return applySnowMaterial(material);
}
