import { signalPhase, walkSignal } from './city-config.js';
import { terrainHeightAt } from './terrain.js';
import { EDE_WINDMILLS, rotorAudioParams } from './ede-soundscape.js';

const MOTOR_RANGE = 180;
const SIREN_RANGE = 220;
const PEOPLE_RANGE = 45;
const SIGNAL_RANGE = 35;
const TRAIN_RANGE = 340;
const CROSSING_RANGE = 160;
const TURBINE_RANGE = 260;
const unit = (value) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const seedAt = (index) => ((Math.imul(index + 1, 2654435761) >>> 0) / 4294967296);

function driveLoad(keys, speed, cyclist) {
  // Match the controller's forward priority, and distinguish propulsion from braking.
  const throttle = unit(+keys.forward) || -unit(+keys.backward) * (cyclist ? 0.6 : 1);
  if ((cyclist && throttle <= 0) || speed * throttle < 0) return 0;
  return Math.abs(throttle);
}

function helicopterVerticalSpeed(entity, height) {
  const speed = Number.isFinite(entity.verticalSpeed) ? entity.verticalSpeed : 0;
  // The controller clamps altitude without clearing its stored vertical velocity.
  return (height <= 0.25 && speed < 0) || (entity.position.y >= 380 && speed > 0) ? 0 : speed;
}

function helicopterLoad(entity, keys, height, verticalSpeed) {
  const forward = unit(+keys.forward) || -unit(+keys.backward);
  const collective = unit(+keys.up) || -unit(+keys.down);
  const grounded = height <= 0.35 && verticalSpeed <= 0.03;
  return unit((grounded ? 0.12 : 0.45)
    + 0.28 * Math.max(collective, 0) - 0.16 * Math.max(-collective, 0)
    + 0.15 * unit(verticalSpeed / 16) - 0.08 * unit(-verticalSpeed / 16)
    + 0.1 * Math.abs(forward) + 0.12 * unit(Math.abs(entity.speed) / 52));
}

function roadLoad(speed, acceleration, maxAcceleration) {
  // Constant speed still needs power against rolling resistance and air drag.
  return unit(acceleration / maxAcceleration + unit(speed / 2) * (0.12 + 0.28 * unit(speed / 30) ** 2));
}

function writeMotor(item, id, kind, x, y, z, speed, load, heading, player, seed, blocked, gain, range, verticalSpeed = 0) {
  item.id = id;
  item.kind = kind;
  item.x = x;
  item.y = y;
  item.z = z;
  item.speed = Number.isFinite(speed) ? Math.abs(speed) : 0;
  item.load = unit(load);
  item.verticalSpeed = Number.isFinite(verticalSpeed) ? verticalSpeed : 0;
  item.heading = heading;
  item.player = player;
  item.seed = seed;
  item.blocked = blocked;
  item.gain = gain;
  item.range = range;
}

// Bounded insertion keeps only nearby candidates. Records and the public array are reused across collections.
class NearestSources {
  constructor(limit) {
    this.pool = Array.from({ length: limit }, () => ({}));
    this.items = [];
    this.scores = new Float64Array(limit);
  }

  take(score) {
    let i = this.items.length;
    let item;
    if (i < this.pool.length) item = this.pool[i];
    else {
      if (score >= this.scores[i - 1]) return null;
      item = this.items[--i];
    }
    while (i > 0 && score < this.scores[i - 1]) {
      this.items[i] = this.items[i - 1];
      this.scores[i] = this.scores[i - 1];
      i--;
    }
    this.items[i] = item;
    this.scores[i] = score;
    return item;
  }
}

