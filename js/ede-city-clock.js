import { DAY, dateEpoch, localClock, localMidnight, shiftDate, weekday } from './ede-transit-time.js';
import { activeEdeEvents, kingsDayDate } from './ede-event-calendar.js';

export function parseAmsterdamPreview(value) {
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  const [, date, hour, minute] = match;
  const utc = dateEpoch(date);
  if (date < '1970-01-01' || date > '2099-12-31' || !Number.isFinite(utc) || shiftDate(date, 0) !== date) return null;
  const seconds = Number(hour) * 3600 + Number(minute) * 60;
  const next = localMidnight(shiftDate(date, 1)) - DAY;
  const today = localMidnight(date);
  // Both offsets are possible on the autumn clock-change day. Prefer the earlier matching instant.
  for (const midnight of [Math.min(today, next), Math.max(today, next)]) {
    const epoch = midnight + seconds;
    const local = localClock(epoch);
    if (local.date === date && local.seconds === seconds) return new Date(epoch * 1000);
  }
  return null;
}

export function clockTime(minute) {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

function easterSunday(year) {
  // Gregorian computus.
  const century = Math.floor(year / 100), golden = year % 19, within = year % 100;
  const leapCenturies = Math.floor(century / 4);
  const correction = Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3);
  const moon = (19 * golden + century - leapCenturies - correction + 15) % 30;
  const sunday = (32 + 2 * (century % 4) + 2 * Math.floor(within / 4) - moon - within % 4) % 7;
  const excess = Math.floor((golden + 11 * moon + 22 * sunday) / 451);
  const encoded = moon + sunday - 7 * excess + 114;
  return `${year}-0${Math.floor(encoded / 31)}-${String(encoded % 31 + 1).padStart(2, '0')}`;
}

// OCW, region Midden. Inclusive dates. Autumn and spring are advisory.
// https://www.rijksoverheid.nl/themas/onderwijs/schoolvakanties/overzicht-schoolvakanties-per-schooljaar
const breaks = [
  ['2025-10-18','2025-10-26','autumn'], ['2025-12-20','2026-01-04','christmas'],
  ['2026-02-14','2026-02-22','spring'], ['2026-04-25','2026-05-03','may'], ['2026-07-18','2026-08-30','summer'],
  ['2026-10-17','2026-10-25','autumn'], ['2026-12-19','2027-01-03','christmas'],
  ['2027-02-20','2027-02-28','spring'], ['2027-04-24','2027-05-02','may'], ['2027-07-17','2027-08-29','summer'],
  ['2027-10-16','2027-10-24','autumn'], ['2027-12-25','2028-01-09','christmas'],
  ['2028-02-26','2028-03-05','spring'], ['2028-04-29','2028-05-07','may'], ['2028-07-08','2028-08-20','summer'],
  ['2028-10-21','2028-10-29','autumn'], ['2028-12-23','2029-01-07','christmas'],
  ['2029-02-17','2029-02-25','spring'], ['2029-04-28','2029-05-06','may'], ['2029-07-07','2029-08-19','summer'],
  ['2029-10-20','2029-10-28','autumn'], ['2029-12-22','2030-01-06','christmas'],
  ['2030-02-23','2030-03-03','spring'], ['2030-04-27','2030-05-05','may'], ['2030-07-13','2030-08-25','summer'],
];

export function edeDayType(date) {
  const year = Number(date.slice(0, 4)), monthDay = date.slice(5);
  const easter = easterSunday(year);
  const holiday = ['01-01', '12-25', '12-26'].includes(monthDay) || date === kingsDayDate(year) ||
    [0, 1, 39, 49, 50].some(offset => date === shiftDate(easter, offset)) ||
    (monthDay === '05-05' && year % 5 === 0);
  let schoolBreak = breaks.find(([start, end]) => date >= start && date <= end)?.[2];
  if (date < '2025-09-01' || date >= '2030-09-01') {
    // Broad estimates for previews outside the published school years.
    if (monthDay >= '12-23' || monthDay <= '01-04') schoolBreak = 'christmas';
    if (monthDay >= '07-15' && monthDay <= '08-20') schoolBreak = 'summer';
  }
  const schoolHoliday = holiday || !!schoolBreak || monthDay === '05-05' || date === shiftDate(easter, -2);
  return { holiday, schoolHoliday, schoolBreak, afterAscension: date === shiftDate(easter, 40) };
}

export function createEdeCityActivity({ date, seconds }, { calendar, season, daylight, weather, heavyRain, weatherAvailable }) {
  const minute = Math.floor(seconds / 60);
  const { holiday, schoolHoliday } = calendar ? edeDayType(date) : { holiday: false, schoolHoliday: false };
  return {
    date, minute, weekday: weekday(date), calendar, season, daylight,
    weather, heavyRain, weatherAvailable, holiday, schoolHoliday,
    events: calendar ? activeEdeEvents(date, minute) : [],
  };
}
