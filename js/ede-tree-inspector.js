import { decodeLidarTile } from './ede-lidar-trees.js';

const names = {
  larch: 'Lariks', locust: 'Valse christusdoorn', spruce: 'Spar', 'weeping-willow': 'Treurwilg',
  alder: 'Els', apple: 'Appel', ash: 'Es', beech: 'Beuk', birch: 'Berk', 'black-locust': 'Robinia',
  cherry: 'Kers', 'columnar-poplar': 'Zuilpopulier', 'copper-beech': 'Rode beuk', 'douglas-fir': 'Douglasspar',
  elm: 'Iep', 'hop-hornbeam': 'Hopbeuk', hornbeam: 'Haagbeuk', 'horse-chestnut': 'Paardenkastanje',
  linden: 'Linde', maple: 'Esdoorn', oak: 'Eik', plane: 'Plataan', poplar: 'Populier', 'red-oak': 'Amerikaanse eik',
  rowan: 'Lijsterbes', 'scots-pine': 'Grove den', 'sweet-chestnut': 'Tamme kastanje', willow: 'Wilg'
};
const colors = ['#52e6bb', '#f9c664', '#b6c4d2'];
const minZoom = 1.4;
const tileKey = (tx, tz) => tx * 65536 + tz;

export function createTreeInspector(map, ai, registry) {
  const panel = document.getElementById('tree-detail');
  const status = document.getElementById('tree-status');
  const mapped = new Map(), tiles = new Map();
  const { inventory } = ai;
  let lidar, selected;
  let visible = [];
  for (let i = 0; i < inventory.count; i++) {
    const { x, z } = inventory.record(i);
    const id = tileKey(Math.floor(x / 512), Math.floor(z / 512));
    if (!mapped.has(id)) mapped.set(id, []);
    mapped.get(id).push(i);
  }

  function refresh() {
    map.fullStaticKey = '';
  }
  function load() {
    if (lidar) return;
    ai.loadTiles().then(result => {
      lidar = result;
      refresh();
    });
  }

  // Fetch only the source coordinates for AHN tiles in the atlas viewport. The 3D camera
  // has an independent streaming radius and does not have to move to inspect a tree.
  function request(tx, tz, id) {
    const index = lidar?.tile(tx, tz);
    if (!index) return;
    const controller = new AbortController();
    const tile = { controller };
    tiles.set(id, tile);
    const url = new URL(`../assets/ede-lidar-trees/${tx}_${tz}.bin`, import.meta.url);
    fetch(url, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('AHN-tegel ontbreekt');
      return response.arrayBuffer();
    }).then(buffer => {
      if (controller.signal.aborted) return;
      const view = decodeLidarTile(buffer, tx, tz, index.count);
      const scores = lidar.scores(tx, tz, view);
      if (!scores) throw new Error('AHN-tegel gewijzigd');
      Object.assign(tile, { view, scores, count: index.count });
      refresh();
    }).catch(() => {
      if (controller.signal.aborted) return;
      tile.failed = true;
      refresh();
    });
  }

  function release(keep = new Set()) {
    for (const [id, tile] of tiles) if (!keep.has(id)) {
      tile.controller.abort();
      tiles.delete(id);
    }
  }

  function draw(ctx, v) {
    visible = [];
    if (v.s < minZoom) {
      release();
      status.textContent = 'Zoom verder in om afzonderlijke bomen te bekijken.';
      return;
    }
    const wanted = new Set();
    function add(row) {
      const { x, z } = row;
      if (x < v.minX || x > v.maxX || z < v.minZ || z > v.maxZ) return;
      if (row.source === 'inventory') {
        const key = `${x}/${z}`;
        row.registered = registry?.get(key);
        row.hasRecord = row.registered || registry?.hasGeoVisia?.(key);
      }
      visible.push(row);
    }
    for (let tx = Math.floor(v.minX / 512); tx <= Math.floor(v.maxX / 512); tx++) {
      for (let tz = Math.floor(v.minZ / 512); tz <= Math.floor(v.maxZ / 512); tz++) {
        const id = tileKey(tx, tz);
        wanted.add(id);
        for (const i of mapped.get(id) ?? []) add(inventory.record(i));
        if (!tiles.has(id)) request(tx, tz, id);
        const tile = tiles.get(id);
        if (!tile?.view) continue;
        const { count, view, scores } = tile;
        for (let j = 0, pos = 12; j < count; j++, pos += 6) {
          add({ x: tx * 512 + view.getUint16(pos, true) / 10, z: tz * 512 + view.getUint16(pos + 2, true) / 10,
            model: lidar.labels[scores[2 * j]], confidence: scores[2 * j + 1], source: 'AHN6',
            height: view.getUint8(pos + 4) / 5, width: view.getUint8(pos + 5) / 10 });
        }
      }
    }
    release(wanted);
    const pending = Array.from(tiles.values());
    status.textContent = lidar === null || pending.some(t => t.failed) ? 'Een deel van de AHN-bomen ontbreekt.'
      : !lidar || pending.some(t => !t.view) ? 'AHN-bomen laden…'
      : `${visible.length.toLocaleString('nl-NL')} boomrecords in beeld`;
    ctx.save();
    v.world(ctx);
    const radius = 2.8 / v.s;
    for (const group of [2, 1, 0]) {
      ctx.beginPath();
      for (const row of visible) {
        if ((row.hasRecord ? 0 : row.confidence >= inventory.threshold ? 1 : 2) !== group) continue;
        ctx.moveTo(row.x + radius, row.z);
        ctx.arc(row.x, row.z, radius, 0, Math.PI * 2);
      }
      ctx.fillStyle = colors[group];
      ctx.fill();
      ctx.strokeStyle = '#0c2032';
      ctx.lineWidth = .85 / v.s;
      ctx.stroke();
    }
    if (selected) {
      ctx.beginPath();
      ctx.arc(selected.x, selected.z, 8 / v.s, 0, Math.PI * 2);
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 2 / v.s;
      ctx.stroke();
    }
    ctx.restore();
  }

  function select(point) {
    refresh();
    if (map.viewZoom < minZoom) {
      map.viewCenterX = point.x;
      map.viewCenterZ = point.z;
      map.viewZoom = 2.6;
      return;
    }
    let distance = 10 / map.viewZoom;
    selected = null;
    for (const row of visible) {
      const d = Math.hypot(row.x - point.x, row.z - point.z);
      if (d < distance) {
        selected = row;
        distance = d;
      }
    }
    if (!selected) {
      panel.textContent = 'Klik op een gekleurde stip voor de soort en score.';
      return;
    }
    const { model, confidence, registered, height, width, source } = selected;
    const key = `${selected.x}/${selected.z}`;
    const geo = source === 'inventory' && registry?.geoVisiaAt?.(key);
    const name = id => names[id] ?? id;
    const title = document.createElement('strong');
    title.textContent = geo ? (geo.dutch || geo.latin) :
      registered ? name(registered) : name(model) + (confidence < inventory.threshold ? ' · onzeker' : ' · AI');
    const score = document.createElement('div');
    score.textContent = geo && !registered ? 'Geen eigen 3D-profiel voor deze soort.' :
      `AI-voorstel · ${name(model)} · score ${confidence}/100`;
    const detail = document.createElement('div');
    detail.textContent = geo ? [geo.dutch && geo.latin, geo.year && `Aanlegjaar ${geo.year}`,
      geo.diameterClass && `Stamdiameterklasse ${geo.diameterClass}`].filter(Boolean).join(' · ')
      : registered && registry?.isDisputed?.(key) ? 'Afwijkende GeoVisia-registratie. Eerdere soortgroep behouden.'
      : registered ? 'Soortgroep uit bomenregister. De AI-score hoort bij de onafhankelijke voorspelling.'
      : confidence < inventory.threshold ? 'Te weinig zekerheid om de 3D-boom aan te passen.'
      : 'Geschatte soort. Bekende registraties en het bostype hebben voorrang.';
    const origin = document.createElement('small');
    const link = geo && registry.registrationAt?.(key);
    const extra = !link ? '' : link.bgtId ? ` · nieuwe stam · BGT en MOR #${link.id}`
      : ` · via MOR #${link.id} · ${link.distance.toFixed(2).replace('.', ',')} m`;
    origin.textContent = geo ? 'Gemeente Ede · GeoVisia' + extra + (registered ? ` · 3D-groep ${name(registered)}` : '')
      : source === 'AHN6' ? `AHN6 · hoogte ${height} m · kroonbreedte ${width} m`
      : source === 'inventory' ? 'Boominventaris Ede' : 'Aanvullende boomlocatie Noord-Ede';
    panel.replaceChildren(title, score, detail, origin);
  }

  return { draw, select, load, release };
}
