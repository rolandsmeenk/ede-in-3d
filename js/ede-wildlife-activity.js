// Habitat checks use in-scene land cover and broad scenic districts, with no occurrence coordinates.
const GINKEL = [4120, 1100, 1550];
const PLANKEN_WAMBUIS = [[4540, -2750, 720], [7519, 122, 950], [7856, 1704, 720]];
const TAU = 2 * Math.PI;

// Viewpoints follow mapped paths. Sites are centres of simulated movements, never observations.
const pondPath = { x: -3075.7, z: 623 };
const sandTrack = { x: 1403.3, z: -6202.3 };
// Look past the east edge of the screen, clear of the wall's sight collider.
const reemstScreen = { x: 7525.25, z: 125.1 };
export const WILDLIFE_GUIDE = {
  peregrine: {
    name: 'Peregrine falcon', hint: 'ENKA · Look high above the large chimney in daylight.',
    landmark: 'grote-enka-schoorsteen', town: true, heading: -.95, pitch: -.78, preview: '2026-07-12T12:00',
  },
  skylark: {
    name: 'Skylark', hint: 'Ginkelse Heide · Above open heath on spring and early summer mornings.',
    landmark: 'vensters-op-het-verleden', heading: .45, preview: '2026-05-12T10:00',
  },
  butterfly: {
    name: 'Heathland butterfly', hint: 'Ginkelse Heide · Look low near sand and grass on warm, calm summer days.',
    landmark: 'vensters-op-het-verleden', heading: .4, preview: '2026-08-03T13:00',
  },
  nightjar: {
    name: 'Nightjar', hint: 'De Ginkel or Planken Wambuis · Watch the forest edge at dusk from May to mid-August.',
    landmark: 'valenberg', heading: .5, preview: '2026-06-06T22:00',
  },
  'red-deer': {
    name: 'Red deer', hint: 'Planken Wambuis · Look for an evening crossing at the woodland edge.',
    landmark: 'valenberg', heading: -1, preview: '2026-07-11T20:45',
  },
  'wild-boar': {
    name: 'Wild boar', hint: 'Planken Wambuis · Wait near the tree line around sunset.',
    landmark: 'valenberg', heading: -.12, preview: '2026-07-07T20:45',
  },
  wolf: {
    name: 'Grey wolf', hint: 'Veluwe · A rare dusk crossing in open country. Watch from at least 100 m away.',
    landmark: 'valenberg', heading: 2.24, preview: '2026-07-02T20:45',
  },
  fox: {
    name: 'Red fox', hint: 'Wekeromse Zand or Planken Wambuis · Watch for a white tail tip at dawn or dusk.',
    viewpoint: { x: 1313.7, z: -6153.8 }, heading: 2.8, pitch: .04, preview: '2026-07-12T20:50',
    site: { x: 1325, z: -6171, range: 95 },
  },
  'roe-deer': {
    name: 'Roe deer', hint: 'Wekeromse Zand or Planken Wambuis · Scan low vegetation early in the morning.',
    viewpoint: { x: 1296.7, z: -6174.6 }, heading: -1.23, preview: '2026-07-12T06:45',
    site: { x: 1269, z: -6171, range: 105 },
  },
  badger: {
    name: 'Badger', hint: 'Wekeromse Zand · On some quiet evenings, look for a striped face near the trees.',
    viewpoint: { x: 1449.6, z: -6200.2 }, heading: -.58, pitch: .04, preview: '2026-07-12T21:15',
    site: { x: 1436, z: -6187, range: 75 },
  },
  'sand-lizard': {
    name: 'Sand lizard', hint: 'Wekeromse Zand · Look close to the track on warm, sunny days.',
    viewpoint: sandTrack, heading: -2.57, pitch: .19, preview: '2026-07-12T09:00',
    site: { x: 1401, z: -6208, range: 19 },
  },
  'water-bat': {
    name: 'Daubenton’s bat', hint: 'Kernhem · Watch low over the pond on mild summer evenings.',
    viewpoint: { x: -1263.1, z: -573 }, town: true, heading: 1.76, pitch: .07, preview: '2026-07-12T21:32',
    site: { x: -1247, z: -575, range: 75, pond: 'water24' },
  },
  'long-eared-bat': {
    name: 'Brown long-eared bat', hint: 'Huis Kernhem · Look for turns between the trees around dusk.',
    viewpoint: { x: -991.5, z: -755.4 }, town: true, heading: -1.60, pitch: -.43, preview: '2026-07-12T21:32',
    site: { x: -1002.3, z: -759.8, range: 70 },
  },
  heron: {
    name: 'Grey heron', hint: 'Veldhuizerbos · Check the shallows for a still grey silhouette.',
    viewpoint: pondPath, town: true, heading: 1.56, pitch: .04, preview: '2026-05-04T10:00',
    site: { x: -3058, z: 626.9, range: 110, pond: 'water65' },
  },
  gadwall: {
    name: 'Gadwall', hint: 'Veldhuizerbos · Watch a pair paddling around the pond in daylight.',
    viewpoint: pondPath, town: true, heading: .79, pitch: .04, preview: '2026-05-04T11:00',
    site: { x: -3052, z: 639, range: 90, pond: 'water65' },
  },
  coot: {
    name: 'Eurasian coot', hint: 'Veldhuizerbos · Follow the white bill. Wait for the bird to resurface after a dive.',
    viewpoint: { x: -3076.2, z: 616.5 }, town: true, heading: 1.79, pitch: .06, preview: '2026-05-04T12:00',
    site: { x: -3055, z: 616, range: 80, pond: 'water65' },
  },
  buzzard: {
    name: 'Common buzzard', hint: 'Veldhuizerbos · Look high for broad wings circling above the pond.',
    viewpoint: pondPath, town: true, heading: .73, pitch: -.82, preview: '2026-05-04T13:00',
    site: { x: -3044, z: 630, range: 210 },
  },
  kestrel: {
    name: 'Common kestrel', hint: 'Veldhuizerbos · Watch for a hovering bird with a fanned tail.',
    viewpoint: { x: -3075.3, z: 634.5 }, town: true, heading: 1.79, pitch: -.54, preview: '2026-05-04T14:00',
    site: { x: -3040, z: 636, range: 160 },
  },
  stonechat: {
    name: 'European stonechat', hint: 'Ginkelse Heide · Scan the tips of low shrubs for an orange breast in spring.',
    viewpoint: { x: 4219.8, z: 1074.5 }, heading: -.91, preview: '2026-05-10T09:00',
    site: { x: 4211, z: 1079, range: 45 },
  },
  'lesser-spotted-woodpecker': {
    name: 'Lesser spotted woodpecker', hint: 'De Ginkel · Check tree trunks near the nature centre for a tiny black-and-white climber.',
    viewpoint: { x: 4014.4, z: 337.6 }, heading: -1.31, pitch: -.05, preview: '2026-05-10T11:00',
    site: { x: 4007.6, z: 338, range: 38 },
  },
  'red-squirrel': {
    name: 'Red squirrel', nl: 'eekhoorn', hint: 'Wekeromse Zand · Follow the red tail up a trunk and across the gap between branches.',
    viewpoint: { x: 1506.5, z: -6115.9 }, heading: 1.20, pitch: -.13, preview: '2026-06-14T09:30',
    site: { x: 1514, z: -6113, range: 49 },
  },
  'brown-hare': {
    name: 'European hare', nl: 'haas', hint: 'Schampsteeg · Watch for long black-tipped ears and a sprint through the meadow at dawn or dusk.',
    viewpoint: { x: -4090, z: -1155.3 }, heading: -.047, pitch: .067, preview: '2026-06-14T06:35',
    site: { x: -4091, z: -1134, range: 90 },
  },
  kingfisher: {
    name: 'Common kingfisher', nl: 'ijsvogel', hint: 'Veldhuizerbos · A blue flash dives from a branch above the pond. Wait for it to surface.',
    viewpoint: { x: -3086.3, z: 528.52 }, town: true, heading: 1.45, pitch: .178, preview: '2026-05-04T10:30',
    site: { x: -3077.5, z: 529.6, range: 48, pond: 'water65' },
  },
  'pine-marten': {
    name: 'Pine marten', nl: 'boommarter', hint: 'Planken Wambuis · Look up for a golden throat and a long tail moving along the branches around dusk.',
    viewpoint: { x: 7503.2, z: 200.1 }, heading: 1.346, pitch: -.4, preview: '2026-07-12T20:33',
    site: { x: 7510.2, z: 201.7, range: 64 },
  },
  'black-woodpecker': {
    name: 'Black woodpecker', nl: 'zwarte specht', hint: 'Wekeromse Zand · Find a large black bird hammering a tree trunk in daylight.',
    viewpoint: { x: 1570.1, z: -6126.9 }, heading: 1.993, pitch: .006, preview: '2026-06-14T10:00',
    site: { x: 1577, z: -6130, range: 58 },
  },
  nuthatch: {
    name: 'Eurasian nuthatch', nl: 'boomklever', hint: 'Huis Kernhem · Watch for a blue-grey bird creeping headfirst down a tree.',
    viewpoint: { x: -991.5, z: -755.4 }, town: true, heading: -.951, pitch: .005, preview: '2026-05-04T09:00',
    site: { x: -997.1, z: -751.4, range: 43 },
  },
  'alpine-newt': {
    name: 'Alpine newt', nl: 'alpenwatersalamander', hint: 'Wekeromse Zand · Look close to the pool edge on mild spring days for a rippling blue tail.',
    viewpoint: { x: 452.1, z: -6371.9 }, heading: -1.544, pitch: .34, preview: '2026-05-10T12:15',
    site: { x: 444.6, z: -6371.7, range: 23, pond: 'north-water100' },
  },
  'green-woodpecker': {
    name: 'Green woodpecker', nl: 'groene specht', hint: 'Planken Wambuis · Scan the ground beside the trail for a red crown bobbing among the leaves.',
    viewpoint: { x: 7505.9, z: 210.5 }, heading: -2.039, pitch: .185, preview: '2026-05-04T11:00',
    site: { x: 7498, z: 206.5, range: 51 },
  },
  'new-forest-pony': {
    name: 'New Forest pony', nl: 'New Forest-pony', hint: 'Planken Wambuis · Look out from Nieuw Reemst towards the chestnut ponies grazing together.',
    viewpoint: reemstScreen, heading: -2.531, pitch: .034, preview: '2026-06-14T11:45',
    site: { x: 7501.4, z: 91, range: 157, count: 3 },
  },
  sayaguesa: {
    name: 'Sayaguesa cattle', nl: 'sayaguesa-rund Spaanse runderen', hint: 'Planken Wambuis · From Nieuw Reemst, watch the long horns rise as the cattle chew the cud.',
    viewpoint: reemstScreen, heading: 3.005, pitch: .042, preview: '2026-06-14T14:00',
    site: { x: 7530.5, z: 87, range: 157, count: 2 },
  },
};

