// The inventory keeps its eight EDT groups. For rendering, split group 1 by
// foliage type. These indices are shared by the tree shader and the canopy grid.
export const EVERGREEN = Object.freeze({
  conifer: 1, pine: 8, spruce: 9, fir: 10, cypress: 11,
  yew: 12, holly: 13, holmOak: 14, silverberry: 15
});

const evergreenModels = new Map([
  ['scots-pine', EVERGREEN.pine], ['spruce', EVERGREEN.spruce],
  ['douglas-fir', EVERGREEN.fir], ['conifer', EVERGREEN.conifer]
]);

// The first five models are the original EDT families. The extra profiles reuse their bark,
// leaf atlas and distant silhouettes, with separate trunks, scaffold limbs, twigs and foliage.
const baseFamilies = [
  { name: 'plane', crownRatio: .7, season: 4 },
  { name: 'locust', crownRatio: .75, season: 2 },
  { name: 'elm', crownRatio: .57, season: 6 },
  { name: 'conifer', crownRatio: .38, season: 1 },
  { name: 'scots-pine', crownRatio: .5, season: 1 }
];

export function regionalTreeProfiles(geometry = []) {
  const models = baseFamilies.map((profile, family) => ({
    ...geometry[family], ...profile, family, style: Math.min(family, 3)
  }));
  function add(name, family, season, crownRatio, tints, trunk, limbs, twigs = {}, cards = {}, branches = {}) {
    const base = models[family];
    models.push({ ...base, name, season, crownRatio, tints,
      trunk: { ...base.trunk, ...trunk }, limbs: { ...base.limbs, ...limbs },
      branches: { ...base.branches, ...branches }, twigs: { ...base.twigs, ...twigs },
      cards: { ...base.cards, ...cards } });
  }

  add('oak', 0, 6, .81, [0x48642b, 0x536d2a, 0x405923],
    { r: .39, top: 8, lean: .065 }, { n: 7, y: [3, 7.5], tilt: [1.32, .47], len: [5.1, 3.2], jitter: .16 });
  add('red-oak', 0, 6, .71, [0x47632a, 0x56722f, 0x426330],
    { r: .34, top: 10 }, { n: 8, y: [3.7, 9.4], tilt: [1.12, .45], len: [4.8, 2.9], jitter: .11 });
  add('beech', 0, 6, .72, [0x3e622c, 0x527433, 0x38582b],
    { r: .33, top: 9.7, lean: .02 }, { n: 9, y: [2.6, 9.2], tilt: [1.23, .36], len: [4.2, 2.4] },
    { droop: .12 }, { scale: [.93, 1.18] });
  add('copper-beech', 0, 6, .78, [0x593137, 0x673b3b, 0x502e32],
    { r: .38, top: 9 }, { n: 8, y: [2.8, 8.6], tilt: [1.31, .49], len: [4.6, 2.6] }, { droop: .15 });
  add('hornbeam', 2, 6, .51, [0x587335, 0x64813a, 0x496a32],
    { top: 6.3, r: .22 }, { n: 7, y: [2, 5.9], tilt: [.52, .21], len: [5.7, 4], out: .02 });
  add('hop-hornbeam', 0, 6, .59, [0x5c773b, 0x688042, 0x507332],
    { top: 8, r: .22 }, { n: 7, y: [2.7, 7.4], tilt: [.92, .23], len: [3.5, 2.5] }, { droop: .1 });
  add('birch', 1, 2, .46, [0x728c3d, 0x82a34a, 0x63833b],
    { top: 10, r: .15, lean: .06 }, { n: 7, y: [3.3, 9.5], len: [3.6, 1.6], tilt: [.95, .35], jitter: .08 },
    { droop: .45, len: [1.6, 1] }, { droop: .65, scale: [.67, .91] }, { droop: .14 });
  add('alder', 1, 2, .55, [0x416330, 0x4e7334, 0x456736],
    { top: 8.4, r: .24 }, { n: 7, y: [2.3, 8.1], len: [3.6, 2.1], tilt: [1.03, .44] }, { n: 4 });
  add('poplar', 2, 2, .43, [0x567342, 0x6a8548, 0x638048],
    { r: .27, top: 11.6 }, { n: 9, y: [4.7, 11], tilt: [.59, .24], len: [6, 3.8], out: .02 });
  add('columnar-poplar', 2, 2, .23, [0x466635, 0x507337, 0x557940],
    { r: .24, top: 13, lean: .01 }, { n: 11, y: [2.2, 12.6], tilt: [.24, .1], len: [5.5, 3], out: 0 },
    { len: [.82, .46] }, { scale: [.74, .94] }, { angle: [.2, .48], out: 0, n: 3 });
  add('willow', 1, 2, .83, [0x778d54, 0x8c9c60, 0x658047],
    { r: .32, top: 5.6 }, { n: 7, y: [2.2, 5.1], len: [4.7, 3.1], tilt: [.95, .49] }, { droop: .28 });
  add('weeping-willow', 1, 2, .98, [0x81953c, 0x8ea04e, 0x69833e],
    { r: .37, top: 6.4 }, { n: 8, y: [3.5, 6], len: [4.6, 3.8], tilt: [1.15, .66] },
    { droop: 1.6, len: [3.6, 2.9], segs: 5 }, { droop: .94 }, { droop: .64, up: 0 });
  add('linden', 0, 0, .63, [0x5d782d, 0x708d36, 0x53712c],
    { top: 9, r: .29 }, { n: 8, y: [3.4, 8.5], tilt: [1.12, .24], len: [4.1, 2.4] }, { n: 4 });
  add('maple', 0, 3, .73, [0x527332, 0x638537, 0x4f6e2b],
    { top: 7.8, r: .26 }, { n: 7, y: [3.1, 7.4], tilt: [1.05, .49], len: [4.4, 3] }, {}, { scale: [.95, 1.14] });
  add('horse-chestnut', 0, 5, .82, [0x405d28, 0x506e2a, 0x415c2e],
    { top: 8.2, r: .41 }, { n: 8, y: [2.8, 7.7], tilt: [1.35, .43], len: [4.6, 2.7], up: .12 },
    { droop: .17 }, { scale: [1, 1.24] });
  add('sweet-chestnut', 0, 0, .79, [0x5e782d, 0x59712b, 0x4d6930],
    { top: 8.6, r: .45, lean: .06 }, { n: 7, y: [2.6, 8.1], tilt: [1.19, .43], len: [5.2, 2.9], jitter: .13 });
  add('ash', 1, 2, .61, [0x607d35, 0x73893c, 0x567335],
    { top: 9.3, r: .26 }, { n: 6, y: [4.1, 8.8], tilt: [.87, .39], len: [5.4, 3], up: .09 });
  add('black-locust', 1, 2, .66, [0x748732, 0x859d49, 0x65873f],
    { top: 7.7, r: .21, lean: .1 }, { n: 6, y: [3, 7.2], len: [4.7, 2.6], jitter: .23 }, { droop: .15 });
  add('cherry', 0, 7, .91, [0x597339, 0x697f42, 0x516a30],
    { top: 4.7, r: .17 }, { y: [1.7, 4.3], tilt: [1.22, .58], len: [3.1, 2.1] }, { len: [.8, .5] });
  add('apple', 0, 7, 1.04, [0x5c7d3e, 0x6d8346, 0x526e33],
    { top: 3.5, r: .18, lean: .08 }, { n: 5, y: [1.2, 3.2], tilt: [1.25, .6], len: [2.5, 1.6], jitter: .19 },
    { len: [.65, .41] }, { scale: [.62, .83] });
  add('rowan', 1, 7, .61, [0x617b34, 0x758843, 0x587139],
    { top: 5.8, r: .14 }, { y: [2.1, 5.5], len: [3.1, 2.1], tilt: [.88, .33] }, { len: [.8, .51] });
  add('spruce', 3, 1, .41, [0x294838, 0x36563d, 0x354f37],
    { top: 12.2 }, { n: 17, y: [1.1, 11.8], tilt: [1.68, 1.08], len: [2.5, .3], up: .045 }, { droop: .3 });
  add('douglas-fir', 3, 1, .34, [0x345046, 0x3e5b4c, 0x2d4d3e],
    { top: 15.1, r: .29 }, { n: 18, y: [4.7, 14.5], tilt: [1.44, .98], len: [2.4, .38] }, {}, { tipScale: .34 });
  add('larch', 3, 2, .46, [0x6b8a43, 0x7f9849, 0x607e43],
    { top: 12.7, r: .22 }, { n: 13, y: [3.7, 12.3], tilt: [1.59, 1.13], len: [2.8, .39], jitter: .12 },
    { droop: .4 }, { scale: [.62, .87] });
  for (const model of models) model.seasonProfile = evergreenModels.get(model.name) ?? model.season;
  return models;
}

