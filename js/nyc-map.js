import { GEO } from './nyc-geodata.js';
import { edeCoverage } from './ede-coverage.js';
import { DOESBURGERMOLENPAD, DOESBURGERMOLENPAD_LENGTH, EDE_CYCLE_LINKS,
  EDE_CYCLE_JUNCTIONS } from './ede-recreation-route-data.js';
import {
  ROADS,
  BLOCKS,
  NYC_LANDMARKS,
  TELEPORT_LOCATIONS,
  LANDMARK_SITES,
  ISLAND_BOUNDS,
  getIslandBoundsAtZ,
  MANHATTAN_COASTLINE,
  WATERFRONT_PIERS,
  NJ_SHORELINE_POLYGON,
  BROOKLYN_POLYGONS,
  QUEENS_POLYGONS,
  BRONX_POLYGONS,
  STATEN_ISLAND_POLYGON,
  UPPER_MANHATTAN_POLYGON,
  WESTCHESTER_POLYGON,
  NASSAU_POLYGON,
  ROOSEVELT_ISLAND_POLYGON,
  GOVERNORS_ISLAND_POLYGON,
  RANDALLS_ISLAND_POLYGON,
  LIBERTY_ISLAND_POLYGON,
  ELLIS_ISLAND_POLYGON,
  MILL_ROCK_POLYGON,
  EAST_RIVER_BRIDGES,
  OUTER_BRIDGES,
  getLocationLabel,
  isTypingInField,
  waterAt,
  roadCrossesWater,
  blockAt,
  containsPlayablePoint,
  constrainToPlayableArea,
  containsTravelPoint,
  constrainToTravelArea,
  travelBoundary,
  playableBoundsCovered,
  nearestDrivingPoint
} from './city-config.js';

// js/nyc-map.js
// Original live radar and full-screen cartographic atlas, with mapped Ede layers.
// 1 unit = 1 metre; x east, z south. True north is up. Geometry is the same
// OpenStreetMap snapshot used by the original WebGPU engine's Ede adapters.
// NYCMapSystem remains the public class name to preserve upstream interfaces.

const containsNavigationPoint = containsTravelPoint ?? containsPlayablePoint;
const constrainNavigation = constrainToTravelArea ?? constrainToPlayableArea;

const FONT = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const MAX_ZOOM = 3.0; // single lots
const LANDMARK_PIN_ZOOM = 0.055;
const LOCAL_DETAIL_ZOOM = 0.08;
const BUILDING_FOOTPRINT_ZOOM = 0.18;
const WALK_COLOR = '#e898ad', CYCLE_COLOR = '#7ae0b5';
const OVERVIEW_ROAD_KINDS = /^(?:trunk|primary|secondary|tertiary)(?:_link)?$/;
const RADAR_SCALE = 0.32; // radar pixels per metre on the ground (zooms out with altitude)
const GRID_BEARING = (GEO.frame && GEO.frame.bearingDeg) ?? 0; // Ede axes follow true north

// Map palette, shared by the radar & the atlas (in step with css/style.css): graphite ground with the streets a shade
// lighter than the blocks they run between, muted parks & water, white landmarks & player,
// cyan search hits and amber highways
const MAP = {
  water: '#0a1118',
  land: '#151a20',
  exteriorLand: '#171e1d',
  exteriorBuilding: '#343638',
  landEdge: '#252c35',
  islands: '#162019',
  islandsEdge: '#26392c',
  piers: '#283039',
  streets: '#363f4b', // Manhattan inside its bulkhead line: the roadway left between the blocks
  shore: '#4f5b6b',
  park: '#19301f',
  parkEdge: '#24432f',
  block: '#1c2128',
  blockEdge: '#272e37',
  lawn: '#1e3a26',
  drive: '#2c4033',
  transverse: '#22332a',
  pond: '#0f2535',
  pondEdge: '#1d3d54',
  buildings: ['#242a32', '#2b323c', '#343c48'],
  buildingEdge: '#171b21',
  landmarkFill: 'rgba(255, 255, 255, 0.06)',
  landmarkEdge: 'rgba(255, 255, 255, 0.38)',
  mainRoads: '#3a434f',
  highway: '#b27a35',
  bridge: '#c08a3e',
  railway: '#a6a8ad',
  search: '#5fd0ff',
  halo: 'rgba(8, 11, 15, 0.9)'
};

// Hide commercial destinations and use the place name alone for shared landmarks.
const LANDMARK_NAME_OVERRIDES = new Map([
  ['amadeus', null],
  ['bennekomseweg-41', null],
  ['bennekomseweg-43', null],
  ['boerderij-hoekelum', 'Boerderij Hoekelum'],
  ['crop-office', null],
  ['de-langenberg', null],
  ['de-wormshoef', null],
  ['ej-bos-diervoeding', null],
  ['hora-sanatorium', 'HORA Sanatorium'],
  ['horapark-vpva', null],
  ['johannus-orgelbouw', null],
  ['juffrouw-tok', null],
  ['kappa-docie', null],
  ['lukkien', null],
  ['moeke-ede', 'Oud Politiebureau'],
  ['nizo', null],
  ['p-bos-veevoeders', null],
  ['pathe-ede', null],
  ['peti-protein', null],
  ['planken-wambuis', null],
  ['plantion', null],
  ['reehorst', null],
  ['riedel-silos', null],
  ['sporthal-t-riet', 'Sporthal ’t Riet'],
  ['tesqua', null],
]);

const MAP_LANDMARKS = (NYC_LANDMARKS || []).flatMap(site => {
  const name = LANDMARK_NAME_OVERRIDES.get(site.id);
  if (site.hideOnMap || name === null) return [];
  return [name ? { ...site, name, short: name, siteName: site.name } : site];
});
const HIDDEN_BUILDING_IDS = new Set((NYC_LANDMARKS || []).filter(l => l.hideOnMap).flatMap(site => [
  site.osmId, ...(site.annexOsmIds ?? []),
  ...(site.replaceParcelSources ?? []).filter(source => source.startsWith('OSM:')).map(source => source.slice(4)),
]).filter(Boolean));
// Landmarks modelled by landmarks.js on their real OpenStreetMap lots (outlined in amber)
const MODELLED_LANDMARKS = MAP_LANDMARKS.map(l => l.siteName ?? l.name);

// Labels use the same east/south metre frame as the street network.
const placeRank = ['city', 'town', 'village', 'hamlet'];
const PLACE_LABELS = (GEO.ede?.meta.areas || [])
  .filter(area => placeRank.includes(area.place))
  .sort((a, b) => placeRank.indexOf(a.place) - placeRank.indexOf(b.place));
const PARK_LABELS = [];
for (const { name, kind, ring } of GEO.ede?.parks || []) {
  if (!name || kind !== 'park') continue;
  const { minX, maxX, minZ, maxZ } = boundsOf(ring);
  PARK_LABELS.push([name.toLocaleUpperCase('nl-NL'), (minX + maxX) / 2, (minZ + maxZ) / 2]);
}

// Shorter map names for a few real street names
const LABEL_ALIAS = {};

// ---------------------------------------------------------------------------------------------------------------------
// World-space vector layers: built once into Path2D objects (world metres) and drawn through a canvas transform
// ---------------------------------------------------------------------------------------------------------------------

// Point accessors for rings / polylines given as [{x, z}, ...] or flat [x0, z0, x1, z1, ...]
function accessor(pts) {
  const flat = typeof pts[0] === 'number';
  return {
    n: flat ? pts.length >> 1 : pts.length,
    X: flat ? (i) => pts[2 * i] : (i) => pts[i].x,
    Z: flat ? (i) => pts[2 * i + 1] : (i) => pts[i].z
  };
}

function boundsOf(pts) {
  const { n, X, Z } = accessor(pts);
  const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < n; i++) {
    const x = X(i);
    const z = Z(i);
    if (x < b.minX) b.minX = x;
    if (x > b.maxX) b.maxX = x;
    if (z < b.minZ) b.minZ = z;
    if (z > b.maxZ) b.maxZ = z;
  }
  return b;
}

const terrainBoundary = edeCoverage?.terrainBoundary;
const overviewBounds = terrainBoundary?.length ? terrainBoundary.reduce((bounds, [outer]) => {
  const current = boundsOf(outer);
  return {
    minX: Math.min(bounds.minX, current.minX), maxX: Math.max(bounds.maxX, current.maxX),
    minZ: Math.min(bounds.minZ, current.minZ), maxZ: Math.max(bounds.maxZ, current.maxZ)
  };
}, ISLAND_BOUNDS) : ISLAND_BOUNDS;

async function loadTerrainMap() {
  const { getExpansionTerrain } = await import('./terrain.js');
  const expansion = getExpansionTerrain();
  const ground = expansion?.manifest.ground;
  if (!ground) return null;
  const { width, height, minX, minZ, step } = ground;
  const image = new Image();
  image.src = new URL('ground.jpg', expansion.directory).href;
  await image.decode();
  return { image, x0: minX - step / 2, z0: minZ - step / 2, width: width * step, height: height * step };
}

async function loadCanopyMap() {
  const manifestUrl = new URL('assets/ede-forest-canopy/manifest.json', document.baseURI);
  const response = await fetch(manifestUrl);
  if (!response.ok) return null;
  const { cover } = await response.json();
  if (!cover) return null;
  const image = new Image();
  image.src = new URL('cover.png', manifestUrl).href;
  await image.decode();
  const [x0, z0, x1, z1] = cover.bounds;
  return { image, x0, z0, width: x1 - x0, height: z1 - z0 };
}

async function loadExteriorBuildingMap() {
  const { loadExteriorBagFootprints } = await import('./ede-bag-exterior.js');
  const layer = new TiledLayer(1000);
  for (const { polygons } of await loadExteriorBagFootprints()) {
    for (const [outer, ...holes] of polygons) layer.ring(outer, holes);
  }
  return layer;
}

async function loadFringePavingMap() {
  const { loadEdeFringePaving } = await import('./ede-road-surfaces.js');
  const paving = await loadEdeFringePaving();
  if (!paving?.surfaces?.length) return null;
  const layer = new TiledLayer(1000);
  for (const { polygons } of paving.surfaces) {
    for (const [outer, ...holes] of polygons) layer.ring(outer, holes);
  }
  return layer;
}