// Read at audio's control rate (10 Hz), after simulation updates. Snapshots remain valid until the next collect().
// IDs are the simulation objects, independent of pooled record order, so voices survive ranking changes/recycling.
class CityAudioSources {
  constructor({ controllerManager, trafficSystem, highwayTraffic, streetDetails, trainSystem = null, levelCrossings = null, turbines = null, windmills = EDE_WINDMILLS }) {
    this.controllers = controllerManager;
    this.players = Object.values(controllerManager.entities);
    this.cars = trafficSystem.cars;
    this.buses = trafficSystem.buses;
    this.refuseTrucks = trafficSystem.refuseTrucks;
    this.saltSpreaders = trafficSystem.saltSpreaders;
    this.cargoTrucks = trafficSystem.cargoTrucks;
    this.tractors = trafficSystem.tractors;
    this.ambulances = trafficSystem.ambulances;
    this.fireEngines = trafficSystem.fireEngines;
    this.peds = trafficSystem.peds;
    this.highwayCars = highwayTraffic.cars;
    this.signalSites = streetDetails.audioSignals;
    this.signalsForTraffic = trafficSystem.signals;
    this.trainSystem = trainSystem;
    this.levelCrossings = levelCrossings;
    this.turbines = Array.isArray(turbines) ? turbines : [];
    this.windmills = Array.isArray(windmills) ? windmills : [];
    this.motors = new NearestSources(10);
    this.sirens = new NearestSources(2);
    this.people = new NearestSources(6);
    this.signals = new NearestSources(2);
    this.crossings = new NearestSources(2);
    this.snapshot = {
      motors: this.motors.items, sirens: this.sirens.items,
      people: this.people.items, signals: this.signals.items,
      crossings: this.crossings.items, traffic: 0, motion: 0
    };
  }

  distanceSq(x, y, z) {
    const dx = x - this.listener.x;
    const dy = y - this.listener.y;
    const dz = z - this.listener.z;
    return dx * dx + dy * dy + dz * dz;
  }

  motor(id, kind, x, y, z, speed, load, heading, police, player, seed, blocked, gain = 1, range = kind === 'helicopter' ? 500 : 160, verticalSpeed = 0) {
    const d2 = this.distanceSq(x, y, z);
    if (!Number.isFinite(d2)) return;
    if (police && d2 <= SIREN_RANGE * SIREN_RANGE) {
      const siren = this.sirens.take(d2);
      if (siren) writeMotor(siren, id, 'siren', x, y, z, speed, load, heading, player, seed, blocked, 1, 200);
    }
    const reach = (kind === 'helicopter' || kind === 'train' || kind === 'turbine') ? range : MOTOR_RANGE;
    if (d2 > reach * reach) return;
    const item = this.motors.take(player ? -1 : d2);
    if (!item) return;
    writeMotor(item, id, kind, x, y, z, speed, load, heading, player, seed, blocked, gain, range, verticalSpeed);
  }

  person(id, x, y, z, speed, grounded, rig, player = false, priority = player) {
    const d2 = this.distanceSq(x, y, z);
    if (!Number.isFinite(d2) || d2 > PEOPLE_RANGE * PEOPLE_RANGE) return;
    const item = this.people.take(priority ? -1 : d2);
    if (!item) return;
    item.id = id;
    item.x = x;
    item.y = y;
    item.z = z;
    item.speed = Number.isFinite(speed) ? Math.abs(speed) : 0;
    item.grounded = grounded;
    item.seed = rig.seed;
    item.phase = rig.phase;
    item.player = player;
    item.conversation = player ? null : id.conversation || null;
    const left = rig.feet[0], right = rig.feet[1];
    item.leftX = left.px; item.leftY = left.py; item.leftZ = left.pz;
    item.rightX = right.px; item.rightY = right.py; item.rightZ = right.pz;
  }