// Leave space for the pedestrian teleport clearance at the end railing.
export function valenbergViewpoint(deck) {
  const [left, endLeft, , right] = deck.outer;
  return {
    x: (left.x + right.x) / 2 + (endLeft.x - left.x) / 4,
    z: (left.z + right.z) / 2 + (endLeft.z - left.z) / 4,
    y: deck.height(),
  };
}

export function wildlifeHash(seed) {
  const value = Math.sin(seed * 47.17 + 13.53) * 43758.5453;
  return value - Math.floor(value);
}

function within(x, z, [cx, cz, radius]) {
  return (x - cx) ** 2 + (z - cz) ** 2 <= radius ** 2;
}

export function wildlifeActivity({ date, calendar, season, minute, sunElevation, weather, windSpeed, temperature } = {}) {
  const monthDay = calendar === false && season === 'summer' ? 712 : Number(date?.slice(5).replace('-', ''));
  const seed = Number(date?.replaceAll('-', ''));
  const afternoon = minute >= 12 * 60;
  const dusk = afternoon && sunElevation >= -11 && sunElevation <= 10;
  const dry = weather === 'dry';
  const chance = wildlifeHash(seed);
  const daylight = sunElevation > 0 && weather !== 'snow';
  const flying = daylight && weather !== 'rain';
  const bats = monthDay >= 401 && monthDay <= 1031 && afternoon && sunElevation <= 2
    && sunElevation >= -15 && dry && temperature >= 10 && !(windSpeed > 30);
  const morning = !afternoon && sunElevation >= -3 && sunElevation <= 14;
  return {
    peregrine: flying,
    fox: (morning || dusk) && weather !== 'snow',
    'roe-deer': morning && weather !== 'snow',
    badger: dusk && sunElevation <= 5 && dry && chance > .72,
    'sand-lizard': monthDay >= 401 && monthDay <= 930 && dry && sunElevation >= 24 && temperature >= 16,
    'water-bat': bats,
    'long-eared-bat': bats,
    heron: daylight,
    gadwall: daylight,
    coot: daylight,
    buzzard: flying && sunElevation > 12,
    kestrel: flying && !(windSpeed > 40),
    stonechat: monthDay >= 301 && monthDay <= 1031 && flying,
    'lesser-spotted-woodpecker': flying,
    'red-squirrel': flying,
    'brown-hare': (morning || dusk) && weather !== 'snow',
    kingfisher: flying && weather !== 'frost',
    'pine-marten': dusk && dry,
    'black-woodpecker': flying,
    nuthatch: daylight,
    'alpine-newt': daylight && monthDay >= 301 && monthDay <= 731 && temperature >= 9,
    'green-woodpecker': daylight,
    'new-forest-pony': sunElevation > -3,
    sayaguesa: sunElevation > -3,
    skylark: monthDay >= 301 && monthDay <= 715 && sunElevation > 5
      && minute < 16 * 60 && (dry || weather === 'frost') && !(windSpeed > 37),
    nightjar: monthDay >= 501 && monthDay <= 815 && afternoon && sunElevation <= -1.5
      && sunElevation >= -12 && dry && !(windSpeed > 25),
    butterfly: monthDay >= 624 && monthDay <= 910 && dry && sunElevation >= 15
      && temperature >= 17 && windSpeed >= 0 && windSpeed <= 25,
    mammal: !dusk || weather === 'snow' ? null
      : chance < .065 ? 'wolf' : chance <= .27 ? null : chance < .64 ? 'red-deer' : 'wild-boar',
    antlers: monthDay >= 701 || monthDay <= 306,
    grazingDay: monthDay >= 301 && monthDay <= 1130 && weather !== 'snow',
    seed,
  };
}

