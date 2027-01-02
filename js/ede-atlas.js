// Optional layers use the same metre coordinates as the atlas, loaded one at a time.
export const atlasLayers = {
  'In de openbare ruimte': {
    kunst: 'Kunst en gedenktekens', acv: 'ACV-containers', fietsparkeren: 'Fietsparkeren centrum',
    terrassen: 'Terrassen', zitbanken: 'Zitbanken en picknicktafels',
    laadpalen: 'Laadpalen · gerealiseerd', laadplannen: 'Laadlocaties · overige statussen',
  },
  'Cultuurhistorie': {
    historie: 'Historische objecten', boerderijen: 'Woningen en boerderijen', erven1832: 'Historische erven',
    rijksmonumenten: 'Rijksmonumenten', wallen: 'Aarden wallen',
  },
  'Recreatieve routes': {
    wandelen: 'Wandelroutes', mtb: 'MTB-routes', ruiter: 'Ruiterpaden', fietsknooppunten: 'Fietsknooppunten',
  },
  'Groen-blauwe dooradering': {
    houtwallen: 'Houtwallen, singels en hagen', water: 'Waterelementen', kronen: 'Bomenrijen en bos',
    solitair: 'Solitaire bomen · kroonpunten', overig: 'Kruiden, bermen en overige elementen',
  },
};
const labels = {
  kunstenaam: 'Kunstenaar', afmeting: 'Afmetingen', straatnaam: 'Straat', onder_bovengronds: 'Uitvoering',
  locatienummer: 'Locatiecode', omschrijvi: 'Omschrijving', capaciteit: 'Fietsplekken', nr: 'Nummer',
  adres_bedrijf: 'Adres', totopp: 'Totaal (m²)', oppeigen: 'Eigen (m²)', oppergem: 'Gemeente (m²)',
  stat: 'Status', aantal_gereserveerde_plekken: 'Gereserveerde vakken', gein_typer: 'Typering',
  cat_symbool: 'Categorie', bouwjaar_v: 'Bouwjaar vanaf', bouwjaar_t: 'Tot', bestaand_ja_nee: 'Situatie',
  grondgebr: 'Grondgebruik', histned: 'Historische kern', rijksmonument_nummer: 'Monumentnr.',
  aard_monument: 'Aard', kwaliteit_geometrie: 'Ligging', knooppuntnr: 'Knooppunt', soort_knooppunt: 'Soort',
  kroon_opp: 'Kroon (m²)', boomhoogte: 'Hoogte (m)', bron_geom: 'Bron ligging', bron_clas: 'Bron indeling',
};
const count = n => n.toLocaleString('nl-NL');
const normalize = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const field = key => labels[key] ?? key[0].toUpperCase() + key.slice(1).replaceAll('_', ' ');

export function decodeAtlas(data) {
  if (data.version !== 1 || !Array.isArray(data.fields) || !Array.isArray(data.rows)) throw Error('Atlas version');
  return data.rows.map(([id, type, paths, values]) => {
    if (![0, 1, 2].includes(type) || !paths.length || values.length !== data.fields.length) throw Error('Atlas row');
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of paths) {
      if (p.length % 2 || p.length < [2, 4, 8][type] || !p.every(Number.isFinite)) throw Error('Atlas coordinates');
      for (let i = 0; i < p.length; i += 2) {
        x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
        z0 = Math.min(z0, p[i+1]); z1 = Math.max(z1, p[i+1]);
      }
    }
    return { id, type, paths, values, x0, x1, z0, z1 };
  });
}

