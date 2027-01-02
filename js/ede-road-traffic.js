const amsterdamClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23'
});
const limitValue = value => Number.isFinite(value) && value > 0 && value <= 150;
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const SPREADER_MAX_AGE = 10 * 60 * 1000;

function cityClock(ms) {
  const [weekday, , hour, , minute] = amsterdamClock.formatToParts(ms).map(part => part.value);
  return { minute: Number(hour) * 60 + Number(minute), weekday };
}

export function scheduledLimit(rule, minute) {
  if (!Array.isArray(rule) || !limitValue(rule[0])) return undefined;
  const [base, alternate, start, end] = rule;
  if (!limitValue(alternate) || !Number.isInteger(start) || !Number.isInteger(end)
      || start < 0 || start >= 1440 || end < 0 || end > 1440 || start === end) return base;
  // WKD MAXSHD applies inside the window and MAXSHD_ALT outside it.
  return (start < end ? minute >= start && minute < end : minute >= start || minute < end) ? base : alternate;
}

function demandProfile({ minute, weekday }) {
  const hour = minute / 60;
  if (hour < 5 || hour >= 23) return 0.21;
  if (hour < 6.5 || hour >= 21) return 0.44;
  if (weekday !== 'Sat' && weekday !== 'Sun' && ((hour >= 7 && hour < 9) || (hour >= 16 && hour < 18.5))) return 1.14;
  return 0.84;
}

export async function loadEdePostedSpeeds() {
  const response = await fetch(new URL('../assets/ede-posted-speeds.json?v=20261123-harderwijkerweg', import.meta.url));
  if (!response.ok) throw new Error(`Posted speed limits: HTTP ${response.status}`);
  const asset = await response.json();
  if (asset.version !== 1 || !asset.edges || typeof asset.edges !== 'object') {
    throw new Error('Invalid posted speed limits');
  }
  return asset.edges;
}

