import * as THREE from 'three/webgpu';
import { WILDLIFE_GUIDE } from './ede-wildlife-activity.js';

const STORAGE_KEY = 'slop-ede-wildlife';
const FOCUS_SECONDS = .35;

// Use the current pose, before the renderer updates the camera's world matrix.
export function createWildlifeFocus(hasLineOfSight) {
  const inverse = new THREE.Quaternion();
  const local = new THREE.Vector3();
  let tracking, held;
  function reset() {
    tracking = null;
    held = 0;
  }
  reset();
  return {
    reset,
    update(dt, camera, targets, preferred) {
      inverse.copy(camera.quaternion).invert();
      // The SVG ring radius is 10% of viewport height, capped at 16% of width.
      const slope = Math.min(.2, .32 * camera.aspect) / camera.projectionMatrix.elements[5];
      let best = -Infinity, candidate = null;
      for (const target of targets) {
        // Keep the guide on the selected animal, even while waiting for it to appear.
        if (preferred && target.species !== preferred) continue;
        local.subVectors(target.position, camera.position).applyQuaternion(inverse);
        const distance = local.length();
        if (distance < camera.near || distance > camera.far) continue;
        const inside = -local.z >= camera.near && Math.hypot(local.x, local.y) <= -local.z * slope;
        const score = -local.z / distance;
        if (score <= best || !hasLineOfSight(camera.position, target.position)) continue;
        best = score;
        const angle = Math.atan2(local.z > 0 ? 0 : -local.y, local.x);
        candidate = { target, distance, inside, angle };
      }
      if (!candidate?.inside || tracking !== candidate.target) reset();
      if (candidate?.inside) {
        tracking = candidate.target;
        held = Math.min(FOCUS_SECONDS, held + dt);
      }
      if (candidate) candidate.progress = held / FOCUS_SECONDS;
      return candidate;
    },
  };
}

export function createWildlifeSpotting({ hasLineOfSight, canVisit, onPreview }) {
  const focus = createWildlifeFocus(hasLineOfSight);
  const guide = document.getElementById('wildlife-popover');
  const list = document.getElementById('wildlife-list');
  const search = document.getElementById('wildlife-search');
  const empty = document.getElementById('wildlife-empty');
  const button = document.getElementById('btn-wildlife');
  const count = document.getElementById('wildlife-count');
  const hud = document.getElementById('wildlife-hud');
  const message = document.getElementById('wildlife-message');
  const arrow = document.getElementById('wildlife-arrow');
  const arc = document.getElementById('wildlife-progress');
  const rows = new Map();
  const seen = new Set();
  let preview, previewTime, confirmation, remaining = 0;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved)) for (const id of saved) {
      if (typeof id === 'string' && Object.hasOwn(WILDLIFE_GUIDE, id)) seen.add(id);
    }
  } catch { /* The checklist also works in memory. */ }

  function refreshChecklist() {
    const total = seen.size + '/' + rows.size;
    count.textContent = total + ' spotted';
    button.textContent = 'Wildlife · ' + total;
    for (const [id, { title }] of rows) {
      title.textContent = (seen.has(id) ? '✓ ' : '') + WILDLIFE_GUIDE[id].name;
      title.classList.toggle('spotted', seen.has(id));
    }
  }
  for (const [id, entry] of Object.entries(WILDLIFE_GUIDE)) {
    const row = document.createElement('li');
    const details = document.createElement('div');
    const title = document.createElement('h3');
    const hint = document.createElement('p');
    rows.set(id, { row, title, keywords: [entry.name, entry.nl, entry.hint].join(' ').toLowerCase().replaceAll('’', "'") });
    hint.textContent = entry.hint;
    details.append(title, hint);
    row.append(details);
    if (canVisit(entry)) {
      const visit = document.createElement('button');
      visit.type = 'button';
      visit.className = 'pop-item';
      visit.textContent = 'Preview';
      visit.setAttribute('aria-label', 'Preview ' + entry.name);
      visit.addEventListener('click', () => {
        onPreview(entry);
        preview = id;
        previewTime = 40;
      });
      row.append(visit);
    } else {
      hint.textContent += ' Requires the full map.';
    }
    list.append(row);
  }
  refreshChecklist();

  function filterGuide() {
    const query = search.value.trim().toLowerCase().replaceAll('’', "'");
    let matches = 0;
    for (const { row, keywords } of rows.values()) {
      row.hidden = !keywords.includes(query);
      if (!row.hidden) matches++;
    }
    empty.hidden = matches > 0;
    list.scrollTop = 0;
  }
  search.addEventListener('input', filterGuide);
  guide.addEventListener('beforetoggle', ({ newState }) => {
    if (newState !== 'open') return;
    search.value = '';
    filterGuide();
  });

  function hide() {
    focus.reset();
    hud.hidden = true;
    remaining = 0;
  }
  return {
    setActive(active) {
      button.hidden = !active;
      preview = null;
      hide();
    },
    update(dt, camera, targets, paused) {
      if (paused || (guide.showPopover && guide.matches(':popover-open'))) return hide();
      if (preview && (previewTime -= dt) <= 0) preview = null;
      const sight = focus.update(dt, camera, targets, preview);
      remaining -= dt;
      hud.hidden = !sight && !preview && remaining <= 0;
      if (hud.hidden) return;
      const found = sight?.progress === 1;
      const id = sight?.target.species;
      if (found) {
        const first = !seen.has(id);
        if (first) {
          seen.add(id);
          refreshChecklist();
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...seen])); } catch { /* Storage is optional. */ }
        }
        if (id === preview) preview = null;
        confirmation = '✓ ' + WILDLIFE_GUIDE[id].name + ' · ' + Math.round(sight.distance) + ' m';
        remaining = 2;
      }
      const text = remaining > 0 ? confirmation : !sight ? 'Watch for movement…'
        : sight.inside ? 'Hold steady…' : 'Drag towards the arrow';
      if (message.textContent !== text) message.textContent = text;
      message.classList.toggle('spotted', remaining > 0);
      arrow.style.display = !sight || sight.inside ? 'none' : '';
      if (sight && !sight.inside) arrow.style.transform = 'rotate(' + sight.angle + 'rad)';
      arc.style.display = sight?.progress ? '' : 'none';
      arc.style.strokeDashoffset = String(1 - (sight?.progress ?? 0));
    },
  };
}