const speciesHabitat = {
  skylark: (x, z, habitatAt) => {
    if (!within(x, z, GINKEL)) return false;
    const site = habitatAt(x, z);
    return site.heath && !site.woodland && !site.edge;
  },
  nightjar: (x, z, habitatAt) => {
    return (within(x, z, GINKEL) || PLANKEN_WAMBUIS.some(area => within(x, z, area))) && habitatAt(x, z).edge;
  },
  butterfly: (x, z, habitatAt) => {
    if (!within(x, z, GINKEL)) return false;
    const site = habitatAt(x, z);
    if (site.woodland || site.pavement || !(site.heath || site.sand)) return false;
    return [0, 1, 2, 3].some(i => {
      const nearby = habitatAt(x + 17 * Math.cos(i * TAU / 4), z + 17 * Math.sin(i * TAU / 4));
      return site.heath && (nearby.sand || nearby.grass || nearby.edge) || site.sand && nearby.heath;
    });
  },
  mammal: (x, z, habitatAt) => {
    if (!PLANKEN_WAMBUIS.some(area => within(x, z, area))) return false;
    const site = habitatAt(x, z);
    return site.edge && !site.pavement;
  },
  wolf: (x, z, habitatAt) => {
    if (!within(x, z, GINKEL) && !PLANKEN_WAMBUIS.some(area => within(x, z, area))) return false;
    const site = habitatAt(x, z);
    return (site.heath || site.grass || site.sand) && !site.woodland && !site.pavement;
  },
};