// Each value is attached to one directed edge. All parsing, time-zone work and smoothing run
// on the wall clock outside the animation loop, even when the lighting is set to a manual preset.
export function createEdeRoadTraffic(posted = {}, now = Date.now) {
  const byKey = new Map();
  const sourceRuns = new Map();
  const states = new WeakMap();
  let observations = [], restrictions = [], busFeedHandler, emergencyFeedHandler;
  let spreaders = null;
  let timeOfDay = cityClock(now());
  let profile = demandProfile(timeOfDay);
  let lastRefresh = now();
  let localRules = [];

  function bind(edges, edgeKey) {
    for (const edge of edges) {
      const key = edgeKey(edge);
      const state = {
        fallbackKmh: limitValue(edge.limits?.speed) ? edge.limits.speed : 50,
        lanes: edge.ambientLanes?.length || edge.vanLanes?.length || 1,
        rule: posted[key] ?? posted[edge.sourceRoadKey], limit: 0, temporary: Infinity, closed: false,
        flow: profile, speed: 0, speedWeight: 0
      };
      if (!byKey.has(key)) byKey.set(key, state);
      else {
        const existing = byKey.get(key);
        if (existing) {
          existing.rule = undefined;
          existing.limit = existing.fallbackKmh / 3.6;
        }
        state.rule = undefined;
        byKey.set(key, null); // Ambiguous stacked geometry cannot use a source match.
      }
      if (edge.sourceRoadKey && edge.sourceRoadKey !== key) {
        if (!sourceRuns.has(edge.sourceRoadKey)) sourceRuns.set(edge.sourceRoadKey, []);
        sourceRuns.get(edge.sourceRoadKey).push(state);
      }
      states.set(edge, state);
      state.limit = (scheduledLimit(state.rule, timeOfDay.minute) ?? state.fallbackKmh) / 3.6;
    }
    localRules = edges.map(edge => states.get(edge)).filter(state => state.rule?.length > 1);
  }

  const smoothed = new Set();
  const limited = new Set();
  const accepted = new Map();
  function matchingStates(key) {
    const direct = byKey.get(key);
    if (direct !== undefined) return direct ? [direct] : [];
    return sourceRuns.get(key) ?? [];
  }

  function refresh(at = now()) {
    if (Math.floor(at / 60000) !== Math.floor(lastRefresh / 60000)) {
      timeOfDay = cityClock(at);
      profile = demandProfile(timeOfDay);
      for (const state of localRules) {
        state.limit = (scheduledLimit(state.rule, timeOfDay.minute) ?? state.fallbackKmh) / 3.6;
      }
    }
    const step = 1 - Math.exp(-clamp((at - lastRefresh) / 1000, 0, 30) / 14);
    lastRefresh = at;
    for (const state of limited) {
      state.closed = false;
      state.temporary = Infinity;
    }
    limited.clear();
    for (const r of restrictions) {
      if (!(r.startsAt <= at && r.expiresAt > at)) continue;
      for (const state of matchingStates(r.key)) {
        state.closed ||= r.closed === true;
        if (limitValue(r.limitKmh)) state.temporary = Math.min(state.temporary, r.limitKmh / 3.6);
        limited.add(state);
      }
    }

    accepted.clear();
    for (const observation of observations) {
      if (observation.expiresAt <= at || observation.observedAt > at + 60000) continue;
      for (const state of matchingStates(observation.key)) {
        if ((accepted.get(state)?.observedAt ?? -Infinity) >= observation.observedAt) continue;
        accepted.set(state, observation);
        smoothed.add(state);
      }
    }
    for (const state of smoothed) {
      const row = accepted.get(state);
      const flow = row?.flowPerHour;
      const speed = row?.speedKmh;
      const reference = state.lanes * (state.limit >= 18 ? 560 : state.limit >= 11 ? 340 : 200);
      const targetFlow = Number.isFinite(flow) && flow >= 0 ? clamp(flow / reference, 0, 2.2) : profile;
      const hasSpeed = Number.isFinite(speed) && speed >= 0 && speed <= 180;
      state.flow += (targetFlow - state.flow) * step;
      const weight = hasSpeed ? 0.8 : 0;
      if (hasSpeed) {
        const observed = Math.max(1.2, speed / 3.6);
        state.speed = state.speedWeight < 0.001 ? observed : state.speed + (observed - state.speed) * step;
      }
      state.speedWeight += (weight - state.speedWeight) * step;
      if (!row && Math.abs(state.flow - profile) < 0.01 && state.speedWeight < 0.01) {
        state.speedWeight = 0;
        smoothed.delete(state);
      }
    }
  }

  function setSnapshot(snapshot) {
    if (snapshot?.version !== 1) return false;
    if (Array.isArray(snapshot.observations)) {
      observations = snapshot.observations.filter(o => typeof o?.key === 'string' &&
        Number.isFinite(o.observedAt) && Number.isFinite(o.expiresAt));
    }
    if (Array.isArray(snapshot.restrictions)) {
      restrictions = snapshot.restrictions.filter(r => typeof r?.key === 'string' &&
        Number.isFinite(r.startsAt) && Number.isFinite(r.expiresAt));
    }
    if (Array.isArray(snapshot.buses?.vehicles)) busFeedHandler?.(snapshot.buses);
    if (Array.isArray(snapshot.emergency)) emergencyFeedHandler?.(snapshot.emergency);
    const report = snapshot.spreaders;
    if (!Number.isFinite(report?.observedAt) || !Array.isArray(report.vehicles) || report.observedAt > now()) {
      spreaders = null;
    } else if (!spreaders || report.observedAt >= spreaders.observedAt) {
      spreaders = {
        observedAt: report.observedAt,
        vehicles: report.vehicles.filter(v => typeof v?.id === 'string' && v.id &&
          Number.isFinite(v.x) && Number.isFinite(v.z) && Number.isFinite(v.heading) && v.heading >= 0 && v.heading <= 360)
      };
    }
    refresh();
    return true;
  }

  return {
    bind, refresh, setSnapshot,
    onBusFeed(handler) { busFeedHandler = handler; },
    onEmergencyFeed(handler) { emergencyFeedHandler = handler; },
    get profile() { return profile; },
    get spreaders() {
      return spreaders && now() - spreaders.observedAt < SPREADER_MAX_AGE ? spreaders : null;
    },
    isClosed: edge => states.get(edge)?.closed === true,
    hasObservedFlow: edge => {
      const flow = accepted.get(states.get(edge))?.flowPerHour;
      return Number.isFinite(flow) && flow >= 0;
    },
    limit: edge => {
      const state = states.get(edge);
      return state ? Math.min(state.limit, state.temporary) : Infinity;
    },
    demand: (edge, fallback = profile) => {
      const state = states.get(edge);
      if (!state || !smoothed.has(state)) return fallback;
      const flow = accepted.get(state)?.flowPerHour;
      if (Number.isFinite(flow) && flow >= 0) return state.flow;
      return Math.max(0, fallback + state.flow - profile);
    },
    cruise: (edge, fallback) => {
      const state = states.get(edge);
      return state?.speedWeight ? fallback + (state.speed - fallback) * state.speedWeight : fallback;
    }
  };
}

export function watchEdeTraffic(traffic, endpoint) {
  let url = new URL('../api/ede-traffic', import.meta.url);
  if (endpoint) {
    try {
      const remote = new URL(endpoint);
      if (remote.protocol === 'https:' && !remote.username && !remote.password) url = remote;
    } catch { /* Use the same-origin endpoint. */ }
  }
  let next = 0, pending = false, unavailable = false;
  async function poll() {
    const now = Date.now();
    traffic.refresh(now);
    if (document.hidden || unavailable || pending || now < next) return;
    next = now + 12000;
    pending = true;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000), cache: 'no-store' });
      if (response.status === 404) unavailable = true; // Static hosting supports the local simulation.
      else if (response.ok) traffic.setSnapshot(await response.json());
    } catch { /* The last successful readings expire independently. */ }
    finally { pending = false; }
  }
  setInterval(poll, 1000);
  document.addEventListener('visibilitychange', poll);
  poll();
}
