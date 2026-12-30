import { readMapAsset } from './ede-geodata.js';

const types = {
  stal: ['Stal', '#ffb24c'], woning: ['Woonhuis', '#63caff'], hoeve: ['Boerderij', '#ff8b89'],
  loods: ['Loods', '#c4a4ff'], kas: ['Kas', '#86ec94'], klein: ['Bijgebouw', '#e4d59e'],
  gemengd: ['Gemengd', '#fc9fe8'], overig: ['Overig', '#abbccc'], onbekend: ['Onbekend', '#8795a1'],
};

function pathFor(rings) {
  const path = new Path2D();
  for (const ring of rings) {
    path.moveTo(ring[0], ring[1]);
    for (let i = 2; i < ring.length; i += 2) path.lineTo(ring[i], ring[i + 1]);
    path.closePath();
  }
  return path;
}

export function inspectIndex(data, roles) {
  if (data.version !== 1) throw new Error('Onbekende versie van de erfgegevens');
  const yards = new Map(data.yards.map(([id, ring, support, against, objects]) =>
    [id, { ring, path: pathFor([ring]), support, against, objects, active: false }]));
  const rows = data.rows.map(([key, osm, yardId, label, score, status, support, against, note, kind, area,
    length, width, top, eave, pitch, model, tile, lidar, photo, field, sheet, outlines, use, match, rule, material]) => {
    const yard = yards.get(yardId);
    if (yard && roles?.byBag.has(key)) yard.active = true;
    return { key, osm, yardId, yard, label, score, status, support, against, note, kind, area,
      length, width, top, eave, pitch, model, tile, lidar, photo, field, sheet, use, match, rule, material,
      path: pathFor(outlines.flat()), start: outlines[0][0] };
  });
  return { yards, rows, sources: data.sources };
}

function add(parent, tag, message) {
  const node = document.createElement(tag);
  node.textContent = message;
  parent.append(node);
  return node;
}

const measure = (v, unit = ' m') => v == null ? '—' : v + unit;
const title = k => types[k]?.[0] ?? '—';
const context = {
  BRP: 'landbouwperceel binnen 48 m', erfvlak: 'gedeeld terrein', inrit: 'gedeelde inrit',
  parallel: 'evenwijdige kappen', lang: 'lang gebouw', voedersilo: 'voedersilo', bronlabel: 'agrarisch bronlabel',
};
const yardEvidence = y => y.support.map(key => context[key] ?? key).join(' · ');

export function describe(r, sources, roles) {
  const active = roles?.byBag.get(r.key) === r.label;
  const against = [...new Set([...(r.yard?.against ?? []), ...r.against])];
  function displayReason() {
    if (active) return 'Automatische woonramen en nachtverlichting uit. Gemeten details blijven.';
    if (r.status === 'handwerk') return 'Handgemaakt model heeft voorrang.';
    if (r.status.endsWith('actief')) return 'Bestaand model behouden. Kaartlaag uit of beschermde registratie.';
    if (r.note) return 'Handmatige correctie. Weergave ongewijzigd.';
    if (r.label !== 'stal') return 'Weergave ongewijzigd. Deze klasse dient alleen voor inspectie.';
    if (against.length) return 'Weergave ongewijzigd vanwege tegenbewijs.';
    if (!r.support.includes('voedersilo naast pand')) return 'Weergave ongewijzigd. Geen voedersilo binnen 15 m.';
    return 'Weergave ongewijzigd. Score of brongegevens onvoldoende.';
  }
  const lines = [
    [title(r.label), (active ? 'Actief' : r.status === 'handwerk' ? 'Handgemaakt model' : r.note ? 'Handmatig' : 'Inspectie') + ' · regelscore ' + r.score + '/100'],
    ['Pandkenmerken', r.support.join(' · ')],
    ['Erfkenmerken', r.yard ? yardEvidence(r.yard) : 'Geen erf gevonden'],
    ['Tegenbewijs', against.join(' · ') || 'Geen geregistreerd'],
    ['Weergave', displayReason()],
    ['Contour', r.area + ' m² · ' + measure(r.length) + ' × ' + measure(r.width)],
    ['Dak', 'Nok ' + measure(r.top) + ' · goot ' + measure(r.eave) + ' · ' + measure(r.pitch, '°') + ' · materiaal ' + (r.material ?? '—')],
    ['Vergelijking', 'OSM ' + (r.kind || '—') + ' · regels ' + title(r.rule) + ' · lokaal model ' + title(r.model)],
    ['Erf', r.yardId ?? 'Geen erf gevonden'],
    ['Pand', [r.key, ...r.osm.filter(o => o !== r.key), r.match].filter(Boolean).join(' · ')],
    ['Bronnen', [r.tile && '3DBAG ' + sources.city + ' / ' + r.tile, r.lidar && 'hoogte ' + r.lidar,
      r.use && 'BAG ' + sources.bag + (r.use === 'home' ? ' / wonen' : ' / gemengd'), r.photo && 'PDOK 2025 / ' + r.photo,
      r.field && 'BRP 2025 / ' + r.field, r.sheet && 'AHN6 / ' + r.sheet].filter(Boolean).join(' · ') || 'OSM'],
  ];
  if (r.note) lines.splice(1, 0, ['Correctie', r.note]);
  if (r.yard?.objects.length) {
    const counts = new Map();
    for (const [, kind] of r.yard.objects) counts.set(kind, 1 + (counts.get(kind) ?? 0));
    lines.push(['Op het erf · BGT', [...counts].map(([k, n]) => n + ' × ' + k).join(', ')]);
  }
  return lines;
}