// Distances in scene metres. Toggle containment for every crossed ring, including holes.
export function atlasDistance({ type, paths }, x, z) {
  let nearest = Infinity, inside = false;
  for (const p of paths) {
    let a = p[0], b = p[1];
    nearest = Math.min(nearest, Math.hypot(x-a, z-b));
    for (let i = 2; i < p.length; i += 2) {
      const c = p[i], d = p[i+1], dx = c-a, dz = d-b;
      const t = Math.min(1, Math.max(0, ((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz || 1)));
      nearest = Math.min(nearest, Math.hypot(x-a-t*dx, z-b-t*dz));
      if (type === 2 && (b > z) !== (d > z) && x < (z-b)*dx/dz+a) inside = !inside;
      a = c; b = d;
    }
  }
  return inside ? 0 : nearest;
}

async function load(layer, signal) {
  const url = new URL(`../assets/ede-atlas/${layer}.json.gz?v=20261230`, import.meta.url);
  const r = await fetch(url, { signal });
  if (!r.ok) throw Error('Atlas request');
  const bytes = new Uint8Array(await r.arrayBuffer());
  const body = new Response(bytes);
  const decoded = bytes[0] === 31 && bytes[1] === 139
    ? new Response(body.body.pipeThrough(new DecompressionStream('gzip'))) : body;
  const data = await decoded.json();
  return { rows: decodeAtlas(data), fields: data.fields };
}

export function createAtlasInspector(map) {
  const el = key => document.getElementById('atlas-' + key);
  const picker = el('layer'), search = el('query'), detail = el('detail');
  const add = (parent, tag, text) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    parent.append(node);
    return node;
  };
  for (const [label, entries] of Object.entries(atlasLayers)) {
    const group = add(picker, 'optgroup');
    group.label = label;
    for (const [id, name] of Object.entries(entries)) add(group, 'option', name).value = id;
  }
  let controller, rows = [], matches = [], fields = [], current = -1;
  let colour;
  function refresh() { map.fullStaticKey = ''; }
  function focus(list) {
    if (!list.length) return;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const r of list) {
      left = Math.min(left, r.x0); top = Math.min(top, r.z0);
      right = Math.max(right, r.x1); bottom = Math.max(bottom, r.z1);
    }
    const { w, h } = map.fullSize();
    const shift = w >= 800 ? 175 : 0;
    const s = Math.min(3, (w-2*shift)*.82/(right-left+1), h*.63/(bottom-top+1));
    map.viewZoom = s;
    map.viewCenterX = (left+right)/2-shift/s;
    map.viewCenterZ = (top+bottom)/2 + (w < 800 ? h*.06/s : 0);
  }
  function show(index, move = false) {
    current = index;
    const r = matches[index];
    el('count').textContent = matches.length === 1 ? '1 object' :
      (r ? count(index+1) + ' van ' : '') + count(matches.length) + ' objecten';
    el('prev').disabled = el('next').disabled = !matches.length;
    el('fit').disabled = !matches.length;
    detail.replaceChildren();
    if (r) {
      const entries = fields.map((key, i) => [key, r.values[i]]).filter(([,v]) => v != null);
      const title = entries.shift()?.[1] ?? picker.selectedOptions[0].textContent;
      add(detail, 'strong', picker.value === 'fietsknooppunten' ? 'Knooppunt ' + title : title);
      const dl = add(detail, 'dl');
      for (const [key, value] of entries) {
        add(dl, 'dt', field(key)); add(dl, 'dd', typeof value === 'number' ? String(value).replace('.', ',') : value);
      }
      add(detail, 'small', 'Bron-ID ' + r.id);
      if (move) focus([r]);
    } else {
      detail.textContent = matches.length ? 'Klik op een gekleurd object. Klik nogmaals voor een overlappend object.'
        : 'Geen resultaten. Pas je zoekterm aan.';
      if (move) focus(matches);
    }
    refresh();
  }
  function filter() {
    const words = normalize(search.value).trim().split(/\s+/).filter(Boolean);
    el('fit').textContent = words.length ? 'Toon selectie' : 'Toon alles';
    matches = words.length ? rows.filter(r => {
      const text = normalize(r.id + ' ' + r.values.join(' '));
      return words.every(word => text.includes(word));
    }) : rows;
    show(matches.length === 1 ? 0 : -1, true);
  }
  async function change() {
    controller?.abort();
    const request = controller = new AbortController();
    const key = picker.value;
    rows = matches = [];
    current = -1;
    search.value = '';
    el('fit').textContent = 'Toon alles';
    search.disabled = el('prev').disabled = el('next').disabled = el('fit').disabled = true;
    el('count').textContent = 'Kaartlaag laden…';
    detail.replaceChildren();
    const i = Object.values(atlasLayers).findIndex(group => Object.hasOwn(group, key));
    colour = ['#52eddd', '#ffba63', '#ef87fc', '#9bea75'][i];
    if (key === 'water') colour = '#5dd6ff';
    el('source').href = './docs/bronnen.html#' + (i === 0 ? ({ laadplannen: 'laadpalen', acv: 'acvkaart' }[key] ?? key)
      : ['','cultuurkaart','gemeenteroutes','dooradering'][i]);
    refresh();
    try {
      const data = await load(key, request.signal);
      if (request !== controller) return;
      rows = matches = data.rows;
      fields = data.fields;
      search.disabled = false;
      show(-1, map.inspectAtlas && map.isFullMapOpen);
    } catch {
      if (request !== controller) return;
      el('count').textContent = 'Laden mislukt';
      add(detail, 'button', 'Opnieuw proberen').onclick = change;
    }
  }
  function select({ x, z }) {
    const radius = 9 / map.viewZoom;
    let best = radius, hits = [];
    for (let i = 0; i < matches.length; i++) {
      const r = matches[i];
      if (x < r.x0-best || x > r.x1+best || z < r.z0-best || z > r.z1+best) continue;
      const d = atlasDistance(r, x, z);
      if (d < best) { hits = [i]; best = d; }
      else if (d === best) hits.push(i);
    }
    show(hits.length ? hits[(hits.indexOf(current)+1) % hits.length] : -1);
  }
  function draw(ctx, v) {
    if (!matches.length) return;
    ctx.save();
    v.world(ctx);
    const px = 1/v.s, dense = matches.length > 8000, occupied = new Set();
    function paint(r, highlight) {
      const { x0, z0, x1, z1 } = r;
      if (x1 < v.minX-9*px || x0 > v.maxX+9*px || z1 < v.minZ-9*px || z0 > v.maxZ+9*px) return;
      const dot = !r.type || Math.max(x1-x0,z1-z0) < px*4;
      if (dense && dot && !highlight && v.s < .3) {
        const tile = Math.floor(x0/(4*px))*100000+Math.floor(z0/(4*px));
        if (occupied.has(tile)) return;
        occupied.add(tile);
      }
      ctx.beginPath();
      if (dot) {
        ctx.arc((x0+x1)/2,(z0+z1)/2,px*(highlight ? 8 : dense || v.s < .08 ? 2 : 5),0,2*Math.PI);
      } else {
        for (const p of r.paths) {
          ctx.moveTo(p[0],p[1]);
          for (let j = 2; j < p.length; j += 2) ctx.lineTo(p[j],p[j+1]);
          if (r.type === 2) ctx.closePath();
        }
      }
      const ink = highlight ? '#fff682' : colour;
      if (dot || r.type === 2) {
        ctx.fillStyle = dot ? ink : ink + (highlight ? '77' : '48');
        ctx.fill('evenodd');
      }
      ctx.strokeStyle = dot ? '#082137' : ink;
      ctx.lineWidth = px*(highlight ? 3.5 : dot || dense ? 1 : 2);
      ctx.stroke();
    }
    for (const row of matches) paint(row, false);
    if (matches[current]) paint(matches[current], true);
    ctx.restore();
  }
  picker.onchange = change;
  search.oninput = filter;
  search.onkeydown = e => { if (e.key === 'Enter' && matches.length) show(0, true); };
  el('fit').onclick = () => show(-1, true);
  el('prev').onclick = () => show(current <= 0 ? matches.length-1 : current-1, true);
  el('next').onclick = () => show((current+1) % matches.length, true);
  change();
  return { select, draw };
}
