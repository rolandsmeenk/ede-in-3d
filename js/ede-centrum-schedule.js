import { shiftDate } from './ede-transit-time.js';
import { edeEvents } from './ede-event-calendar.js';

// Gemeente Ede WFS, Ede:levendig-centrum. Projected MultiPoints, in the
// Oude Kerk frame. Only the positions and location restrictions are municipal.
// Yaw faces the public, away from walls. See tools/data/ede-centrum.sources.md.
export const CENTRUM_SITES = [
  { id: 'W1', name: 'Markt', x: -105.33, z: -40.22, yaw: -1.87 },
  { id: 'W2', name: 'Kop Grotestraat', x: -23.49, z: -122.23, yaw: -1.25, dz: -1.35 },
  { id: 'W3', name: 'Oude Kerkplein', x: -22.71, z: -16.72, yaw: -2.13 },
  { id: 'W4', name: 'Grotestraat · Oude Kerk', x: -27.55, z: 3.82, yaw: -1.88, dx: -2.2, dz: -0.62 },
  { id: 'W5', name: 'Grotestraat · Sting', x: -70.40, z: 80.24, yaw: -0.39 },
  { id: 'W6', name: 'Achterdoelen', x: -16.79, z: 207.95, yaw: 1.31, dx: -1.94, dz: -0.4 },
  { id: 'W7', name: 'Bevrijdingsplein', x: -111.49, z: 256.09, yaw: -1.92 },
  { id: 'W8', name: 'Maanderplein noord', x: -190.76, z: 447.20, yaw: 0.42 },
  { id: 'W9', name: 'Maanderplein zuid', x: -192.11, z: 456.04, yaw: 2.56 },
  { id: 'F1', name: 'Doelenplein', x: 31.14, z: 112.66, yaw: -1.96 },
];

// Representative islands on the square side of the through paths.
export const TERRACES = [
  { id: '30ml', name: '30ML · Oude Kerkplein', x: -8.1, z: 23.8, yaw: -0.36, color: 0x375955 },
  { id: 'oscar', name: 'Stadscafé Oscar · Oude Kerkplein', x: 28, z: 35, yaw: -0.28, color: 0x983f2e },
  { id: 'museum', name: 'Museumplein · De Pineut', x: -206, z: 323, yaw: -0.05, color: 0x394659 },
];

function terraceOpen(id, day, minute, summer) {
  if (id === '30ml') return minute >= (day === 0 || day === 6 ? 540 : 480) && minute < (day === 0 ? 960 : 1020);
  if (id === 'oscar') {
    if (day === 0) return minute >= 720 && minute < 1020;
    return day !== 1 && minute >= 660 && minute < (day >= 5 ? 1410 : 1350);
  }
  // Museumplein terrace limits apply to the evening on which service started.
  if (minute < 120) {
    const previous = (day + 6) % 7;
    return previous !== 1 && (minute < 60 || (summer && previous >= 5));
  }
  return day !== 1 && minute >= 690;
}

export function centrumSchedule(activity) {
  const { date, minute, weekday, weather, heavyRain, holiday, daylight, events = [],
    windSpeed = 0, temperature = 15, calendar } = activity;
  const month = Number(date.slice(5, 7));
  const shoppingSunday = weekday === 0 && (!calendar || shiftDate(date, 7).slice(5, 7) !== date.slice(5, 7));
  const shopping = !holiday && (weekday !== 0 || shoppingSunday);
  const friday = weekday === 5;
  const busy = friday || weekday === 6 || shoppingSunday;
  const wet = heavyRain || weather === 'rain' || weather === 'snow';
  const gusty = windSpeed >= 35 || activity.windGusts >= 50;
  const severe = windSpeed >= 55 || activity.windGusts >= 75 || activity.storm;
  const warm = temperature >= 16;
  const cold = temperature < 5;
  const peak = minute >= 720 && minute < 900;
  const pastrySeason = month >= 10 || month === 1;
  // W1 and W3 are unavailable for the whole event day, including setup.
  // The city's active events alone cover just the public programme hours.
  const reservations = calendar ? edeEvents(Number(date.slice(0, 4)))
    .filter(e => e.start <= date && date <= e.end) : [];
  const atMarket = e => e.location === 'Marktplein' ||
    (e.zone === 'centrum' && (!e.location || e.location === 'Ede Centrum'));
  const atChurch = e => e.location === 'Oude Kerkplein' || e.id === 'christmas-market';
  const marketReserved = events.some(atMarket) || reservations.some(atMarket);
  const churchEvent = events.some(atChurch);
  const churchReserved = churchEvent || reservations.some(atChurch);
  const sites = {};
  const stall = (id, kind, guests) => { sites[id] = { kind, guests, open: true }; };
  // The pastry trailer stays on site with its shutters down outside trading hours.
  if (pastrySeason) {
    const open = !severe && shopping && minute >= (weekday === 0 ? 720 : 600) &&
      minute < (friday ? 1200 : weekday === 0 ? 1020 : 1080);
    sites.W4 = { kind: 'oliebollen', open, guests: !open ? 0 : heavyRain ? 1 :
      (busy ? 3 : 1) + Number(peak || cold) + Number(month === 12 && !wet) };
  }
  if (shopping && minute >= (weekday === 0 ? 720 : 600) && minute < (friday ? 1200 : 1020) &&
      !heavyRain && !gusty && weather !== 'snow' && !severe) {
    const guests = wet || cold ? 1 : busy || peak ? 3 : 2;
    // W1 is reserved for the whole market day, including setup and clearing.
    if (!marketReserved && weekday !== 1 && weekday !== 6) stall('W1', 'cheese', guests);
    if (!pastrySeason && !churchReserved) stall('W4', 'flowers', guests);
    if (busy || weekday === 3) stall('W2', 'fruit', guests);
    if (weekday !== 1) stall('W6', 'cheese', guests);
    if (busy && !events.some(e => e.location === 'Bevrijdingsplein')) stall('W7', 'flowers', guests);
  }
  if (shopping && minute >= (weekday === 0 ? 780 : 660) && minute < (friday ? 1200 : 960) &&
      !wet && !gusty && !severe && weather !== 'fog' && temperature > -5 && (daylight || friday)) {
    const guests = cold ? 1 : busy && warm ? 4 : 2;
    if (!churchReserved) stall('W3', 'guitar', guests);
    // Alternate around the Maanderplein lamp. Keep the narrow W5 exit free of sales carts.
    if (!cold && (busy || peak)) stall(minute < 840 ? 'W8' : 'W9', 'juggler', guests);
    if (busy && warm && peak) stall('F1', 'juggler', guests);
    if (busy && warm && !peak) stall('W5', 'juggler', 1);
  }
  const serviceMonth = minute < 120 ? Number(shiftDate(date, -1).slice(5, 7)) : month;
  for (const { id } of TERRACES) {
    const museum = id === 'museum';
    const open = terraceOpen(id, weekday, minute, serviceMonth >= 3 && serviceMonth <= 10) &&
      !(museum ? events.some(e => e.location === 'Museumplein') : churchEvent);
    const seated = open && !wet && !cold && !gusty && !severe;
    const rush = peak || (minute >= 1050 && minute < 1260) || (museum && minute >= 1260 && busy);
    const guests = seated ? (warm ? 3 : 1) + Number(busy) + Number(rush) * 2 : 0;
    sites[id] = { kind: 'terrace', open, guests, parasols: seated && warm && daylight &&
      weather === 'dry' && (activity.cloudCover ?? 0) < 75 };
  }
  return sites;
}