// Match Path2D.rect winding so overlapping outlines unite; reverse courtyard holes.
function addRing(path, pts, hole = false) {
  if (!pts || pts.length < 3) return;
  const { n, X, Z } = accessor(pts);
  if (n < 3) return;
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += X(j) * Z(i) - X(i) * Z(j);
  if ((a >= 0) !== hole) {
    path.moveTo(X(0), Z(0));
    for (let i = 1; i < n; i++) path.lineTo(X(i), Z(i));
  } else {
    path.moveTo(X(n - 1), Z(n - 1));
    for (let i = n - 2; i >= 0; i--) path.lineTo(X(i), Z(i));
  }
  path.closePath();
}

function addHole(path, pts) {
  if (!pts || pts.length < 3) return;
  const {n,X,Z}=accessor(pts); if(n<3)return;
  let a=0;for(let i=0,j=n-1;i<n;j=i++)a+=X(j)*Z(i)-X(i)*Z(j);
  const indices=Array.from({length:n},(_,i)=>a<0?i:n-1-i);
  path.moveTo(X(indices[0]),Z(indices[0]));
  for(const i of indices.slice(1))path.lineTo(X(i),Z(i));
  path.closePath();
}

function addLine(path, pts) {
  if (!pts || pts.length < 2) return;
  const { n, X, Z } = accessor(pts);
  path.moveTo(X(0), Z(0));
  for (let i = 1; i < n; i++) path.lineTo(X(i), Z(i));
}

/**
 * A vector layer split into square tiles of Path2D, so a view only rasterizes the tiles it overlaps. Every item goes
 * to the tile holding its centre; a tile's bounds grow to cover its items.
 */
class TiledLayer {
  constructor(size = 500) {
    this.size = size;
    this.tiles = new Map();
  }

  pathFor(b) {
    const ix = Math.floor((b.minX + b.maxX) * 0.5 / this.size);
    const iz = Math.floor((b.minZ + b.maxZ) * 0.5 / this.size);
    const key = `${ix},${iz}`;
    let t = this.tiles.get(key);
    if (!t) {
      t = { path: new Path2D(), minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ };
      this.tiles.set(key, t);
    } else {
      t.minX = Math.min(t.minX, b.minX);
      t.maxX = Math.max(t.maxX, b.maxX);
      t.minZ = Math.min(t.minZ, b.minZ);
      t.maxZ = Math.max(t.maxZ, b.maxZ);
    }
    return t.path;
  }

  ring(pts, holes = []) {
    if (!pts || pts.length < 3) return;
    const path = this.pathFor(boundsOf(pts));
    addRing(path, pts);
    for (const hole of holes) addRing(path, hole, true);
  }

  polygon(pts, holes=[]) {
    if (!pts || pts.length<3)return;
    const path=this.pathFor(boundsOf(pts));addRing(path,pts);
    for(const hole of holes)addHole(path,hole);
  }

  line(pts) {
    if (pts && pts.length > 1) addLine(this.pathFor(boundsOf(pts)), pts);
  }

  /** Calls fn(path) for every tile overlapping the view */
  each(v, fn) {
    for (const t of this.tiles.values()) {
      if (t.maxX < v.minX || t.minX > v.maxX || t.maxZ < v.minZ || t.minZ > v.maxZ) continue;
      fn(t.path);
    }
  }
}

function overviewRing(points) {
  const { n, X, Z } = accessor(points);
  const simplified = [];
  let lastX = Infinity, lastZ = Infinity;
  for (let i = 0; i < n; i++) {
    const x = X(i), z = Z(i);
    // At overview scale 12.5 metres projects to one CSS pixel or less.
    if ((x - lastX) ** 2 + (z - lastZ) ** 2 < (1 / LOCAL_DETAIL_ZOOM) ** 2) continue;
    simplified.push(x, z);
    lastX = x;
    lastZ = z;
  }
  return simplified;
}

function overviewLandCover(layers) {
  if (!layers.overview) {
    const parks = new TiledLayer(1500);
    const water = new TiledLayer(1500);
    for (const block of BLOCKS) {
      if (block.park > 0.6 && block.area >= 1200) {
        parks.ring(overviewRing(block.ring ?? block.poly), (block.holeRings ?? block.holes ?? []).map(overviewRing));
      }
    }
    for (const feature of GEO.centralPark?.water || []) {
      water.ring(overviewRing(feature.ring), (feature.holes || []).map(overviewRing));
    }
    // Park outlines dominate overview redraws. Render them once at the largest overview scale.
    const { minX, minZ, maxX, maxZ } = ISLAND_BOUNDS;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil((maxX - minX) * LOCAL_DETAIL_ZOOM);
    canvas.height = Math.ceil((maxZ - minZ) * LOCAL_DETAIL_ZOOM);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(LOCAL_DETAIL_ZOOM, 0, 0, LOCAL_DETAIL_ZOOM, -minX * LOCAL_DETAIL_ZOOM, -minZ * LOCAL_DETAIL_ZOOM);
    ctx.fillStyle = MAP.park;
    parks.each(ISLAND_BOUNDS, path => ctx.fill(path));
    layers.overview = { parkCanvas: canvas, water };
  }
  return layers.overview;
}

let LAYERS = null;
function mapLayers() {
  if (LAYERS) return LAYERS;
  const L = {};
  const rings = (list) => list.filter((p) => p && p.length > 2);

  // Land around the harbour: New Jersey, Brooklyn, Queens, the Bronx, Staten Island and Upper Manhattan (outlined), the
  // horizon fillers beyond the city line (not outlined); the East River & harbour islands
  L.land = new Path2D();
  for (const ring of rings([NJ_SHORELINE_POLYGON, ...(BROOKLYN_POLYGONS || []), ...(QUEENS_POLYGONS || []), ...(BRONX_POLYGONS || []),
    STATEN_ISLAND_POLYGON, UPPER_MANHATTAN_POLYGON])) addRing(L.land, ring);
  L.fillers = new Path2D();
  for (const ring of rings([WESTCHESTER_POLYGON, NASSAU_POLYGON])) addRing(L.fillers, ring);
  L.islands = new Path2D();
  for (const ring of rings([RANDALLS_ISLAND_POLYGON, ROOSEVELT_ISLAND_POLYGON, GOVERNORS_ISLAND_POLYGON, LIBERTY_ISLAND_POLYGON,
    ELLIS_ISLAND_POLYGON, MILL_ROCK_POLYGON])) addRing(L.islands, ring);

  // Manhattan inside its bulkhead line, and its piers
  L.manhattan = new Path2D();
  const municipal = GEO.ede?.meta.playableBoundary;
  if (municipal) for (const [outer, ...holes] of municipal) {
    addRing(L.manhattan, outer);
    for (const hole of holes) addRing(L.manhattan, hole, true);
  }
  else addRing(L.manhattan, MANHATTAN_COASTLINE);
  L.travel = L.manhattan;
  if (travelBoundary?.length && travelBoundary !== municipal) {
    L.travel = new Path2D();
    for (const [outer, ...holes] of travelBoundary) {
      addRing(L.travel, outer);
      for (const hole of holes) addRing(L.travel, hole, true);
    }
  }
  if (terrainBoundary?.length) {
    L.exterior = new Path2D();
    for (const [outer, ...holes] of terrainBoundary) {
      addRing(L.exterior, outer);
      for (const hole of holes) addRing(L.exterior, hole, true);
    }
  }
  L.piers = new Path2D();
  for (const p of WATERFRONT_PIERS) if (p.ring) addRing(L.piers, p.ring);

  // Parkland (NYC Parks properties), the curb islands (blocks: raised sidewalks & lots) and the park blocks, exactly
  // as city-grid.js / buildings.js treat them
  L.parkLand = new TiledLayer();
  for (const park of GEO.parks || []) for (const ring of park.rings || []) L.parkLand.polygon(ring,park.holes||[]);
  L.blocks = new TiledLayer();
  L.parkBlocks = new TiledLayer();
  for (const b of BLOCKS) {
    if (HIDDEN_BUILDING_IDS.has(b.osmId) || HIDDEN_BUILDING_IDS.has(b.source?.osmId)) continue;
    (b.park > 0.6 && !b.median ? L.parkBlocks : L.blocks).polygon(b.ring ?? b.poly, b.holeRings ?? b.holes ?? []);
  }

  // Central Park: meadows, water bodies, the drives and the sunken transverse roads
  const cp = GEO.centralPark || {};
  L.cpBounds = cp.bounds || null;
  L.cpLawns = new Path2D();
  for (const l of cp.lawns || []) addRing(L.cpLawns, l.ring);
  L.cpWater = new Path2D();
  for (const w of cp.water || []) { addRing(L.cpWater, w.ring); for(const hole of w.holes||[])addHole(L.cpWater,hole); }
  L.cpDrives = new Path2D();
  L.cpTransverses = new Path2D();
  for (const d of cp.drives || []) addLine(d.transverse ? L.cpTransverses : L.cpDrives, d.pts);

  // Street network at low zoom (avenues & wide streets, once the gaps between blocks are under a pixel) and the shore
  // highways (FDR Drive, West St / West Side Hwy, Harlem River Dr, Henry Hudson Pkwy)
  L.mainRoads = new TiledLayer(1000);
  L.highways = new Path2D();
  for (const r of ROADS) {
    if (r.highway) {
      if (!/Underpass|Tunnel/.test(r.name)) addLine(L.highways, r.pts);
    } else if (r.w >= 15) L.mainRoads.line(r.pts);
  }

  // Mapped Ede roads and bridge decks.
  L.airfields=[];
  for (const feature of GEO.ede?.aeroways || []) {
    const path = new Path2D(), polygon = Boolean(feature.ring?.length);
    if (polygon) {
      addRing(path, feature.ring);
      for (const hole of feature.holes || []) addRing(path, hole);
    } else if (feature.pts?.length) addLine(path, feature.pts);
    L.airfields.push({ path, polygon, width: feature.width || (feature.kind === 'runway' ? 45 : 15) });
  }
  L.edeRoads=[]; L.edeBridges=[];
  if (GEO.city === 'Ede') {
    const widths=new Map();
    for(const r of ROADS){
      const pedestrian=['footway','path','pedestrian','steps','cycleway'].includes(r.kind);
      const major = r.highway || OVERVIEW_ROAD_KINDS.test(r.kind);
      const key=`${r.bridge?'bridge':'road'}:${r.w}:${pedestrian}:${major}`;
      let item=widths.get(key);
      if (!item) {
        item = { layer: new TiledLayer(1500), width: r.w, pedestrian, major };
        widths.set(key, item);
        (r.bridge ? L.edeBridges : L.edeRoads).push(item);
      }
      item.layer.line(r.pts);
    }
  }

  // Landmark lots
  L.landmarks = new Path2D();
  for (const name of MODELLED_LANDMARKS) {
    const s = LANDMARK_SITES[name];
    if (s && s.ring) addRing(L.landmarks, s.ring);
  }

  L.railways = new Path2D();
  for (const railway of GEO.ede?.railways || []) {
    if (!railway.tunnel) addLine(L.railways, railway.pts);
  }

  // Bridges, Manhattan landing to the far landing, deck width to scale
  L.bridges = [...EAST_RIVER_BRIDGES, ...OUTER_BRIDGES].map((br) => {
    const path = new Path2D();
    path.moveTo(br.a.x, br.a.z);
    path.lineTo(br.b.x, br.b.z);
    return { path, width: br.width || 25 };
  });

  LAYERS = L;
  return L;
}