export async function createYardInspector(roles) {
  const data = inspectIndex(await readMapAsset(new URL('../assets/ede-yards-review-v1.json.gz', import.meta.url)), roles);
  const panel = document.getElementById('yard-detail');
  const legend = document.getElementById('yard-legend');
  legend.replaceChildren();
  for (const [name, colour] of Object.values(types)) {
    const tag = add(legend, 'span', name);
    tag.style.setProperty('--swatch', colour);
  }
  const probe = document.createElement('canvas').getContext('2d');
  let selected;

  function select(point, map) {
    const row = point && data.rows.find(r => probe.isPointInPath(r.path, point.x, point.z, 'evenodd'));
    const yard = point && !row && [...data.yards].find(([, y]) => probe.isPointInPath(y.path, point.x, point.z));
    selected = yard ? { yard: yard[1] } : row;
    panel.replaceChildren();
    panel.parentElement.scrollTop = 0;
    if (row) {
      for (const [name, value] of describe(row, data.sources, roles)) {
        const line = add(panel, 'div', '');
        add(line, 'strong', name);
        add(line, 'span', value);
      }
    } else if (yard) {
      const [id, y] = yard;
      add(panel, 'strong', 'Erf ' + id);
      add(panel, 'p', yardEvidence(y));
      if (y.against.length) add(panel, 'p', 'Tegenbewijs · ' + y.against.join(' · '));
      add(panel, 'p', 'Klik op een gekleurd pand voor de afzonderlijke beoordeling.');
    } else {
      add(panel, 'p', point ? 'Hier is geen erfpand geselecteerd. Klik op een gekleurd gebouw.'
        : 'Klik op een gekleurd pand voor de onderbouwing. Zoom in voor de afzonderlijke gebouwen.');
    }
    if (point && map.viewZoom < 1.2) {
      map.viewZoom = 1.8;
      map.viewCenterX = point.x;
      map.viewCenterZ = point.z;
    }
    map.fullStaticKey = null;
    map.renderFullMap();
  }

  function draw(ctx, v) {
    ctx.save();
    v.world(ctx);
    const near = ring => ring[0] >= v.minX - 320 && ring[0] <= v.maxX + 320 &&
      ring[1] >= v.minZ - 320 && ring[1] <= v.maxZ + 320;
    for (const y of data.yards.values()) {
      if (!near(y.ring)) continue;
      ctx.lineWidth = (selected?.yard === y ? 3 : 1.6) / v.s;
      ctx.strokeStyle = y.active ? '#32e5c4' : '#f5d774';
      ctx.fillStyle = y.active ? '#32e5c422' : '#e5c05218';
      ctx.fill(y.path);
      ctx.stroke(y.path);
      if (v.s > .65) for (const [, , x, z] of y.objects) {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(x, z, 2 / v.s, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    if (v.s >= .23) for (const row of data.rows) {
      if (!near(row.start)) continue;
      ctx.fillStyle = types[row.label][1];
      ctx.fill(row.path, 'evenodd');
      ctx.lineWidth = (selected === row ? 3 : .8) / v.s;
      ctx.strokeStyle = selected === row ? '#ffffff' : '#132630';
      ctx.stroke(row.path);
    }
    ctx.restore();
  }
  return { select, draw };
}