  streetVehicles(vehicles, elapsed, seedOffset) {
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (!v.edge) continue;
      const y = v.y + 0.7;
      const d2 = this.distanceSq(v.x, y, v.z);
      const siren = Boolean(v.liveResponse);
      const range = siren ? SIREN_RANGE : MOTOR_RANGE;
      if (!Number.isFinite(d2) || d2 > range * range) continue;
      if (d2 <= MOTOR_RANGE * MOTOR_RANGE) {
        this.snapshot.traffic += (1 - d2 / (MOTOR_RANGE * MOTOR_RANGE)) * (0.2 + 0.8 * unit(v.speed / 12));
      }
      const green = !v.edge.to.signal || (this.signalsForTraffic?.phaseOf(v.edge, v.move?.turn, v.lane) ??
        signalPhase(elapsed, v.edge.axisIndex === 0)) === 'green';
      const blocked = v.wait > 2 && v.speed < 0.5 && v.gap < 8 && v.leaderSpeed < 0.5 && green && !v.conn && !v.yielding;
      this.motor(v, v.bus ? 'bus' : v.engine, v.x, y, v.z,
        v.speed, roadLoad(v.speed, v.acc, v.driver.a), v.yaw + v.yawOffset, siren, false, seedAt(seedOffset + i), blocked);
    }
  }

  collect(listenerPosition, elapsed, environment = null) {
    this.listener = listenerPosition;
    this.motors.items.length = this.sirens.items.length = this.people.items.length = this.signals.items.length = this.crossings.items.length = 0;
    this.snapshot.traffic = 0;
    const active = this.controllers.getActiveEntity();
    const activeHelicopterHeight = active.type === 'helicopter'
      ? active.position.y - terrainHeightAt(active.position.x, active.position.z) : 0;
    const activeVerticalSpeed = active.type === 'helicopter' ? helicopterVerticalSpeed(active, activeHelicopterHeight) : 0;
    const keys = this.controllers.keys;
    this.snapshot.motion = active.type === 'person' ? active.rig.speed : Math.hypot(active.speed, activeVerticalSpeed);

    for (let i = 0; i < this.players.length; i++) {
      const entity = this.players[i];
      if (entity.mesh.visible === false) continue;
      const { x, y, z } = entity.position;
      const player = entity === active;
      // Covered roads can carry the player below the terrain above the tunnel.
      const height = entity.type === 'helicopter' && player ? activeHelicopterHeight
        : y - (entity.type === 'helicopter' ? terrainHeightAt(x, z) : this.controllers.getGroundHeight(x, z, entity.type, y));
      if (height < -0.05) continue;
      if (entity.type === 'person') {
        const grounded = height <= 0.03 && Math.abs(entity.verticalVel) < 0.1;
        this.person(entity, x, y, z, entity.rig.speed, grounded, entity.rig, true, player);
      } else {
        // Inactive bicycles stop updating and are silent, even if their stored speed is left over from riding.
        if (!player && (entity.type === 'cyclist' || entity.type === 'cargobike')) continue;
        const kind = entity.type === 'car' ? 'sedan' : entity.type === 'cargobike' ? 'cyclist' : entity.type;
        const helicopter = kind === 'helicopter';
        const verticalSpeed = player && helicopter ? activeVerticalSpeed : 0;
        const load = player ? helicopter ? helicopterLoad(entity, keys, height, verticalSpeed) : driveLoad(keys, entity.speed, kind === 'cyclist') : 0;
        const gain = player ? 1 : helicopter ? 0.22 : 0.5;
        const range = helicopter ? (player ? 500 : 200) : 160;
        this.motor(entity, kind, x, y + (helicopter ? 2.66 : 0.7), z, player ? entity.speed : 0, load, entity.heading,
          false, player, seedAt(i), false, gain, range, verticalSpeed);
      }
    }

    this.streetVehicles(this.cars, elapsed, 100);
    this.streetVehicles(this.buses, elapsed, 1000);
    if (this.refuseTrucks) this.streetVehicles(this.refuseTrucks, elapsed, 1100);
    if (this.cargoTrucks) this.streetVehicles(this.cargoTrucks, elapsed, 1500);
    if (this.saltSpreaders) this.streetVehicles(this.saltSpreaders, elapsed, 1600);
    if (this.tractors) this.streetVehicles(this.tractors, elapsed, 1200);
    if (this.ambulances) this.streetVehicles(this.ambulances, elapsed, 1300);
    if (this.fireEngines) this.streetVehicles(this.fireEngines, elapsed, 1400);
    for (let i = 0; i < this.highwayCars.length; i++) {
      const car = this.highwayCars[i];
      // Lane ends sink into the road and the Battery tunnel is underground; neither should sound above ground.
      if (!car.placed || car.y < -0.05) continue;
      const d2 = this.distanceSq(car.x, car.y + 0.7, car.z);
      if (!Number.isFinite(d2) || d2 > MOTOR_RANGE * MOTOR_RANGE) continue;
      this.snapshot.traffic += (1 - d2 / (MOTOR_RANGE * MOTOR_RANGE)) * (0.2 + 0.8 * unit(car.v / 12));
      this.motor(car, car.engine, car.x, car.y + 0.7, car.z,
        car.v, roadLoad(car.v, car.acc, 1.6), car.yaw, false, false, seedAt(2000 + i), car.v < 0.5);
    }
    this.snapshot.traffic = unit(this.snapshot.traffic / 16);

    for (let i = 0; i < this.peds.length; i++) {
      const ped = this.peds[i];
      if (!ped.placed) continue;
      this.person(ped, ped.x, ped.y, ped.z, ped.v, true, ped.rig);
    }
    for (let i = 0; i < this.signalSites.length; i++) {
      const site = this.signalSites[i];
      const d2 = this.distanceSq(site.x, site.y, site.z);
      if (!Number.isFinite(d2) || d2 > SIGNAL_RANGE * SIGNAL_RANGE) continue;
      const item = this.signals.take(d2);
      if (!item) continue;
      item.id = site;
      item.x = site.x;
      item.y = site.y;
      item.z = site.z;
      item.walk = site.phase ? site.phase === 'green' : walkSignal(elapsed, site.isAvenue);
      item.seed = seedAt(10000 + i);
    }

    if (this.trainSystem?.pool) {
      const pool = this.trainSystem.pool;
      for (let i = 0; i < pool.length; i++) {
        const actor = pool[i];
        if (!actor.train || !actor.root?.visible) continue;
        let bestCar = null, bestD2 = Infinity;
        for (let c = 0; c < actor.cars.length; c++) {
          const car = actor.cars[c];
          if (!car.visible) continue;
          const p = car.position;
          const d2 = this.distanceSq(p.x, p.y + 1.8, p.z);
          if (d2 < bestD2) { bestD2 = d2; bestCar = car; }
        }
        if (!bestCar || bestD2 > TRAIN_RANGE * TRAIN_RANGE) continue;
        const speed = Math.abs(actor.train.speed || 0);
        const load = unit(speed / 35);
        this.motor(actor.train, 'train', bestCar.position.x, bestCar.position.y + 1.8, bestCar.position.z,
          speed, load, bestCar.rotation.y, false, false, seedAt(3000 + i), false, 1, TRAIN_RANGE);
      }
    }

    if (this.levelCrossings?.crossings) {
      const list = this.levelCrossings.crossings;
      for (let i = 0; i < list.length; i++) {
        const crossing = list[i];
        if (crossing.phase !== 'warning' && crossing.phase !== 'closing' && crossing.phase !== 'closed') continue;
        for (const [index, bell] of crossing.bells.entries()) {
          const d2 = this.distanceSq(bell.x, bell.y, bell.z);
          if (!Number.isFinite(d2) || d2 > CROSSING_RANGE * CROSSING_RANGE) continue;
          const item = this.crossings.take(d2);
          if (!item) continue;
          item.id = bell;
          item.x = bell.x;
          item.y = bell.y;
          item.z = bell.z;
          item.seed = seedAt(12000 + i * 8 + index);
        }
      }
    }

    const townWind = environment?.windSpeed ?? 18;
    const hubWind = environment?.turbineWindSpeed ?? townWind;
    if (this.turbines.length) {
      const { bladeHz, load } = rotorAudioParams(hubWind, true);
      if (load > 0) {
        for (let i = 0; i < this.turbines.length; i++) {
          const t = this.turbines[i];
          const d2 = this.distanceSq(t.x, t.y, t.z);
          if (!Number.isFinite(d2) || d2 > TURBINE_RANGE * TURBINE_RANGE) continue;
          this.motor(t, 'turbine', t.x, t.y, t.z, bladeHz, load, 0, false, false, seedAt(14000 + i), false, 0.9, TURBINE_RANGE);
        }
      }
    }
    if (this.windmills.length) {
      const { bladeHz, load } = rotorAudioParams(townWind, false);
      if (load > 0) {
        for (let i = 0; i < this.windmills.length; i++) {
          const m = this.windmills[i];
          const range = m.range ?? 95;
          const dx = m.x - this.listener.x, dz = m.z - this.listener.z;
          if (dx * dx + dz * dz > range * range) continue;
          const y = terrainHeightAt(m.x, m.z) + m.hubHeight;
          this.motor(m, 'turbine', m.x, y, m.z, bladeHz, load, 0, false, false, seedAt(15000 + i), false, 0.72, range);
        }
      }
    }

    return this.snapshot;
  }
}

export { CityAudioSources };