export function hashPos(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

// The distant canopy build and all live detail levels must resolve the same stem identically.
export function treeModelResolver(profiles) {
  const modelIndex = new Map(profiles.map(({ name }, i) => [name, i]));
  function regionalModel(family, x, z, height, width, woodland, group) {
    const cell = woodland ? 80 : 45;
    const stand = hashPos(Math.floor(x / cell), 2.4, Math.floor(z / cell));
    const name = estimatedTreeModel(family, height, width, woodland, stand, hashPos(x, 6.7, z), group);
    return modelIndex.get(name) ?? family;
  }

  function site(t, regional = true) {
    const family = Math.min(baseFamilies.length - 1, Math.max(0, t.species || 0));
    const identify = regional && !t.priority;
    const named = identify ? modelIndex.get(t.model) : undefined;
    const predicted = identify ? modelIndex.get(t.aiModel) : undefined;
    const estimate = identify && (t.generatedWoodland || (Number.isFinite(t.height) && t.height > 0));
    const sp = named ?? predicted ?? (estimate
      ? regionalModel(family, t.x, t.z, t.height, t.crownWidth, t.generatedWoodland, t.recordedGroup) : family);
    const seasonGroup = t.recordedGroup ?? (named !== undefined || predicted !== undefined || estimate
      ? profiles[sp].season : t.seasonGroup ?? profiles[sp].season);
    const seasonProfile = seasonGroup === 1
      ? t.evergreenProfile ?? evergreenModels.get(profiles[sp].name) ?? EVERGREEN.conifer
      : seasonGroup;
    return { sp, named, predicted, seasonGroup, seasonProfile };
  }

  function lidar(family, x, z, height, width, model) {
    return modelIndex.get(model) ?? regionalModel(family, x, z, height, width, true);
  }
  return { site, lidar };
}

// Nearby trees often share a planting scheme. Keep a little individual variation within each stand.
export function estimatedTreeModel(family, height, width, woodland, stand, individual, group) {
  if (family === 4) return 'scots-pine';
  const narrow = width > 0 && width < height * .32;
  const broad = width > 0 && width > height * .86;
  const r = individual < .22 ? individual / .22 : stand;
  if (family === 3) {
    if (group === 2) return 'larch';
    if (woodland && group !== 1 && r < .12) return 'larch';
    if (narrow || r > .72) return 'douglas-fir';
    return r < .46 ? 'spruce' : 'conifer';
  }
  if (group === 3) return 'maple';
  if (group === 4) return 'plane';
  if (group === 5) return 'horse-chestnut';
  if (group === 6) return family === 2 ? 'hornbeam' : r < .68 ? 'oak' : 'beech';
  if (group === 7) return family === 1 ? 'rowan' : r < .7 ? 'cherry' : 'apple';
  if (family === 2) {
    if (narrow) return 'columnar-poplar';
    if (group === 2 || height > 19) return 'poplar';
    return woodland || r < .46 ? 'hornbeam' : 'elm';
  }
  if (family === 1) {
    if (broad && !woodland) return r < .24 ? 'weeping-willow' : 'willow';
    if (height < 7 && !group) return 'rowan';
    if (woodland || narrow) return r < .76 ? 'birch' : 'ash';
    return r < .3 ? 'birch' : r < .5 ? 'alder' : r < .75 ? 'ash' : r < .92 ? 'black-locust' : 'locust';
  }
  if (woodland) return r < .57 ? 'oak' : r < .9 ? 'beech' : 'red-oak';
  if (height < 7) return r < .65 ? 'cherry' : 'apple';
  return r < .28 ? 'linden' : r < .53 ? 'oak' : r < .72 ? 'maple' : r < .86 ? 'plane'
    : r < .94 ? 'beech' : 'horse-chestnut';
}
