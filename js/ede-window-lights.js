import { HOUR, localClock, shiftDate, weekday } from './ede-transit-time.js';
import { edeDayType } from './ede-city-clock.js';
import { residentialPresence } from './ede-parking-demand.js';

// Estimated fractions. People can be home and asleep, or away without being
// at the office. Arrivals at work lag morning departures from home.
const awake = [[0,.20],[1,.065],[3,.025],[5,.045],[6,.16],[7,.61],[8.5,.95],[10,.99],[20,.98],[21,.94],[22,.81],[23,.49],[24,.20]];
const weekendAwake = [[0,.39],[1,.18],[3,.045],[5,.03],[7,.20],[9,.77],[11,.99],[20,.98],[21,.96],[22,.90],[23,.70],[24,.39]];
const office = [[0,0],[6,0],[7,.07],[8,.43],[9,.83],[11,.89],[12.5,.68],[14,.86],[16,.73],[17,.43],[18,.16],[19,.055],[21,.016],[23,0],[24,0]];
const living = [[0,.45],[2,.26],[5,.35],[7,.56],[9,.45],[15,.47],[17,.63],[19,.82],[21,.86],[22,.76],[23,.58],[24,.45]];
const bedroom = [[0,.34],[2,.14],[5,.38],[7,.48],[9,.14],[16,.10],[19,.16],[21,.21],[22.5,.42],[23,.55],[24,.34]];
const shop = [[0, .06], [7, .06], [9, .59], [17, .57], [19, .31], [21, .14], [23, .06], [24, .06]];
// Display lights stay on after the staff leave. These are estimated fractions
// of illuminated fronts, with a later run-down on Friday shopping evenings.
const displays = [[0, .27], [1, .14], [4, .10], [7, .26], [9, .94], [18, .98], [20, .89], [21, .80], [22, .62], [23, .42], [24, .27]];
const fridayDisplays = [[18, .98], [20, .98], [21, .94], [22, .79], [23, .51], [24, .27]];

export const PRESET_WINDOW_LIGHTS = {
  golden: [0, 0, 0], midday: [0, 0, 0], twilight: [.56, .12, .31], midnight: [.76, .025, .14],
};

// Secondary rooms and bedrooms have a separate evening and morning peak.
export const PRESET_ROOM_LIGHTS = {
  golden: [0, 0], midday: [0, 0], twilight: [.19, .11], midnight: [.22, .18],
};

// Display switch-off threshold and dusk factor for both displays and galleries.
export const PRESET_FACADE_LIGHTS = {
  golden: [0, 0], midday: [0, 0], twilight: [.96, .78], midnight: [.80, 1],
};

function interpolate(profile, hour) {
  for (let i = 1; i < profile.length; i++) {
    const [end, b] = profile[i];
    if (hour <= end) {
      const [start, a] = profile[i - 1];
      return a + (b - a) * (hour - start) / (end - start);
    }
  }
  return profile[0][1];
}

export function householdActivity(local) {
  const { holiday, schoolHoliday, schoolBreak, afterAscension } = edeDayType(local.date);
  const day = weekday(local.date);
  const hour = local.seconds / HOUR;
  const restDay = holiday || day === 0 || day === 6;
  // Keep the same sleep curve either side of midnight, including holiday eves.
  const sleepIn = hour < 12 ? restDay : day === 5 || day === 6 || edeDayType(shiftDate(local.date, 1)).holiday;
  const home = residentialPresence(holiday ? 0 : day, hour);
  const active = home * interpolate(sleepIn ? weekendAwake : awake, hour);
  // Office attendance is independent of school openings. Most businesses
  // still operate through the breaks, with fewer staff especially at Christmas.
  const leave = schoolBreak === 'christmas' ? .35 : schoolBreak === 'summer' ? .60 :
    schoolBreak === 'may' ? .68 : schoolHoliday ? .78 : 1;
  const shortDay = afterAscension || ['12-24', '12-31'].includes(local.date.slice(5));
  const workday = restDay ? .045 : leave * (day === 5 ? .80 : 1) * (shortDay ? .5 : 1);
  const atOffice = interpolate(office, hour) * workday;
  return { hour, day, holiday, home, active, asleep: home - active, atOffice };
}

export function liveBuildingLights(date, elevation) {
  // Solar elevation is geometric. The visible sun sets at roughly −0.83°.
  const shade = Math.min(1, (-0.83 - elevation) / 3.17);
  if (shade <= 0) return { windows: PRESET_WINDOW_LIGHTS.midday, rooms: PRESET_ROOM_LIGHTS.midday, facade: PRESET_FACADE_LIGHTS.midday };
  const local = localClock(date.getTime() / 1000);
  const { hour, day, holiday, active, atOffice } = householdActivity(local);
  const darkness = shade * shade * (3 - 2 * shade);
  const windows = [active * interpolate(living, hour), .012 + atOffice * .56, interpolate(shop, hour) * (holiday || day === 0 ? .65 : 1)]
    .map(level => level * darkness);
  const rooms = [active * .25 * darkness, active * interpolate(bedroom, hour) * darkness];
  const profile = day === 5 && !holiday && hour >= 18 ? fridayDisplays : displays;
  return { windows, rooms, facade: [interpolate(profile, hour), darkness] };
}

export function liveWindowLights(date, elevation) {
  return liveBuildingLights(date, elevation).windows;
}

const usageCodes = { unlit: 0, home: 1, office: 2, shop: 3, mixed: 4, unknown: 5, shopBelowHome: 6, shopBelowUnknown: 7 };
const osmUses = {
  house: 'home', apartments: 'home', detached: 'home', semidetached_house: 'home', terrace: 'home',
  residential: 'home', dormitory: 'home', office: 'office', commercial: 'office', school: 'office',
  college: 'office', university: 'office', retail: 'shop', supermarket: 'shop',
  garage: 'unlit', garages: 'unlit', shed: 'unlit', barn: 'unlit', industrial: 'unlit', warehouse: 'unlit',
  carport: 'unlit', farm_auxiliary: 'unlit', greenhouse: 'unlit', construction: 'unlit', parking: 'unlit',
};

// Low three bits select the schedule, bit 3 separates households in a flat.
// The fraction keeps the same building pattern across views.
export function windowLightKey(building, x, z, yardRole, housing = building?.housingFacade) {
  if (yardRole === 'stal') return 0;
  const apartment = building?.kind === 'apartments' || /\/(apartment|flat)\//.test(housing?.style);
  const mappedUse = apartment && building?.kind === 'commercial' ? 'mixed' : osmUses[building?.kind];
  const use = building?.bagUse ?? mappedUse ?? (apartment ? 'home' : 'unknown');
  if (use === 'unlit') return 0;
  const id = building?.id ?? `${Math.round(x)}/${Math.round(z)}`;
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  const display = building?.hasShop || osmUses[building?.kind] === 'shop';
  const shopBelow = (apartment && use === 'shop') || (display && (use === 'mixed' || use === 'home'));
  const code = shopBelow ? usageCodes.shopBelowHome
    : display && use === 'unknown' ? usageCodes.shopBelowUnknown : usageCodes[use];
  return code + (apartment && use !== 'office' ? 8 : 0) + ((hash >>> 0) % 8192) / 8192;
}