// Building footprints as generated by buildings.js, by height: up to 45 m, 95 m, taller
let FOOTPRINTS = null;
function footprintLayers(all) {
  if (!all || !all.length) return null;
  if (FOOTPRINTS && FOOTPRINTS.src === all && FOOTPRINTS.n === all.length) return FOOTPRINTS;
  const tones = [new TiledLayer(), new TiledLayer(), new TiledLayer()];
  for (const blk of all) {
    if (HIDDEN_BUILDING_IDS.has(blk.id)) continue;
    for (const f of blk.footprints || []) {
      const layer = tones[f.h > 95 ? 2 : f.h > 45 ? 1 : 0];
      layer.polygon(f.pts, f.holes || []);
    }
  }
  FOOTPRINTS = { src: all, n: all.length, tones, version: FOOTPRINTS ? FOOTPRINTS.version + 1 : 1 };
  return FOOTPRINTS;
}

// Street name labels: anchors every ~260 m along each straight run of a real centreline (fixed in the world, so labels
// never slide while the map pans), with the direction of the street there (never upside down: vertical names read
// upwards)
const ROAD_LABELS = [];
for (const r of ROADS) {
  const text = LABEL_ALIAS[r.name] || r.name;
  if (!text || /^Unnamed/.test(text)) continue;
  const anchors = [];
  const pts = r.pts;
  for (let i = 0; i + 1 < pts.length;) {
    // the straight run from pts[i]: consecutive segments within ~5° of its first one (the CSCL has a vertex at every
    // intersection, so an avenue is a chain of 80 m blocks)
    const a = pts[i];
    const dir = Math.atan2(pts[i + 1].z - a.z, pts[i + 1].x - a.x);
    let j = i + 1;
    while (j + 1 < pts.length) {
      const d = Math.atan2(pts[j + 1].z - pts[j].z, pts[j + 1].x - pts[j].x);
      let turn = Math.abs(d - dir);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      if (turn > 0.09) break;
      j++;
    }
    const c = pts[j];
    i = j;
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    if (len < 20) continue;
    let ang = Math.atan2(c.z - a.z, c.x - a.x);
    if (ang >= Math.PI * 0.5 - 0.01) ang -= Math.PI;
    else if (ang < -Math.PI * 0.5 - 0.01) ang += Math.PI;
    const k = Math.max(1, Math.round(len / 260));
    for (let m = 0; m < k; m++) {
      const t = (m + 0.5) / k;
      anchors.push({ x: a.x + (c.x - a.x) * t, z: a.z + (c.z - a.z) * t, ang, len: len / k });
    }
  }
  if (!anchors.length) continue;
  ROAD_LABELS.push({
    text,
    lower: text.toLowerCase(),
    raw: r.name.toLowerCase(),
    road: r,
    major: r.highway || r.w >= 15,
    highway: r.highway,
    anchors,
    ...boundsOf(r.pts)
  });
}
const ROAD_NAME_COUNT = new Set(ROAD_LABELS.map((l) => l.text)).size;

/** A map viewport: centre (cx, cz) in world metres, s pixels per metre, w x h CSS pixels on a canvas of pixel ratio dpr */
class MapView {
  constructor(cx, cz, s, w, h, dpr = 1) {
    this.cx = cx;
    this.cz = cz;
    this.s = s;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.minX = cx - w / (2 * s);
    this.maxX = cx + w / (2 * s);
    this.minZ = cz - h / (2 * s);
    this.maxZ = cz + h / (2 * s);
  }

  /** Canvas transform for world metres */
  world(ctx) {
    const { s, dpr } = this;
    ctx.setTransform(s * dpr, 0, 0, s * dpr, dpr * (this.w * 0.5 - this.cx * s), dpr * (this.h * 0.5 - this.cz * s));
  }

  /** Canvas transform for CSS pixels from the canvas centre (what toX / toY return) */
  screen(ctx) {
    ctx.setTransform(this.dpr, 0, 0, this.dpr, this.dpr * this.w * 0.5, this.dpr * this.h * 0.5);
  }

  toX(x) {
    return (x - this.cx) * this.s;
  }

  toY(z) {
    return (z - this.cz) * this.s;
  }

  sees(b) {
    return b && b.maxX >= this.minX && b.minX <= this.maxX && b.maxZ >= this.minZ && b.minZ <= this.maxZ;
  }
}

// Player heading arrow at the (already rotated) origin: white, on a dark halo
function drawPlayerArrow(ctx, tipY, halfWidth, tailY) {
  ctx.beginPath();
  ctx.moveTo(0, tipY);
  ctx.lineTo(halfWidth, tailY);
  ctx.lineTo(0, tailY * 0.45);
  ctx.lineTo(-halfWidth, tailY);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = MAP.halo;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

// The original GPS styling now follows Ede's directed OSM road graph.
let ROUTING=null;
let ROUTE_CACHE=null;
function dryMapConnection(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz)));
  for (let i = 0; i <= steps; i++) {
    const x = a.x + dx * i / steps, z = a.z + dz * i / steps;
    if ((containsNavigationPoint && !containsNavigationPoint(x, z)) ||
        (waterAt(x, z) && !roadCrossesWater(x, z))) return false;
  }
  return true;
}

function getEdeMapRoute(x0,z0,x1,z1){
  const graph=GEO.roadGraph;
  if(GEO.city !== 'Ede'||!graph)return null;
  if(!ROUTING){
    const points=[];for(let i=0;i<graph.nodes.length;i+=2)points.push({x:graph.nodes[i],z:graph.nodes[i+1]});
    const adjacency=points.map(()=>[]);
    for(const [a,b,,width,,dir,inner] of graph.links){
      const shape=[points[a]];for(let i=0;i<inner.length;i+=2)shape.push({x:inner[i],z:inner[i+1]});shape.push(points[b]);
      let distance=0;for(let i=1;i<shape.length;i++)distance+=Math.hypot(shape[i].x-shape[i-1].x,shape[i].z-shape[i-1].z);
      if(dir>=0)adjacency[a].push({to:b,distance,shape});
      if(dir<=0)adjacency[b].push({to:a,distance,shape:[...shape].reverse()});
    }
    ROUTING={points,adjacency};
  }
  const {points,adjacency}=ROUTING;
  const nearest=(x,z)=>{let best=0,d=Infinity;for(let i=0;i<points.length;i++){const q=points[i],dd=(q.x-x)**2+(q.z-z)**2;if(dd<d){d=dd;best=i;}}return best;};
  const from=nearest(x0,z0),to=nearest(x1,z1),key=from+':'+to;
  if(!ROUTE_CACHE||ROUTE_CACHE.key!==key){
    const distance=new Float64Array(points.length).fill(Infinity),previous=new Array(points.length),heap=[];
    const push=(id,cost)=>{let i=heap.length;heap.push([id,cost]);while(i){const p=(i-1)>>1;if(heap[p][1]<=cost)break;heap[i]=heap[p];i=p;}heap[i]=[id,cost];};
    const pop=()=>{const result=heap[0],last=heap.pop();if(heap.length){let i=0;while(i*2+1<heap.length){let j=i*2+1;if(j+1<heap.length&&heap[j+1][1]<heap[j][1])j++;if(heap[j][1]>=last[1])break;heap[i]=heap[j];i=j;}heap[i]=last;}return result;};
    distance[from]=0;push(from,0);
    while(heap.length){const [id,cost]=pop();if(cost!==distance[id])continue;if(id===to)break;
      for(const edge of adjacency[id]){const next=cost+edge.distance;if(next<distance[edge.to]){distance[edge.to]=next;previous[edge.to]={from:id,edge};push(edge.to,next);}}
    }
    const chain=[];let at=to;
    while(at!==from&&previous[at]){chain.push(previous[at].edge.shape);at=previous[at].from;}
    const route = at !== from ? null : from === to ? [points[from]]
      : chain.reverse().flatMap((shape, i) => i ? shape.slice(1) : shape);
    ROUTE_CACHE={key,route};
  }
  const route = ROUTE_CACHE.route;
  if (!route) return [];
  const start = { x: x0, z: z0 }, end = { x: x1, z: z1 };
  return [
    ...(dryMapConnection(start, route[0]) ? [start] : []),
    ...route,
    ...(dryMapConnection(route.at(-1), end) ? [end] : []),
  ];
}

const overlaps = (boxes, b) => boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);