const distances = {
  skylark: [26, 58, 100],
  nightjar: [38, 75, 130],
  butterfly: [3.3, 6.5, 12],
  mammal: [22, 44, 75],
  wolf: [130, 155, 180],
};

// Anchor an encounter in terrain. A fixed world-cell angle orders the habitat samples on each visit.
export function findWildlifeSite(kind, camera, habitatAt, seed) {
  const site = WILDLIFE_GUIDE[kind]?.site;
  if (site) {
    if (within(camera.x, camera.z, [site.x, site.z, site.range])) return site;
    // At Planken Wambuis, reuse the existing search for a woodland-edge crossing.
    if ((kind === 'fox' || kind === 'roe-deer') && PLANKEN_WAMBUIS.some(area => within(camera.x, camera.z, area))) {
      return findWildlifeSite('mammal', camera, habitatAt, seed + (kind === 'fox' ? 5 : 11));
    }
    return null;
  }
  // The falcon circles the ENKA district, independent of the heathland raster.
  if (kind === 'peregrine') return within(camera.x, camera.z, [558, 2648, 205]) ? { x: 558, z: 2648 } : null;
  const [near, mid, far] = distances[kind];
  const start = wildlifeHash(seed + Math.floor(camera.x / near) * 41 + Math.floor(camera.z / near) * 97) * TAU;
  for (const distance of [near, mid, far]) for (let i = 0; i < 9; i++) {
    const angle = start + i * TAU / 9;
    const x = camera.x + Math.cos(angle) * distance;
    const z = camera.z + Math.sin(angle) * distance;
    if (!speciesHabitat[kind](x, z, habitatAt)) continue;
    if (kind === 'mammal' || kind === 'wolf') {
      // Check the whole crossing stays in the same habitat.
      for (let j = 0; j < 8; j++) {
        const heading = j * TAU / 8;
        const dx = Math.sin(heading) * 20, dz = Math.cos(heading) * 20;
        if (Math.abs(dx * Math.sin(angle) - dz * Math.cos(angle)) < 10) continue;
        if (speciesHabitat[kind](x + dx / 2, z + dz / 2, habitatAt)
            && speciesHabitat[kind](x + dx, z + dz, habitatAt)) {
          return { x, z, heading, dx, dz };
        }
      }
      continue;
    }
    return { x, z };
  }
  return null;
}
