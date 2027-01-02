// Oude Kerk metres. See tools/data/ede-fountains.md for placement and modelling assumptions.
export const FOUNTAINS = [
  {
    id: 'maanderwaterbed',
    name: 'Maanderwaterbed',
    district: 'Centrum',
    road: 'Maanderplein',
    x: -200.05,
    z: 484.6,
    yaw: -0.215,
    approach: { x: -193, z: 486 },
    focusOffset: [-1.3, 1.8],
    focusHeight: 0.6,
  },
  {
    id: 'museumplein-water',
    name: 'Watergoot Museumplein',
    district: 'Centrum',
    road: 'Museumplein',
    x: -214.5,
    z: 293.55,
    yaw: -0.44,
    approach: { x: -210, z: 294 },
    focusOffset: [-1.6, -2.5],
    focusHeight: 0.48,
  },
  {
    id: 'waterkunstwerk',
    name: 'Waterkunstwerk · Raadhuis',
    district: 'Centrum',
    road: 'Bergstraat',
    x: 212.7,
    z: 61.6,
    yaw: -0.237,
    water: 'water20',
    approach: { x: 207.7, z: 53.8 },
    focusHeight: 0.85,
  },
  {
    id: 'enka-fontein',
    name: 'ENKA-fontein',
    district: 'ENKA',
    road: 'Enka',
    x: 425.96,
    z: 2347.64,
    yaw: -0.32,
    approach: { x: 420.8, z: 2345.2 },
    focusOffset: [2.2, -1.2],
    focusHeight: 1.15,
  },
  {
    id: 'day-and-night',
    name: 'Day and Night',
    district: 'Rietkampen',
    road: 'Erasmusstate',
    x: -2774.55,
    z: 2518.3,
    water: 'water0',
    estimateLevel: true,
    approach: { x: -2780.9, z: 2518.7 },
    focusOffset: [2.2, 1.9],
    focusHeight: 1.45,
  },
  {
    id: 'nevelstenen',
    name: 'Nevelstenen',
    district: 'Rietkampen',
    road: 'Doctor Willem Dreeslaan',
    x: -1640.6,
    z: 2590.3,
    approach: { x: -1639.4, z: 2599 },
    focusHeight: 1.2,
  },
  {
    id: 'proosdij-fontein',
    name: 'Fontein Proosdijvijver',
    district: 'Veldhuizen',
    road: 'Valkestein',
    x: -1714.11,
    z: 743.6,
    water: 'water26',
    plume: 7.6,
    approach: { x: -1714, z: 696 },
    focusOffset: [2.2, 0],
    focusHeight: 3.2,
  },
  {
    id: 'steenbergen-fontein',
    name: 'Fontein Van Steenbergenvijver',
    district: 'Rietkampen',
    road: 'Pascalstraat',
    x: -1742.02,
    z: 2375.17,
    water: 'water172',
    plume: 6.4,
    approach: { x: -1700, z: 2393 },
    focusOffset: [0, 2.4],
    focusHeight: 2.8,
  },
  {
    id: 'zonneoord-fontein',
    name: 'Fontein Zonneoordlaan',
    district: 'Ede',
    road: 'Zonneoordlaan',
    x: 91.9,
    z: -2549.1,
    water: 'zonneoord-pond',
    estimateLevel: true,
    plume: 1.65,
    approach: { x: 77, z: -2545 },
    focusOffset: [1.4, -1.7],
    focusHeight: 0.9,
  },
  {
    id: 'scheleberg-fontein',
    name: 'Fontein De Scheleberg',
    district: 'Lunteren',
    road: 'Immenweg',
    x: -99.5,
    z: -4509,
    water: 'north-water42',
    estimateLevel: true,
    plume: 4.4,
    approach: { x: -118, z: -4510 },
    focusHeight: 2,
  },
  {
    id: 'berkenrhode-west',
    name: 'Fontein Berkenrhode West',
    district: 'Wekerom',
    road: 'Roekelseweg',
    x: 3801.5,
    z: -5948,
    water: 'north-water113',
    plume: 2.15,
    approach: { x: 3798, z: -5958 },
    focusOffset: [-1.85, 4.7],
    focusHeight: 1.1,
  },
  {
    id: 'berkenrhode-oost',
    name: 'Fontein Berkenrhode Oost',
    district: 'Wekerom',
    road: 'Roekelseweg',
    x: 3814,
    z: -5943,
    water: 'north-water113',
    plume: 1.9,
    approach: { x: 3814, z: -5933 },
    focusOffset: [1.9, -4.5],
    focusHeight: 1,
  },
  {
    id: 'selterskamp-fontein',
    name: 'Fontein Selterskampweg',
    district: 'Bennekom',
    road: 'Selterskampweg',
    x: 967.77,
    z: 5275.04,
    plume: 0.92,
    basin: true,
    approach: { x: 963, z: 5275 },
    focusOffset: [3, 1.9],
    focusHeight: 0.7,
  },
];