class NYCMapSystem {
  constructor({ controllerManager, cameraSystem, trafficSystem, treeAI, treeTypes, allBlocks = [], onTeleport, onLandmark, onToggle, onWalkStart }) {
    this.controllerManager = controllerManager;
    this.treeAI = treeAI;
    this.treeTypes = treeTypes;
    this.cameraSystem = cameraSystem;
    this.trafficSystem = trafficSystem;
    this.allBlocks = allBlocks;
    this.onTeleport = onTeleport;
    this.onLandmark = onLandmark;
    this.onToggle = onToggle;
    this.onWalkStart = onWalkStart;
    this.recreationMode = '';

    this.miniCanvas = document.getElementById('minimap-canvas');
    this.miniCtx = this.miniCanvas ? this.miniCanvas.getContext('2d') : null;
    this.elMiniStreet = document.getElementById('minimap-street-label');
    this.miniStreetText = '';
    this.miniScale = RADAR_SCALE;
    this.miniCache = null; // { canvas, cx, cz, s, version }: the radar's ground layers, twice the radar's size
    const elCounts = document.getElementById('fullmap-counts');
    if (elCounts) elCounts.textContent = `${ROAD_NAME_COUNT} streets · ${BLOCKS.length.toLocaleString('en-US')} blocks`;
    const ringLegend = document.getElementById('ringbahn-legend');
    if (ringLegend) ringLegend.hidden = !GEO.ede?.meta.ringbahn;

    // The map is drawn grid north up; the compass needle points to true north, 29° to its left
    const needle = document.getElementById('map-compass-needle');
    if (needle) needle.setAttribute('transform', `rotate(${-GRID_BEARING} 22 22)`);

    this.modal = document.getElementById('fullmap-modal');
    this.fullCanvas = document.getElementById('fullmap-canvas');
    this.fullCanvasWrap = document.getElementById('fullmap-canvas-wrap');
    this.fullCtx = this.fullCanvas ? this.fullCanvas.getContext('2d') : null;
    this.fullDpr = 1;
    this.fullStatic = null; // the full map's ground layers & labels for the current view
    this.fullStaticKey = '';
    this.elHoverInfo = document.getElementById('fullmap-hover-info');
    this.elPlayerInfo = document.getElementById('fullmap-player-info');
    this.elSearchInput = document.getElementById('fullmap-search');
    if (this.elSearchInput) this.elSearchInput.placeholder = `Search ${ROAD_NAME_COUNT} streets & landmarks…`;

    this.isFullMapOpen = false;
    // Full map viewport state (world metres; zoom in CSS pixels per metre)
    this.viewCenterX = 0;
    this.viewCenterZ = 0;
    this.viewZoom = 0.22;
    this.isPanning = false;
    this.panPointerId = null;
    this.panStart = { x: 0, y: 0, cx: 0, cz: 0 };
    this.dragMoved = false;

    this.searchHighlight = '';
    this.searchPath = null;
    this.textWidths = new Map();
    // Start with Ede's central landmark as the active GPS waypoint.
    const centre = MAP_LANDMARKS[0] || { x: 0, z: 0, name: 'Oude Kerk' };
    this.waypoint = { x: centre.x, z: centre.z, name: centre.name };

    // Street names measured before the web font arrived would be spaced for the fallback font: measure & draw again
    if (document.fonts) {
      document.fonts.ready.then(() => {
        this.textWidths.clear();
        this.miniCache = null;
        this.fullStaticKey = '';
      });
    }

    this.initEvents();
  }

