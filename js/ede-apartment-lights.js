import * as THREE from 'three/webgpu';
import { attribute, color, float, fract, mix, positionView, smoothstep, uv } from 'three/tsl';
import { apartmentLight, cityUniforms } from './tsl-materials.js';
import { civicGlass, paneCoverage } from './ede-civic-landmarks.js';
import { EDE_SKYLINE_LANDMARKS } from './ede-skyline-survey.js';
import { EDE_CENTRE_SKYLINE_LANDMARKS } from './ede-centre-skyline-survey.js';

// These models replace the normal BAG/OSM walls, including their window shader.
// Only the residential parts of mixed sites should inherit the home schedule.
export const apartmentSites = new Set([
  ...EDE_SKYLINE_LANDMARKS.filter(site => site.style !== 'mill').map(site => site.id),
  ...EDE_CENTRE_SKYLINE_LANDMARKS.map(site => site.id),
  'pegasus-flat', 'weerdestein-fox', 'victoria-vesta', 'victoria-veste',
  'akulaan-h2-h4', 'parkveste', 'kop-van-de-parkweg', 'hartogshof', 'oranjestaete',
  'de-verbinding', 'laathof', 'bellestein', 'waterzoom-kernhem', 'rembrandtlaan-hat',
  'de-maalderij-wekerom', 'westhoffhuis', 'historische-winkelpuien',
  'bergansiuskazerne', 'enka-bitterzoutloods', 'van-essenkazerne',
]);

function atlasGlass({ tiles, columns, size, frameWidth, frameHeight }) {
  // Match the half-width borders and full-width mullions in surveyedWindowBatch.
  const width = frameWidth / size;
  const x = fract(uv().x.mul(tiles)).sub(width / 2).div(1 - width);
  return paneCoverage(x, float(0), float(columns), float(width * columns / (2 * (1 - width))))
    .mul(paneCoverage(uv().y, float(frameHeight / size), float(1), float(0)));
}

function switchRank(position, i) {
  // Seed the whole opening once, independent of camera, draw order and time.
  let seed = Math.imul(Math.round(position.getX(i) * 100), 73856093)
    ^ Math.imul(Math.round(position.getY(i) * 100), 19349663)
    ^ Math.imul(Math.round(position.getZ(i) * 100), 83492791);
  seed = Math.imul(seed ^ seed >>> 16, 0x45d9f3b);
  return ((seed ^ seed >>> 16) >>> 0) / 4294967296;
}

export function lightApartments(model, site) {
  if (!apartmentSites.has(site.id)) return;
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    const { geometry, material } = mesh;
    const { position, civicWindowGrid: grid, shopRank } = geometry.attributes;
    const atlas = mesh.userData.windowAtlas;
    const panes = geometry.userData.apartmentPanes;
    if (!grid && !atlas && !panes) return;
    const ranks = new Float32Array(position.count).fill(2);
    let count = 0;
    function room(start, end) {
      ranks.fill(switchRank(position, start), start, end);
      count++;
    }
    if (grid) {
      // CivicBatch stores each window as two consecutive unindexed triangles.
      for (let i = 0; i < position.count; i += 3) {
        if (!grid.getX(i)) continue;
        const height = position.getY(i + 2) - position.getY(i);
        const library = site.id === 'westhoffhuis' && position.getY(i) < -2.30;
        if (!library && (!shopRank || shopRank.getX(i) < 0) && height >= 0.6 && height <= 3.2) room(i, i + 6);
        i += 3;
      }
    }
    if (atlas) for (let i = 0; i < position.count; i += 4) room(i, i + 4);
    if (panes) for (const [start, end, shared] of panes) {
      if (shared) ranks.fill(-1, start, end);
      else room(start, end);
    }
    if (!count && !panes?.length) return;
    geometry.setAttribute('apartmentRank', new THREE.BufferAttribute(ranks, 1));
    const rank = attribute('apartmentRank', 'float');
    let glass = float(1);
    if (atlas) glass = atlasGlass(atlas);
    if (grid) {
      const layout = attribute('civicWindowGrid', 'vec4');
      glass = layout.x.greaterThan(0).select(civicGlass(attribute('civicWindow', 'vec4'), layout), 1);
    }
    // Communal landings stay on independently of residents' bedtimes.
    const level = apartmentLight(rank);
    const on = rank.lessThan(0).select(cityUniforms.uFacadeLights.y.mul(0.76), smoothstep(rank, rank.add(0.04), level));
    const tint = mix(color(0xffb76b), color(0xfff0da), fract(rank.mul(43.7)));
    const power = fract(rank.mul(113.5)).mul(0.65).add(0.32);
    let glow = rank.lessThan(0).select(color(0xffedce).mul(0.48), tint.mul(power)).mul(on).mul(glass);
    if (mesh.userData.nearDetail && site.height >= 20 && !model.userData.landmarkLod) {
      mesh.userData.nearDetail = 400;
      glow = glow.mul(smoothstep(310, 400, positionView.z.negate()).oneMinus());
    }
    material.emissiveNode = material.emissiveNode ? material.emissiveNode.add(glow) : glow;
    mesh.userData.apartmentWindows = count;
  });
}