export const FRANKENENG_SITE = {
  id: 'stuw-frankeneng',
  name: 'Stuw Frankeneng',
  district: 'Frankeneng',
  road: 'Ampèrestraat',
  x: -3769.31,
  z: 2366.4,
  approach: { x: -3768.94, z: 2369.4 },
  focusHeight: 0.08,
  focusOffset: [1.35, -2.35],
};

// The Zonneoordlaan pond is missing from the regional water polygons. Traced from PDOK 2026 RGB HR.
export const ZONNEOORD_POND = {
  id: 'zonneoord-pond',
  kind: 'pond',
  name: '',
  holes: [],
  ring: [
    77.6, -2556.8, 79, -2558, 84, -2557.5, 90, -2559, 97, -2562, 101, -2562, 106, -2556, 107, -2546, 102, -2544, 97,
    -2543.7, 91, -2542, 88, -2538, 86, -2535.7, 85, -2536, 83, -2547, 77.5, -2554,
  ],
};

export function fountainSites(meta) {
  const [west, north, east, south] = meta.bounds;
  return FOUNTAINS.filter(({ x, z }) => x > west && x < east && z > north && z < south);
}

// November winterisation and spring restart are documented for municipal pumps.
// The exact dates and daily times are estimates. Marktplein has its own schedule.
export function pumpsOn(activity, ice = 0) {
  if (ice >= 0.1 || activity.weather === 'snow' || activity.weather === 'frost' || activity.season === 'winter')
    return false;
  if (activity.calendar) {
    const month = Number(activity.date.slice(5, 7));
    if (month < 4 || month > 10) return false;
  }
  return activity.minute >= 8 * 60 && activity.minute < 22 * 60;
}

export function gateHeight(record) {
  return record.type === 'gate' ? Math.min(0.56, Math.max(0.2, record.height) * 0.75) : 0;
}

export function weirInMap(w, meta) {
  if (![w.x, w.z, w.y, w.width, w.height, w.heading].every(Number.isFinite) || w.width <= 0 || w.height <= 0)
    return false;
  if (!meta?.compact) return true;
  const [west, north, east, south] = meta.bounds;
  return w.x >= west && w.z >= north && w.x <= east && w.z <= south;
}

export function downstreamGround(w, sample) {
  return sample(w.x + Math.sin(w.heading) * 0.68, w.z + Math.cos(w.heading) * 0.68);
}

// The two Frankeneng gauges describe opposite ends of a covered link.
// Only draw the exposed spill at the gate. There is no open channel over the culvert.
export function spillProfile(record, levels, ground) {
  const crest = record.y + gateHeight(record);
  const live = record.code === 'KST-1106' && levels?.length === 2;
  if (live && (levels[0].y <= crest || levels[0].y <= levels[1].y)) return null;
  const lip = live ? levels[0].y : crest + 0.055;
  const side = record.type === 'gate' ? -0.02 : 0.38;
  const end = record.type === 'gate' ? 0.5 : 0.78;
  const floor = live ? levels[1].y : ground + 0.022;
  const drop = live ? lip - floor : Math.max(0.095, lip - floor);
  return { lip, drop, side, end, width: Math.min(22, Math.max(0.45, record.width)) * 0.955 };
}

// AHN shows ditches that the polygon layer omits. Keep inferred water local
// to the structure, taper it towards the ditch and leave mapped reaches intact.
export function weirBasins(w, sample, waterAt) {
  if (w.code === 'KST-1106') return [];
  const { lip, drop } = spillProfile(w, [], downstreamGround(w, sample));
  const cs = Math.cos(w.heading),
    sn = Math.sin(w.heading);
  const point = (u, v) => ({ x: w.x + u * cs + v * sn, z: w.z - u * sn + v * cs });
  const half = w.width / 2;
  const basins = [];
  for (const sign of [-1, 1]) {
    const { x, z } = point(0, sign * 1.1);
    if (waterAt(x, z)) continue;
    const seam = w.type === 'gate' ? -0.09 : sign * 0.36;
    const d = sign * Math.min(3.2, 1.8 + half * 0.68);
    const ring = [
      point(-half, seam),
      point(-half, d * 0.6),
      point(-half * 0.8, d * 0.88),
      point(-half * 0.4, d),
      point(half * 0.4, d),
      point(half * 0.8, d * 0.88),
      point(half, d * 0.6),
      point(half, seam),
    ];
    basins.push({ ring, y: sign < 0 ? lip : lip - drop });
  }
  return basins;
}