  initEvents() {
    const closeBtn = document.getElementById('close-fullmap-btn');
    const miniCard = document.getElementById('minimap-card');
    const zoomInBtn = document.getElementById('map-zoom-in');
    const zoomOutBtn = document.getElementById('map-zoom-out');
    const centerPlayerBtn = document.getElementById('map-center-player');
    const fullIslandBtn = document.getElementById('map-view-all');
    const routeSelect = document.getElementById('fullmap-route-mode');
    const walkStart = document.getElementById('fullmap-walk-start');
    const yardToggle = document.getElementById('yard-toggle');
    const treeToggle = document.getElementById('tree-toggle');
    const atlasToggle = document.getElementById('atlas-toggle');
    if (atlasToggle && GEO.ede?.meta.fullMunicipality) {
      atlasToggle.hidden = false;
      const panel = document.getElementById('atlas-panel');
      atlasToggle.addEventListener('click', async () => {
        const opening = panel.hidden;
        if (opening && this.inspectTrees) treeToggle.click();
        if (opening && this.inspectYards) yardToggle.click();
        this.inspectAtlas = opening;
        panel.hidden = !opening;
        atlasToggle.setAttribute('aria-pressed', String(opening));
        this.fullStaticKey = '';
        this.elHoverInfo.textContent = opening ? 'Klik op een gekleurd object' : 'Click to teleport · Drag to pan · Scroll to zoom';
        if (opening && !this.atlasInspector) {
          try {
            const { createAtlasInspector } = await import('./ede-atlas.js?v=20261230');
            if (this.inspectAtlas && !this.atlasInspector) this.atlasInspector = createAtlasInspector(this);
          } catch {
            document.getElementById('atlas-count').textContent = 'Kaartlagen niet beschikbaar';
          }
        }
      });
    }
    if (treeToggle && this.treeAI) {
      treeToggle.hidden = false;
      const panel = document.getElementById('tree-panel');
      treeToggle.addEventListener('click', async () => {
        const opening = panel.hidden;
        if (opening && this.inspectYards) yardToggle.click();
        if (opening && this.inspectAtlas) atlasToggle.click();
        this.inspectTrees = opening;
        panel.hidden = !opening;
        treeToggle.setAttribute('aria-pressed', String(opening));
        this.fullStaticKey = '';
        this.elHoverInfo.textContent = opening ? 'Klik op een boom' : 'Click to teleport · Drag to pan · Scroll to zoom';
        if (!opening) {
          this.treeInspector?.release();
          return;
        }
        this.viewZoom = Math.max(this.viewZoom, 2.5);
        try {
          const { createTreeInspector } = await import('./ede-tree-inspector.js?v=20261230-mor');
          if (!this.inspectTrees) return;
          this.treeInspector ??= createTreeInspector(this, this.treeAI, this.treeTypes);
          this.treeInspector.load();
          this.fullStaticKey = '';
        } catch {
          document.getElementById('tree-status').textContent = 'Boomgegevens niet beschikbaar.';
        }
      });
      document.getElementById('tree-example').addEventListener('click', () => {
        if (!this.treeInspector) return;
        this.viewCenterX = 115.6;
        this.viewCenterZ = -25;
        this.viewZoom = 3;
        this.fullStaticKey = '';
        this.renderFullMap();
        this.treeInspector.select({ x: this.viewCenterX, z: this.viewCenterZ });
      });
    }
    if (yardToggle && GEO.ede?.meta.fullMunicipality) {
      yardToggle.hidden = false;
      const panel = document.getElementById('yard-panel');
      yardToggle.addEventListener('click', async () => {
        const opening = panel.hidden;
        panel.hidden = !opening;
        if (opening && this.inspectTrees) treeToggle.click();
        if (opening && this.inspectAtlas) atlasToggle.click();
        yardToggle.setAttribute('aria-pressed', String(opening));
        this.inspectYards = opening;
        if (opening && !this.yardInspector) {
          yardToggle.disabled = true;
          const detail = document.getElementById('yard-detail');
          detail.textContent = 'Erfgegevens laden…';
          try {
            const { createYardInspector } = await import('./ede-yard-inspector.js');
            this.yardInspector = await createYardInspector(GEO.ede.yards);
          } catch {
            detail.textContent = 'Erfgegevens niet beschikbaar. Sluit Erven en probeer opnieuw.';
          } finally {
            yardToggle.disabled = false;
          }
        }
        if (this.inspectTrees) return;
        this.elHoverInfo.textContent = opening ? 'Klik op een erf of gebouw' : 'Click to teleport · Drag to pan · Scroll to zoom';
        this.yardInspector?.select(null, this);
      });
      document.getElementById('yard-example').addEventListener('click', () => {
        if (!this.yardInspector) return;
        this.viewCenterX = -5627;
        this.viewCenterZ = -4367;
        this.viewZoom = 2.4;
        this.yardInspector.select({ x: -5627, z: -4367 }, this);
      });
    }
    if (routeSelect && walkStart) {
      routeSelect.options[1].textContent = `Doesburgermolenpad · ${(DOESBURGERMOLENPAD_LENGTH / 1000).toFixed(1)} km`;
      routeSelect.value = this.recreationMode;
      routeSelect.addEventListener('change', () => {
        this.recreationMode = routeSelect.value;
        walkStart.hidden = this.recreationMode !== 'walk';
        if (this.elHoverInfo && this.recreationMode) {
          this.elHoverInfo.textContent = this.recreationMode === 'walk'
            ? 'Follow the pink loop from Kernhem'
            : 'Follow green links between numbered junctions';
        }
        this.miniCache = null;
        if (this.recreationMode) {
          const b = boundsOf(this.recreationMode === 'walk' ? DOESBURGERMOLENPAD : EDE_CYCLE_LINKS.flat());
          const { w, h } = this.fullSize();
          this.viewCenterX = (b.minX + b.maxX) * 0.5;
          this.viewCenterZ = (b.minZ + b.maxZ) * 0.5;
          this.viewZoom = Math.min(w / ((b.maxX - b.minX) * 1.22 + 1), h / ((b.maxZ - b.minZ) * 1.22 + 1));
        }
        this.renderFullMap();
      });
      walkStart.addEventListener('click', () => {
        const [x, z, nextX, nextZ] = DOESBURGERMOLENPAD;
        this.onWalkStart?.(x, z, Math.atan2(nextX - x, nextZ - z));
        this.toggleFullMap(false);
      });
    }

    if (miniCard) {
      miniCard.addEventListener('click', () => this.toggleFullMap(true));
    }
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this.toggleFullMap(false));
    }

    if (zoomInBtn) {
      zoomInBtn.addEventListener('click', () => {
        this.viewZoom = Math.min(MAX_ZOOM, this.viewZoom * 1.45);
        this.renderFullMap();
      });
    }
    if (zoomOutBtn) {
      zoomOutBtn.addEventListener('click', () => {
        this.viewZoom = Math.max(Math.min(0.06, this.cityOverviewZoom()), this.viewZoom / 1.45);
        this.renderFullMap();
      });
    }
    if (centerPlayerBtn) {
      centerPlayerBtn.addEventListener('click', () => {
        const ent = this.controllerManager.getActiveEntity();
        this.viewCenterX = ent.position.x;
        this.viewCenterZ = ent.position.z;
        this.viewZoom = 0.9; // Street-by-street detail zoom
        this.renderFullMap();
      });
    }
    if (fullIslandBtn) {
      fullIslandBtn.addEventListener('click', () => {
        // Fits all mapped districts, including on narrow screens.
        const b = overviewBounds;
        this.viewCenterX = (b.minX + b.maxX) * 0.5;
        this.viewCenterZ = (b.minZ + b.maxZ) * 0.5;
        this.viewZoom = this.cityOverviewZoom();
        this.renderFullMap();
      });
    }

    if (this.elSearchInput) {
      this.elSearchInput.addEventListener('input', () => this.search(this.elSearchInput.value));
    }

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.isFullMapOpen) {
        this.toggleFullMap(false);
      } else if (e.code === 'KeyM' && !isTypingInField(e)) {
        this.toggleFullMap(!this.isFullMapOpen);
      }
    });

    if (this.fullCanvas) {
      this.fullCanvas.style.touchAction = 'none';
      this.fullCanvas.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !this.isFullMapOpen || this.panPointerId !== null) return;
        e.preventDefault();
        this.panPointerId = e.pointerId;
        this.fullCanvas.setPointerCapture(e.pointerId);
        this.isPanning = true;
        this.dragMoved = false;
        this.panStart.x = e.clientX;
        this.panStart.y = e.clientY;
        this.panStart.cx = this.viewCenterX;
        this.panStart.cz = this.viewCenterZ;
        if (this.fullCanvasWrap) this.fullCanvasWrap.classList.add('is-panning');
      });

      this.fullCanvas.addEventListener('pointermove', (e) => {
        if (!this.isFullMapOpen || !this.fullCanvas) return;
        if (this.isPanning ? e.pointerId !== this.panPointerId : e.pointerType !== 'mouse') return;
        if (this.isPanning) {
          e.preventDefault();
          const dx = e.clientX - this.panStart.x;
          const dy = e.clientY - this.panStart.y;
          if (Math.hypot(dx, dy) > 5) this.dragMoved = true;
          this.viewCenterX = this.panStart.cx - dx / this.viewZoom;
          this.viewCenterZ = this.panStart.cz - dy / this.viewZoom;
          return;
        }

        const rect = this.fullCanvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        if (mx >= 0 && mx <= rect.width && my >= 0 && my <= rect.height) {
          const wPos = this.screenToWorld(mx, my, rect.width, rect.height);
          if (this.elHoverInfo) {
            if (this.inspectAtlas) {
              this.elHoverInfo.textContent = 'Klik op een gekleurd object';
              return;
            }
            if (this.inspectTrees || this.inspectYards) {
              this.elHoverInfo.textContent = this.inspectTrees ? 'Klik op een boom' : 'Klik op een erf of gebouw';
              return;
            }
            if (containsNavigationPoint && !containsNavigationPoint(wPos.x, wPos.z)) {
              this.elHoverInfo.textContent = 'Outside the travel area';
              return;
            }
            const landmark = this.scenicLandmarkAt(wPos, rect);
            if (!landmark && containsPlayablePoint && !containsPlayablePoint(wPos.x, wPos.z)) {
              this.elHoverInfo.textContent = 'Outside Gemeente Ede · Click to teleport here';
              return;
            }
            this.elHoverInfo.textContent = landmark
              ? `${landmark.name} · Click to teleport to the approach`
              : `${getLocationLabel(wPos.x, wPos.z, MAP_LANDMARKS)} · Click to teleport here`;
          }
        }
      });

      this.fullCanvas.addEventListener('pointerup', (e) => {
        if (e.pointerId !== this.panPointerId) return;
        const clicked = !this.dragMoved && Math.hypot(e.clientX - this.panStart.x, e.clientY - this.panStart.y) <= 5;
        this.cancelPan();
        if (clicked && this.isFullMapOpen && this.fullCanvas) {
          const rect = this.fullCanvas.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          if (mx >= 0 && mx <= rect.width && my >= 0 && my <= rect.height) {
            const point = this.screenToWorld(mx, my, rect.width, rect.height);
            if (this.inspectAtlas) {
              this.atlasInspector?.select(point);
              return;
            }
            if (this.inspectTrees) {
              this.treeInspector?.select(point);
              return;
            }
            if (this.inspectYards) {
              this.yardInspector?.select(point, this);
              return;
            }
            if (containsNavigationPoint && !containsNavigationPoint(point.x, point.z)) return;
            const landmark = this.scenicLandmarkAt(point, rect);
            if (landmark) {
              this.onLandmark(landmark.id);
              this.toggleFullMap(false);
              return;
            }
            const wPos = this.clampToManhattan(point);
            this.waypoint = {
              x: wPos.x,
              z: wPos.z,
              name: getLocationLabel(wPos.x, wPos.z, MAP_LANDMARKS)
            };
            if (this.onTeleport) {
              this.onTeleport(wPos.x, wPos.z);
            }
            this.toggleFullMap(false);
          }
        }
      });
      for (const type of ['pointercancel', 'lostpointercapture']) {
        this.fullCanvas.addEventListener(type, (e) => {
          if (e.pointerId === this.panPointerId) this.cancelPan();
        });
      }
      window.addEventListener('blur', () => this.cancelPan());
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.cancelPan();
      });

      // Wheel zoom about the cursor (the place under it stays put)
      this.fullCanvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        const zoom = Math.max(Math.min(0.06, this.cityOverviewZoom()), Math.min(MAX_ZOOM, this.viewZoom * factor));
        if (zoom === this.viewZoom) return;
        const rect = this.fullCanvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const before = this.screenToWorld(mx, my, rect.width, rect.height);
        this.viewZoom = zoom;
        this.viewCenterX = before.x - (mx - rect.width * 0.5) / this.viewZoom;
        this.viewCenterZ = before.z - (my - rect.height * 0.5) / this.viewZoom;
        // The animation loop draws the latest pan and wheel state once per frame.
      }, { passive: false });
    }
  }

  /**
   * Street / landmark search: highlights every stretch of the matching streets and frames them (or flies to the
   * matching landmark)
   */
  search(text) {
    const q = String(text || '').trim().toLowerCase();
    this.searchHighlight = q;
    this.searchPath = null;
    if (q.length > 0) {
      const lmMatch = MAP_LANDMARKS.find((l) => l.name.toLowerCase().includes(q) || l.short.toLowerCase().includes(q));
      const roads = ROAD_LABELS.filter((l) => l.lower.includes(q) || l.raw.includes(q));
      if (roads.length) {
        this.searchPath = new Path2D();
        const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        for (const l of roads) {
          addLine(this.searchPath, l.road.pts);
          b.minX = Math.min(b.minX, l.minX);
          b.maxX = Math.max(b.maxX, l.maxX);
          b.minZ = Math.min(b.minZ, l.minZ);
          b.maxZ = Math.max(b.maxZ, l.maxZ);
        }
        this.searchBounds = b;
      }
      if (lmMatch) {
        this.viewCenterX = lmMatch.x;
        this.viewCenterZ = lmMatch.z;
        this.viewZoom = Math.max(this.viewZoom, 0.9);
      } else if (roads.length) {
        const b = this.searchBounds;
        const { w, h } = this.fullSize();
        this.viewCenterX = (b.minX + b.maxX) * 0.5;
        this.viewCenterZ = (b.minZ + b.maxZ) * 0.5;
        const fit = Math.min(w / ((b.maxX - b.minX) * 1.3 + 1), h / ((b.maxZ - b.minZ) * 1.3 + 1));
        this.viewZoom = Math.max(0.05, Math.min(1.2, fit));
      }
    }
    this.renderFullMap();
  }

  cancelPan() {
    const id = this.panPointerId;
    this.panPointerId = null;
    this.isPanning = false;
    if (this.fullCanvasWrap) this.fullCanvasWrap.classList.remove('is-panning');
    if (id !== null && this.fullCanvas && this.fullCanvas.hasPointerCapture(id)) this.fullCanvas.releasePointerCapture(id);
  }

  toggleFullMap(open) {
    this.isFullMapOpen = Boolean(open);
    if (!this.isFullMapOpen) {
      this.cancelPan();
      this.treeInspector?.release();
      if (this.inspectTrees) this.fullStaticKey = '';
    }
    if (this.onToggle) this.onToggle(this.isFullMapOpen);
    if (!this.modal) return;
    this.modal.classList.toggle('hidden', !this.isFullMapOpen);
    if (this.isFullMapOpen) {
      // the HUD's popovers live in the top layer, above the map
      for (const pop of document.querySelectorAll('.popover[popover]')) {
        if (typeof pop.hidePopover === 'function' && pop.matches(':popover-open')) pop.hidePopover();
      }
      const ent = this.controllerManager.getActiveEntity();
      this.viewCenterX = ent.position.x;
      this.viewCenterZ = ent.position.z;
      this.resizeFullCanvas();
      this.renderFullMap();
      this.loadExteriorContext();
    }
  }

  loadExteriorContext() {
    if (!terrainBoundary?.length || this.exteriorRequested) return;
    this.exteriorRequested = true;
    for (const [key, pending] of [
      ['terrainMap', loadTerrainMap()],
      ['canopyMap', loadCanopyMap()],
      ['exteriorBuildingMap', loadExteriorBuildingMap()],
      ['fringePavingMap', loadFringePavingMap()]
    ]) {
      pending.then(layer => {
        if (!layer) return;
        this[key] = layer;
        this.miniCache = null;
        this.fullStaticKey = '';
      }).catch(error => console.warn('[Ede map] Exterior context unavailable:', error));
    }
  }

  resizeFullCanvas() {
    if (!this.fullCanvas) return;
    // Layout size (the opening animation's transforms don't change it), at most ~6 megapixels however large the screen
    const w = this.fullCanvas.clientWidth || window.innerWidth;
    const h = this.fullCanvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(6e6 / Math.max(1, w * h)));
    this.fullDpr = dpr;
    this.fullCanvas.width = Math.max(1, Math.floor(w * dpr));
    this.fullCanvas.height = Math.max(1, Math.floor(h * dpr));
  }

  cityOverviewZoom() {
    const { w, h } = this.fullSize();
    const { minX, maxX, minZ, maxZ } = overviewBounds;
    return Math.min(MAX_ZOOM, w / ((maxX - minX) * 1.15), h / ((maxZ - minZ) * 1.06));
  }

  // Full map size in CSS pixels
  fullSize() {
    const dpr = this.fullDpr || 1;
    if (!this.fullCanvas) return { w: 1200, h: 800 };
    return { w: this.fullCanvas.width / dpr, h: this.fullCanvas.height / dpr };
  }

  screenToWorld(sx, sy, width, height) {
    return {
      x: this.viewCenterX + (sx - width * 0.5) / this.viewZoom,
      z: this.viewCenterZ + (sy - height * 0.5) / this.viewZoom
    };
  }

  scenicLandmarkAt(point, { width, height }) {
    if (!this.onLandmark || (GEO.city === 'Ede' && this.viewZoom < LANDMARK_PIN_ZOOM)) return null;
    let closest = null;
    let bestDistance = 6;
    for (const landmark of MAP_LANDMARKS) {
      const { x, z } = landmark;
      if (Math.abs(x - this.viewCenterX) * this.viewZoom > width * 0.48 ||
          Math.abs(z - this.viewCenterZ) * this.viewZoom > height * 0.48) continue;
      const distance = Math.hypot(x - point.x, z - point.z) * this.viewZoom;
      if (distance >= bestDistance) continue;
      bestDistance = distance;
      closest = landmark;
    }
    if (!closest || !TELEPORT_LOCATIONS[closest.id]?.focus) return null;
    const { x, z } = closest;
    return x >= ISLAND_BOUNDS.minX && x <= ISLAND_BOUNDS.maxX && z >= ISLAND_BOUNDS.minZ && z <= ISLAND_BOUNDS.maxZ
      ? closest : null;
  }

  clampToManhattan(p) {
    let point;
    if (GEO.city === 'Ede' && GEO.ede?.meta.playableBoundary?.length) {
      point = constrainNavigation(p.x, p.z);
    } else {
      const z = Math.max(ISLAND_BOUNDS.minZ + 25, Math.min(ISLAND_BOUNDS.maxZ - 25, p.z));
      const shore = getIslandBoundsAtZ(z);
      const x = Math.max(shore.westX + 12, Math.min(shore.eastX - 12, p.x));
      point = constrainNavigation?.(x, z) ?? { x, z };
    }
    if (GEO.city === 'Ede') {
      const block = blockAt(point.x, point.z);
      if (waterAt(point.x, point.z) || (block && !block.sidewalk && !block.park)) {
        const road = nearestDrivingPoint(point.x, point.z);
        if (road) return { x: road.x, z: road.z };
      }
    }
    return point;
  }

  textWidth(ctx, text) {
    const key = `${ctx.font}|${ctx.letterSpacing || ''}|${text}`;
    let w = this.textWidths.get(key);
    if (w === undefined) {
      w = ctx.measureText(text).width;
      this.textWidths.set(key, w);
    }
    return w;
  }

  /**
   * The ground: land & water, Manhattan with its piers, parkland, blocks, Central Park, building footprints, landmark
   * lots, the main streets at low zoom, shore highways, bridges and the search highlight (world transform of view v)
   */
  drawWorld(ctx, v, isMinimap) {
    const L = mapLayers();
    const s = v.s;
    const overview = GEO.city === 'Ede' && s < LOCAL_DETAIL_ZOOM;
    const landCover = overview ? overviewLandCover(L) : null;
    const px = (n) => n / s; // screen pixels -> metres (line widths)
    v.world(ctx);
    if (L.exterior) {
      ctx.save();
      ctx.clip(L.exterior);
      ctx.fillStyle = MAP.exteriorLand;
      ctx.fill(L.exterior);
      if (this.terrainMap) {
        const { image, x0, z0, width, height } = this.terrainMap;
        ctx.save();
        ctx.globalAlpha = 0.3;
        ctx.drawImage(image, x0, z0, width, height);
        ctx.restore();
      }
      if (this.canopyMap) {
        const { image, x0, z0, width, height } = this.canopyMap;
        ctx.drawImage(image, x0, z0, width, height);
      }
      ctx.restore();
    }
    ctx.save();
    if (GEO.city === 'Ede') ctx.clip(L.travel, 'evenodd');
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // 1. Land around the harbour & the islands
    ctx.fillStyle = MAP.land;
    ctx.fill(L.fillers);
    ctx.fill(L.land);
    ctx.fillStyle = MAP.islands;
    ctx.fill(L.islands);
    if (!isMinimap) {
      ctx.lineWidth = px(1.4);
      ctx.strokeStyle = MAP.landEdge;
      ctx.stroke(L.land);
      ctx.strokeStyle = MAP.islandsEdge;
      ctx.stroke(L.islands);
    }

    // 2. Piers, then Manhattan (roadway deck colour: the streets are the gaps between the blocks) in its bulkhead line
    ctx.fillStyle = MAP.piers;
    ctx.fill(L.piers);
    ctx.fillStyle = GEO.city === 'Ede' ? MAP.land : MAP.streets;
    ctx.fill(L.manhattan);
    if (!overview && this.fringePavingMap) {
      ctx.fillStyle = MAP.streets;
      this.fringePavingMap.each(v, path => ctx.fill(path));
    }

    // 3. Parkland, blocks (curb islands) and park blocks
    ctx.fillStyle = MAP.park;
    if (landCover) {
      const { parkCanvas } = landCover;
      ctx.drawImage(parkCanvas, ISLAND_BOUNDS.minX, ISLAND_BOUNDS.minZ,
        parkCanvas.width / LOCAL_DETAIL_ZOOM, parkCanvas.height / LOCAL_DETAIL_ZOOM);
    } else {
      L.parkLand.each(v, (p) => ctx.fill(p));
      ctx.fillStyle = MAP.block;
      L.blocks.each(v, (p) => ctx.fill(p));
      if (s >= 0.22) {
        ctx.strokeStyle = MAP.blockEdge;
        ctx.lineWidth = px(Math.min(1.2, 0.5 + s));
        L.blocks.each(v, (p) => ctx.stroke(p));
      }
      ctx.fillStyle = MAP.park;
      L.parkBlocks.each(v, (p) => ctx.fill(p));
      if (s >= 0.1) {
        ctx.strokeStyle = MAP.parkEdge;
        ctx.lineWidth = px(1);
        L.parkBlocks.each(v, (p) => ctx.stroke(p));
      }
    }

    ctx.fillStyle = MAP.streets;
    ctx.strokeStyle = MAP.streets;
    for (const field of L.airfields) {
      if (field.polygon) ctx.fill(field.path, 'evenodd');
      else { ctx.lineWidth = Math.max(field.width, px(0.5)); ctx.stroke(field.path); }
    }
    for (const road of L.edeRoads) {
      if (overview && !road.major) continue;
      if (road.pedestrian && s < 0.07) continue;
      ctx.strokeStyle = road.pedestrian ? MAP.blockEdge : MAP.streets;
      ctx.lineWidth = Math.max(road.width, px(overview ? 0.8 : 0.5));
      road.layer.each(v, path => ctx.stroke(path));
    }

    // 4. Mapped water bodies
    if (landCover) {
      ctx.fillStyle = MAP.pond;
      landCover.water.each(v, path => ctx.fill(path));
    } else if (v.sees(L.cpBounds)) {
      ctx.fillStyle = MAP.lawn;
      ctx.fill(L.cpLawns);
      ctx.strokeStyle = MAP.drive;
      ctx.lineWidth = Math.max(px(1), 7);
      ctx.stroke(L.cpDrives);
      ctx.strokeStyle = MAP.transverse;
      ctx.lineWidth = Math.max(px(1), 10);
      ctx.stroke(L.cpTransverses);
      ctx.fillStyle = MAP.pond;
      ctx.fill(L.cpWater);
      ctx.strokeStyle = MAP.pondEdge;
      ctx.lineWidth = px(1);
      ctx.stroke(L.cpWater);
    }

    ctx.strokeStyle = MAP.streets;
    for (const road of L.edeBridges) {
      if (overview && !road.major) continue;
      ctx.lineWidth = Math.max(road.width, px(0.5));
      road.layer.each(v, path => ctx.stroke(path));
    }

    // 5. Building footprints, lowest first
    if (s >= BUILDING_FOOTPRINT_ZOOM) {
      const fp = footprintLayers(this.allBlocks);
      if (fp) {
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = MAP.buildings[i];
          fp.tones[i].each(v, (p) => ctx.fill(p));
        }
        if (s >= 0.6) {
          ctx.strokeStyle = MAP.buildingEdge;
          ctx.lineWidth = px(0.8);
          for (let i = 0; i < 3; i++) fp.tones[i].each(v, (p) => ctx.stroke(p));
        }
      }
    }

    // 6. Landmark lots (real OpenStreetMap outlines)
    if (s >= 0.05) {
      ctx.fillStyle = MAP.block;
      ctx.fill(L.landmarks);
      ctx.fillStyle = MAP.landmarkFill;
      ctx.fill(L.landmarks);
      ctx.strokeStyle = MAP.landmarkEdge;
      ctx.lineWidth = px(Math.max(0.9, Math.min(1.6, 1.4 * s)));
      ctx.stroke(L.landmarks);
    }

    // 7. Main streets as lines at low zoom
    if (s < 0.16) {
      ctx.strokeStyle = MAP.mainRoads;
      ctx.lineWidth = px(s < 0.05 ? 0.7 : 1.1);
      L.mainRoads.each(v, (p) => ctx.stroke(p));
    }

    // 8. Shore highways
    ctx.strokeStyle = MAP.highway;
    ctx.lineWidth = Math.max(px(isMinimap ? 2.4 : 1.6), 14);
    ctx.stroke(L.highways);

    // 9. Bridges
    ctx.strokeStyle = MAP.bridge;
    ctx.lineCap = 'butt';
    for (const br of L.bridges) {
      ctx.lineWidth = Math.max(px(2), br.width);
      ctx.stroke(br.path);
    }
    ctx.lineCap = 'round';

    if (!isMinimap && GEO.ede?.railways.length) {
      ctx.strokeStyle = MAP.halo;
      ctx.lineWidth = px(3);
      ctx.stroke(L.railways);
      ctx.strokeStyle = MAP.railway;
      ctx.lineWidth = px(1.2);
      ctx.setLineDash([px(5), px(4)]);
      ctx.stroke(L.railways);
      ctx.setLineDash([]);
    }

    // 10. Search highlight: every stretch of the matching streets
    if (this.searchPath && !isMinimap) {
      ctx.strokeStyle = MAP.search;
      ctx.lineWidth = Math.max(px(3), 9);
      ctx.stroke(this.searchPath);
    }
    ctx.restore();
    if (!overview && this.exteriorBuildingMap) {
      ctx.fillStyle = MAP.exteriorBuilding;
      this.exteriorBuildingMap.each(v, path => ctx.fill(path));
    }
    ctx.strokeStyle = MAP.shore;
    ctx.lineWidth = px(isMinimap ? 1 : 1.4);
    ctx.stroke(L.manhattan);
    if (L.travel !== L.manhattan) {
      ctx.strokeStyle = 'rgba(255, 183, 89, 0.48)';
      ctx.lineWidth = px(0.8);
      ctx.setLineDash([px(3), px(3)]);
      ctx.stroke(L.travel);
      ctx.setLineDash([]);
    }
  }

  /**
   * Street names along the streets (screen transform of view v): the best anchor of each street that fits its name,
   * one label per street per `sameNameGap` pixels, none overlapping another (or the boxes already in `placed`)
   */
  drawRoadLabels(ctx, v, { fontPx = 10, maxLabels = 400, sameNameGap = 260, placed = [], majorOnly = false } = {}) {
    const s = v.s;
    const q = this.searchHighlight;
    ctx.font = `600 ${fontPx}px ${FONT}`;
    const inset = (fontPx * 2.5) / s;
    const minX = v.minX + inset;
    const maxX = v.maxX - inset;
    const minZ = v.minZ + inset;
    const maxZ = v.maxZ - inset;
    const cands = [];
    for (const l of ROAD_LABELS) {
      if (l.maxX < minX || l.minX > maxX || l.maxZ < minZ || l.minZ > maxZ) continue;
      const hit = q.length > 0 && (l.lower.includes(q) || l.raw.includes(q));
      if (majorOnly && !l.major && !hit) continue;
      const width = this.textWidth(ctx, l.text);
      const need = (width + 14) / s;
      for (const a of l.anchors) {
        if (a.len < need || a.x < minX || a.x > maxX || a.z < minZ || a.z > maxZ) continue;
        const d = Math.hypot(a.x - v.cx, a.z - v.cz) * s;
        cands.push({ l, a, width, hit, score: (hit ? 1e6 : 0) + (l.highway ? 3000 : 0) + (l.major ? 2000 : 0) + Math.min(a.len * s, 400) - d * 0.5 });
      }
    }
    cands.sort((a, b) => b.score - a.score);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = MAP.halo;
    const byName = new Map();
    let n = 0;
    for (const c of cands) {
      if (n >= maxLabels) break;
      const X = v.toX(c.a.x);
      const Y = v.toY(c.a.z);
      const same = byName.get(c.l.text);
      if (same && same.some(([x, y]) => Math.hypot(x - X, y - Y) < sameNameGap)) continue;
      const hw = c.width * 0.5 + 3;
      const hh = fontPx * 0.5 + 2;
      const ca = Math.abs(Math.cos(c.a.ang));
      const sa = Math.abs(Math.sin(c.a.ang));
      const bx = hw * ca + hh * sa;
      const by = hw * sa + hh * ca;
      const box = [X - bx, Y - by, X + bx, Y + by];
      if (overlaps(placed, box)) continue;
      placed.push(box);
      if (same) same.push([X, Y]);
      else byName.set(c.l.text, [[X, Y]]);
      ctx.save();
      ctx.translate(X, Y);
      ctx.rotate(c.a.ang);
      ctx.fillStyle = c.hit ? MAP.search : c.l.highway ? '#e3a857' : c.l.major ? '#e8ebf0' : '#9ba5b3';
      ctx.strokeText(c.l.text, 0, 0);
      ctx.fillText(c.l.text, 0, 0);
      ctx.restore();
      n++;
    }
    ctx.textBaseline = 'alphabetic';
  }

  update() {
    // The full map covers the whole screen, radar included
    if (this.isFullMapOpen) {
      this.renderFullMap();
    } else {
      this.renderMinimap();
    }
  }

  // =========================================================================
  // 1. LIVE MINIMAP (BOTTOM-LEFT HUD)
  // =========================================================================
  renderMinimap() {
    if (!this.miniCtx || !this.miniCanvas) return;
    // Nothing to draw while the radar is hidden (narrow screens, clean view)
    if (!this.miniCanvas.offsetParent || document.body.classList.contains('hud-minimized')) return;
    const ctx = this.miniCtx;
    // Radar size in CSS pixels, backed at the device pixel ratio (crisp street names on HiDPI screens)
    const w = this.miniCanvas.clientWidth;
    const h = this.miniCanvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(w * dpr);
    const bh = Math.round(h * dpr);
    if (this.miniCanvas.width !== bw || this.miniCanvas.height !== bh) {
      this.miniCanvas.width = bw;
      this.miniCanvas.height = bh;
      this.miniCache = null;
    }

    const ent = this.controllerManager.getActiveEntity();
    const px = ent.position.x;
    const pz = ent.position.z;
    // Ground-level radar shows ~800 m of the city; it zooms out as the camera climbs (helicopter)
    const target = Math.max(0.05, RADAR_SCALE / (1 + Math.max(0, ent.position.y - 25) / 180));
    this.miniScale += (target - this.miniScale) * 0.08;
    const scale = this.miniScale;

    const { currentLookAt, currentPos } = this.cameraSystem;
    const camAngle = Math.atan2(currentLookAt.x - currentPos.x, currentLookAt.z - currentPos.z);
    const fp = footprintLayers(this.allBlocks);
    const version = fp ? fp.version : 0;
    let c = this.miniCache;
    // Compare against the last *drawn* positions so slow motion accumulates.
    // Traffic can move independently of the player, even while parked.
    const last = c?.lastDraw;
    const blips = this.miniBlips ??= [];
    blips.length = 0;
    const cars = this.trafficSystem?.cars;
    for (let i = 0; i < (cars?.length ?? 0); i += 2) {
      const x = (cars[i].x - px) * scale, y = (cars[i].z - pz) * scale;
      if (Math.abs(x) < w * 0.5 && Math.abs(y) < h * 0.5) blips.push(x, y);
    }
    if (last && c.version === version && last.w === w && last.h === h && last.dpr === dpr &&
        Math.abs(px - last.x) * scale < 0.05 && Math.abs(pz - last.z) * scale < 0.05 &&
        Math.abs(scale / last.scale - 1) * Math.max(w, h) < 0.1 &&
        Math.abs(camAngle - last.angle) * 58 < 0.05 && Math.abs(ent.heading - last.heading) * 9 < 0.05 &&
        blips.length === last.blips.length && blips.every((p, i) => Math.abs(p - last.blips[i]) < 0.4 / dpr)) return;

    if (this.elMiniStreet && (!last || px !== last.x || pz !== last.z)) {
      const label = getLocationLabel(px, pz, MAP_LANDMARKS);
      if (label !== this.miniStreetText) {
        this.miniStreetText = label;
        this.elMiniStreet.textContent = label;
      }
    }

    // Ground layers & street names come from a cached render twice the radar's size, redrawn when the player nears its
    // edge or the zoom drifts (or the buildings arrive)
    if (!c || c.version !== version || Math.abs(scale / c.s - 1) > 0.12 ||
      Math.abs(px - c.cx) > w / c.s - w / (2 * scale) - 8 / scale ||
      Math.abs(pz - c.cz) > h / c.s - h / (2 * scale) - 8 / scale) {
      if (!c) {
        c = this.miniCache = { canvas: document.createElement('canvas') };
        c.canvas.width = bw * 2;
        c.canvas.height = bh * 2;
        c.ctx = c.canvas.getContext('2d');
      }
      c.cx = px;
      c.cz = pz;
      c.s = scale;
      c.version = version;
      c.ctx.setTransform(1, 0, 0, 1, 0, 0);
      c.ctx.fillStyle = MAP.water;
      c.ctx.fillRect(0, 0, bw * 2, bh * 2);
      const cv = new MapView(px, pz, scale, w * 2, h * 2, dpr);
      if (!this.exteriorRequested && playableBoundsCovered &&
          !playableBoundsCovered(cv.minX, cv.minZ, cv.maxX, cv.maxZ)) this.loadExteriorContext();
      this.drawWorld(c.ctx, cv, true);
      this.drawRecreationOverlay(c.ctx, cv, true);
      cv.screen(c.ctx);
      this.drawRoadLabels(c.ctx, cv, { fontPx: 9.5, maxLabels: 28, sameNameGap: 180 });
    }

    const drawn = c.lastDraw ??= { blips: [] };
    this.miniBlips = drawn.blips;
    Object.assign(drawn, { x: px, z: pz, scale, angle: camAngle, heading: ent.heading, w, h, dpr, blips });
    const v = new MapView(px, pz, scale, w, h, dpr);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = MAP.water;
    ctx.fillRect(0, 0, bw, bh);
    const k = scale / c.s;
    ctx.drawImage(c.canvas, dpr * ((c.cx - w / c.s - px) * scale + w * 0.5), dpr * ((c.cz - h / c.s - pz) * scale + h * 0.5),
      dpr * w * 2 * k, dpr * h * 2 * k);

    v.screen(ctx);
    const toX = (wx) => v.toX(wx);
    const toY = (wz) => v.toY(wz);

    // Live moving traffic blips on radar
    ctx.fillStyle = 'rgba(226, 232, 240, 0.34)';
    for (let i = 0; i < blips.length; i += 2) {
      ctx.fillRect(blips[i] - 1, blips[i + 1] - 1, 2, 2);
    }

    // Landmark blips
    for (const lm of MAP_LANDMARKS) {
      const lx = toX(lm.x);
      const ly = toY(lm.z);
      if (Math.abs(lx) < w * 0.48 && Math.abs(ly) < h * 0.48) {
        ctx.fillStyle = MAP.halo;
        ctx.beginPath();
        ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(lx, ly, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Camera FOV Cone & Player Arrow at center (0, 0)
    ctx.save();
    ctx.rotate(-camAngle + Math.PI);
    if (!c.gradient) {
      c.gradient = ctx.createRadialGradient(0, 0, 2, 0, 0, 58);
      c.gradient.addColorStop(0, 'rgba(255, 255, 255, 0.3)');
      c.gradient.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    }
    ctx.fillStyle = c.gradient;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 58, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Player heading arrow
    ctx.save();
    ctx.rotate(-ent.heading + Math.PI);
    drawPlayerArrow(ctx, -9, 6.5, 7);
    ctx.restore();

    ctx.restore();
  }

  // =========================================================================
  // 2. FULL EDE INTERACTIVE STREET MAP ([M])
  // =========================================================================
  drawRecreationOverlay(ctx, view, mini = false) {
    if (!this.recreationMode) return;
    const walking = this.recreationMode === 'walk';
    if (!this.recreationPaths) {
      const walk = new Path2D(), cycle = new Path2D();
      addLine(walk, DOESBURGERMOLENPAD);
      for (const link of EDE_CYCLE_LINKS) addLine(cycle, link);
      this.recreationPaths = { walk, cycle };
    }
    const path = this.recreationPaths[this.recreationMode];
    const tint = walking ? WALK_COLOR : CYCLE_COLOR;
    const width = walking ? 4 : 2.6;
    ctx.save();
    view.world(ctx);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = MAP.halo;
    ctx.lineWidth = (width + 2) / view.s;
    ctx.stroke(path);
    ctx.strokeStyle = tint;
    ctx.lineWidth = width / view.s;
    ctx.stroke(path);

    const pins = walking ? [['Kernhem', ...DOESBURGERMOLENPAD.slice(0, 2)]] : EDE_CYCLE_JUNCTIONS;
    const pinSize = walking || mini ? 5.5 : 9;
    const drawn = [];
    view.screen(ctx);
    ctx.font = `700 10px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [label, x, z] of pins) {
      const lx = view.toX(x), lz = view.toY(z);
      if (Math.abs(lx) > view.w * 0.5 + 10 || Math.abs(lz) > view.h * 0.5 + 10 ||
          drawn.some(([px, pz]) => Math.hypot(px - lx, pz - lz) < 2 * pinSize + 3)) continue;
      drawn.push([lx, lz]);
      ctx.beginPath();
      ctx.arc(lx, lz, pinSize, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = MAP.halo;
      ctx.fillStyle = tint;
      ctx.stroke();
      ctx.fill();
      if (!walking) {
        ctx.fillStyle = MAP.water;
        ctx.font = `700 ${mini ? 7 : 10}px ${FONT}`;
        ctx.fillText(label, lx, lz + 0.5);
      } else if (!mini) {
        ctx.strokeStyle = MAP.halo;
        ctx.lineWidth = 3;
        ctx.strokeText(label, lx, lz - 15);
        ctx.fillText(label, lx, lz - 15);
      }
    }
    ctx.restore();
  }

  renderFullMap() {
    if (!this.fullCtx || !this.fullCanvas || !this.isFullMapOpen) return;
    const ctx = this.fullCtx;
    const dpr = this.fullDpr || 1;
    const { w, h } = this.fullSize();
    const v = new MapView(this.viewCenterX, this.viewCenterZ, this.viewZoom, w, h, dpr);

    const ent = this.controllerManager.getActiveEntity();
    if (this.elPlayerInfo) {
      const text = `You are at ${getLocationLabel(ent.position.x, ent.position.z, MAP_LANDMARKS)}`;
      if (text !== this.playerInfoText) {
        this.playerInfoText = text;
        this.elPlayerInfo.textContent = text;
      }
    }

    // Ground layers, names & landmark pins: re-rendered only when the view, the search or the buildings change
    const fp = v.s >= BUILDING_FOOTPRINT_ZOOM ? footprintLayers(this.allBlocks) : null;
    const key = `${v.cx}|${v.cz}|${v.s}|${this.fullCanvas.width}|${this.fullCanvas.height}|${this.searchHighlight}|${this.recreationMode}|${fp ? fp.version : 0}`;
    if (!this.fullStatic) this.fullStatic = document.createElement('canvas');
    if (key !== this.fullStaticKey) {
      this.fullStaticKey = key;
      const sc = this.fullStatic;
      if (sc.width !== this.fullCanvas.width || sc.height !== this.fullCanvas.height) {
        sc.width = this.fullCanvas.width;
        sc.height = this.fullCanvas.height;
      }
      this.renderFullMapStatic(sc.getContext('2d'), v);
    }

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.fullStatic, 0, 0);
    v.screen(ctx);
    const toX = (wx) => v.toX(wx);
    const toY = (wz) => v.toY(wz);

    // Live Player Blip & Heading Arrow, with a slow pulse to find it at a glance
    const px = toX(ent.position.x);
    const py = toY(ent.position.z);

    ctx.save();
    ctx.translate(px, py);
    const pulse = (performance.now() % 1800) / 1800;
    ctx.fillStyle = `rgba(255, 255, 255, ${0.24 * (1 - pulse)})`;
    ctx.beginPath();
    ctx.arc(0, 0, 10 + pulse * 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(-ent.heading + Math.PI);
    drawPlayerArrow(ctx, -11, 7.5, 8);
    ctx.restore();

    ctx.restore();
  }

  renderFullMapStatic(ctx, v) {
    const { w, h, s } = v;
    ctx.save();
    // 1. Harbor & River Water Base
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = MAP.water;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    // 2. The ground: boroughs, islands, Manhattan's blocks, parks, footprints, highways & bridges
    this.drawWorld(ctx, v, false);
    this.drawRecreationOverlay(ctx, v);

    v.screen(ctx);
    const toX = (wx) => v.toX(wx);
    const toY = (wz) => v.toY(wz);

    // 3. Iconic Landmark Pins & Collision-Free Labels (placed first: their boxes keep the other names clear)
    ctx.font = `700 11px ${FONT}`;
    const placed = [];
    const pins = [];
    const landmarks = GEO.city === 'Ede' && s < LANDMARK_PIN_ZOOM ? [] : MAP_LANDMARKS;
    for (const lm of landmarks) {
      const lx = toX(lm.x);
      const ly = toY(lm.z);
      if (Math.abs(lx) > w * 0.48 || Math.abs(ly) > h * 0.48) continue;
      const labelW = this.textWidth(ctx, lm.short) + 6;
      const box = [lx + 6, ly - 8, lx + 8 + labelW, ly + 7];
      const showLabel = !overlaps(placed, box);
      placed.push([lx - 6, ly - 6, lx + 6, ly + 6]);
      if (showLabel) placed.push(box);
      pins.push({ lm, lx, ly, showLabel });
    }

    // Named places stay readable at the scale of the municipality.
    if (s <= 0.3) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 12px ${FONT}`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = MAP.halo;
      ctx.fillStyle = '#bec8d3';
      for (const { name, place, labelPoint: [x, z] } of PLACE_LABELS) {
        if (place === 'hamlet' && s < 0.065) continue;
        const dx = toX(x), dy = toY(z);
        const half = this.textWidth(ctx, name) * 0.5 + 5;
        const box = [dx - half, dy - 8, dx + half, dy + 8];
        if (box[0] < -w * 0.48 || box[2] > w * 0.48 || Math.abs(dy) > h * 0.47 || overlaps(placed, box)) continue;
        placed.push(box);
        ctx.strokeText(name, dx, dy);
        ctx.fillText(name, dx, dy);
      }
    }

    // 4. Named parks
    if (s >= 0.035 && s <= 1.2) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 10.5px ${FONT}`;
      ctx.fillStyle = 'rgba(168, 178, 192, 0.46)';
      const tracking = 'letterSpacing' in ctx;
      if (tracking) ctx.letterSpacing = '1.8px';
      for (const [label, x, z] of PARK_LABELS) {
        const dx = toX(x), dy = toY(z);
        if (Math.abs(dx) > w * 0.47 || Math.abs(dy) > h * 0.47) continue;
        const half = this.textWidth(ctx, label) * 0.5 + 4;
        const box = [dx - half, dy - 8, dx + half, dy + 8];
        if (box[0] < -w * 0.48 || box[2] > w * 0.48 || overlaps(placed, box)) continue;
        placed.push(box);
        ctx.fillText(label, dx, dy);
      }
      if (tracking) ctx.letterSpacing = '0px';
    }
    ctx.textBaseline = 'alphabetic';

    // 5. Street & Avenue names along their real course (collision-free at all zoom levels)
    const fontPx = Math.max(9, Math.min(12, Math.round(9.5 * Math.sqrt(Math.max(s, 0.4)))));
    this.drawRoadLabels(ctx, v, { fontPx, maxLabels: 420, sameNameGap: 300, placed, majorOnly: s < 0.3 });

    ctx.font = `700 11px ${FONT}`;
    ctx.textAlign = 'left';
    for (const { lm, lx, ly, showLabel } of pins) {
      ctx.fillStyle = MAP.halo;
      ctx.beginPath();
      ctx.arc(lx, ly, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(lx, ly, 4.2, 0, Math.PI * 2);
      ctx.fill();
      if (showLabel) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = MAP.halo;
        ctx.strokeText(lm.short, lx + 9, ly + 4);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(lm.short, lx + 9, ly + 4);
      }
    }

    if (this.inspectYards) this.yardInspector?.draw(ctx, v);
    if (this.inspectTrees) this.treeInspector?.draw(ctx, v);
    if (this.inspectAtlas) this.atlasInspector?.draw(ctx, v);
    // 6. Scale bar (true metres); the true-north compass sits with the map controls (index.html)
    this.drawScaleBar(ctx, v);
    ctx.restore();
  }

  drawScaleBar(ctx, v) {
    const target = 120 / v.s; // metres in ~120 px
    const pow = Math.pow(10, Math.floor(Math.log10(target)));
    const step = [1, 2, 5, 10].map((m) => m * pow).filter((m) => m <= target).pop() || pow;
    const len = step * v.s;
    const x0 = -v.w * 0.5 + 24;
    const y0 = v.h * 0.5 - 26;
    const label = step >= 1000 ? `${step / 1000} km` : `${step} m`;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0 - 6);
    ctx.lineTo(x0, y0);
    ctx.lineTo(x0 + len, y0);
    ctx.lineTo(x0 + len, y0 - 6);
    ctx.strokeStyle = MAP.halo;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(236, 239, 244, 0.92)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = `650 11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.lineWidth = 3;
    ctx.strokeStyle = MAP.halo;
    ctx.strokeText(label, x0 + len + 8, y0 + 3);
    ctx.fillStyle = 'rgba(236, 239, 244, 0.95)';
    ctx.fillText(label, x0 + len + 8, y0 + 3);
  }
}

export { NYCMapSystem, getEdeMapRoute };
