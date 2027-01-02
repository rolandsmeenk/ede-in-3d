import { setControlRate } from './audio-synthesis.js';
import { createValleilijnCueBuffers } from './ede-valleilijn-arrival.js';

const TAU = Math.PI * 2;
const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, finite(value)));
const smoothstep = (value) => { const x = clamp(value); return x * x * (3 - 2 * x); };

function randomSource(seed) {
  let state = (finite(seed, 1) * 2654435761) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x7feb352d);
  state = Math.imul(state ^ (state >>> 15), 0x846ca68b);
  state ^= state >>> 16;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeBuffer(ctx, duration, synthesize, peak = 0.6) {
  const buffer = ctx.createBuffer(1, Math.ceil(duration * ctx.sampleRate), ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  let maximum = 0, mean = 0;
  for (let i = 0; i < samples.length; i++) {
    samples[i] = synthesize(i / ctx.sampleRate, i);
    mean += samples[i];
  }
  mean /= samples.length;
  for (let i = 0; i < samples.length; i++) {
    // A short endpoint fade removes clicks even when a pitched component ends between zero crossings.
    const fade = Math.min(1, i / (ctx.sampleRate * 0.002), (samples.length - 1 - i) / (ctx.sampleRate * 0.012));
    samples[i] = (samples[i] - mean) * fade;
    maximum = Math.max(maximum, Math.abs(samples[i]));
  }
  const scale = maximum > 0 ? peak / maximum : 0;
  for (let i = 0; i < samples.length; i++) samples[i] *= scale;
  return buffer;
}

function footstep(ctx, seed, surface) {
  const random = randomSource(seed);
  const sand = surface === 'sand', timber = surface === 'timber', klinkers = surface === 'klinkers';
  const soleTime = 0.024 + random() * 0.035;
  const scuffTime = soleTime + 0.025 + random() * 0.025;
  const contacts = Array.from({ length: sand ? 11 : 5 }, () => ({
    time: random() * (sand ? 0.15 : 0.1), decay: 170 + random() * 300, level: 0.025 + random() * 0.075
  }));
  const coefficients = [180, timber ? 650 : 1050, klinkers ? 5500 : 4600]
    .map(frequency => 1 - Math.exp(-TAU * frequency / ctx.sampleRate));
  const plank = 133 + 37 * random();
  const bands = [0, 0, 0];
  return makeBuffer(ctx, sand ? 0.27 : 0.23, (t) => {
    const noise = random() * 2 - 1;
    for (let i = 0; i < bands.length; i++) bands[i] += (noise - bands[i]) * coefficients[i];
    const body = bands[1] - bands[0], grit = bands[2] - bands[1];
    const heel = (1 - Math.exp(-t * 1900)) * Math.exp(-t * 105);
    const sole = Math.max(0, t - soleTime);
    const roll = (1 - Math.exp(-sole * 1100)) * Math.exp(-sole * 58);
    const scuff = Math.max(0, t - scuffTime);
    const drag = (1 - Math.exp(-scuff * 130)) * Math.exp(-scuff * (sand ? 23 : 38));
    let fragments = 0;
    for (const contact of contacts) {
      if (t > contact.time) fragments += Math.exp(-(t - contact.time) * contact.decay) * contact.level;
    }
    if (sand) return body * (heel * 0.31 + roll * 0.26) + grit * (heel * 0.44 + drag * 0.64 + fragments * 1.4);
    if (timber) {
      const board = Math.sin(TAU * plank * t) * Math.exp(-t * 42) +
        Math.sin(TAU * plank * 2.34 * t) * Math.exp(-t * 57) * 0.29;
      return body * (heel * 0.77 + roll * 0.47) + grit * heel * 0.23 + board * 0.20;
    }
    // Hard paving is shorter and sharper. Fired bricks add a bright secondary contact.
    return (bands[0] * 0.25 + body * 0.9 + grit * (klinkers ? 0.89 : 0.55)) * heel
      + (bands[0] * 0.3 + body * 0.65 + grit * (klinkers ? 0.37 : 0.15)) * roll
      + (grit * 0.22 + (noise - bands[2]) * 0.035) * drag + grit * fragments;
  }, 0.55);
}

function speechFragment(ctx, speaker, seed) {
  const random = randomSource(seed);
  const vowels = [[600, 1170, 2380], [470, 1740, 2460], [340, 2010, 2650], [470, 890, 2300], [420, 1450, 2350]];
  const duration = 0.57 + random() * 0.28;
  const count = 2 + Math.floor(random() * 3);
  const segments = Array.from({ length: count }, () => ({
    vowel: vowels[Math.floor(random() * vowels.length)], weight: 0.65 + random() * 0.7,
    consonant: Math.floor(random() * 5), transition: 0.028 + random() * 0.038,
    stress: 0.62 + random() * 0.38, pitch: 0.96 + random() * 0.1
  }));
  const weight = segments.reduce((sum, segment) => sum + segment.weight, 0);
  let cursor = 0;
  for (const segment of segments) {
    segment.start = cursor;
    segment.duration = duration * segment.weight / weight;
    cursor += segment.duration;
  }
  const resonators = [95, 135, 190].map((bandwidth, i) => {
    const radius = Math.exp(-Math.PI * bandwidth / ctx.sampleRate);
    return {
      radius, a: 0, b: radius * radius, gain: (1 - radius) * [1, 0.8, 0.36][i],
      frequency: segments[0].vowel[i] * speaker.formants, y1: 0, y2: 0
    };
  });
  const pitchFall = 0.08 + random() * 0.10;
  const open = 0.52 + speaker.breath * 0.5, closing = 0.19;
  const breathCoefficient = 1 - Math.exp(-TAU * 1600 / ctx.sampleRate);
  const outputCoefficient = 1 - Math.exp(-TAU * 2900 / ctx.sampleRate);
  const formantSmoothing = 1 - Math.exp(-32 / (ctx.sampleRate * 0.022));
  const prosodySmoothing = 1 - Math.exp(-1 / (ctx.sampleRate * 0.025));
  const nasal = [250, 1180, 2250];
  let phase = random(), lastFlow = 0, breath = 0, low = 0, output = 0;
  let segmentIndex = 0, jitter = 1, shimmer = 1, pitch = speaker.pitch, stress = segments[0].stress;
  return makeBuffer(ctx, duration, (t, sample) => {
    while (segmentIndex + 1 < count && t >= segments[segmentIndex + 1].start) segmentIndex++;
    const segment = segments[segmentIndex], previous = segments[Math.max(0, segmentIndex - 1)];
    const local = t - segment.start;
    const articulation = smoothstep(local / segment.transition);
    const voiced = segment.consonant === 0 ? 0.35 + articulation * 0.65
      : segment.consonant === 1 ? 0.7 + articulation * 0.3 : articulation;
    if (sample % 32 === 0) {
      for (let i = 0; i < resonators.length; i++) {
        const r = resonators[i];
        const from = segment.consonant === 0 ? nasal[i] : previous.vowel[i];
        const target = (from + (segment.vowel[i] - from) * articulation) * speaker.formants;
        r.frequency += (target - r.frequency) * formantSmoothing;
        r.a = 2 * r.radius * Math.cos(TAU * r.frequency / ctx.sampleRate);
      }
    }
    const noise = random() * 2 - 1;
    breath += (noise - breath) * breathCoefficient;
    low += (noise - low) * 0.025;
    pitch += (speaker.pitch * segment.pitch * (1.06 - pitchFall * t / duration) - pitch) * prosodySmoothing;
    stress += (segment.stress - stress) * prosodySmoothing;
    const fundamental = pitch * jitter * (1 + 0.014 * Math.sin(t * 21) + 0.008 * Math.sin(t * 37));
    phase += fundamental / ctx.sampleRate;
    if (phase >= 1) {
      phase -= 1;
      jitter = 0.991 + random() * 0.018;
      shimmer = 0.94 + random() * 0.12;
    }
    // Asymmetric glottal flow, breath and small cycle variations avoid a steady oscillator-like vowel.
    const flow = phase < open ? 0.5 - 0.5 * Math.cos(Math.PI * phase / open)
      : phase < open + closing ? Math.cos(Math.PI * 0.5 * (phase - open) / closing) : 0;
    const pulse = (flow - lastFlow) * ctx.sampleRate / (speaker.pitch * 8);
    lastFlow = flow;
    const excitation = pulse * shimmer * voiced + breath * speaker.breath * voiced;
    let vowel = 0;
    for (const r of resonators) {
      const y = excitation + r.a * r.y1 - r.b * r.y2;
      r.y2 = r.y1;
      r.y1 = y;
      vowel += y * r.gain;
    }
    const fricative = segment.consonant === 2 ? (breath - low) * 0.10 * (1 - articulation)
      : segment.consonant === 3 ? (noise - breath) * 0.10 * Math.exp(-Math.max(0, local - 0.012) * 180)
      : segment.consonant === 4 ? breath * 0.055 * (1 - articulation) : 0;
    const envelope = smoothstep(t / 0.025) * smoothstep((duration - t) / 0.085);
    output += ((vowel * stress + fricative) * envelope - output) * outputCoefficient;
    return output;
  }, 0.5);
}

function horn(ctx, duration, seed) {
  const random = randomSource(seed);
  const frequencies = [365 + random() * 45, 465 + random() * 55];
  const phases = [random(), random()];
  const delay = 0.006 + random() * 0.009;
  const harmonics = [0.52, 1, 0.65, 0.37, 0.24, 0.14, 0.085];
  let flutter = 0, air = 0;
  return makeBuffer(ctx, duration, (t) => {
    const noise = random() * 2 - 1;
    flutter += (noise - flutter) * 0.008;
    air += (noise - air) * 0.24;
    let tone = 0;
    for (let reed = 0; reed < 2; reed++) {
      const local = Math.max(0, t - reed * delay);
      const attack = 1 - Math.exp(-local * (reed ? 160 : 230));
      const settling = 1 - 0.065 * Math.exp(-local * 65);
      phases[reed] += frequencies[reed] * (settling + flutter * 0.045 + Math.sin(local * 71 + reed) * 0.0025) / ctx.sampleRate;
      let buzz = 0;
      for (let i = 0; i < harmonics.length; i++) buzz += Math.sin(TAU * phases[reed] * (i + 1)) * harmonics[i];
      tone += buzz * attack * (reed ? 0.83 : 1);
    }
    const release = smoothstep((duration - t) / 0.045);
    const chatter = (noise - air) * Math.exp(-t * 55) * 0.6;
    return (tone * (0.95 + flutter * 0.6) + air * 0.17 + chatter) * release;
  }, 0.7);
}

// A bicycle bell: a struck metal dome, bright inharmonic partials ringing out
function bicycleBell(ctx, pitch, seed) {
  const random = randomSource(seed);
  const partials = [[1, 1, 7], [2.76, 0.55, 9], [5.4, 0.3, 14], [8.9, 0.12, 22]];
  return makeBuffer(ctx, 0.32, (t) => {
    const strike = Math.exp(-t * 400) * (random() * 2 - 1) * 0.25;
    let tone = 0;
    for (const [ratio, gain, decay] of partials) tone += Math.sin(TAU * pitch * ratio * t) * gain * Math.exp(-t * decay);
    return (tone * (1 - Math.exp(-t * 3000)) + strike) * 0.6;
  }, 0.7);
}

function crashBody(ctx, seed) {
  const random = randomSource(seed);
  const coefficients = [35, 200 + random() * 60, 800].map((frequency) => 1 - Math.exp(-TAU * frequency / ctx.sampleRate));
  const bands = [0, 0, 0];
  const rebound = 0.022 + random() * 0.028;
  const decay = 0.055 + random() * 0.020;
  return makeBuffer(ctx, 0.42, (t) => {
    const noise = random() * 2 - 1;
    for (let i = 0; i < bands.length; i++) bands[i] += (noise - bands[i]) * coefficients[i];
    const contact = (1 - Math.exp(-t * 1600)) * Math.exp(-t / decay);
    const second = Math.max(0, t - rebound);
    const compression = (1 - Math.exp(-second * 700)) * Math.exp(-second / 0.045);
    // Broad chassis pressure lasts through the initial crunch; the rebound gives the impact weight without a tone.
    return (bands[1] - bands[0]) * (contact * 2.1 + compression * 0.8)
      + (bands[2] - bands[1]) * (contact * 0.75 + compression * 0.28);
  }, 0.7);
}

function crashMetal(ctx, seed) {
  const random = randomSource(seed);
  const creases = Array.from({ length: 10 }, () => ({
    time: 0.008 + random() ** 1.25 * 0.22,
    decay: 0.010 + random() * 0.026,
    level: 0.25 + random() * 0.65
  }));
  const modes = [180, 350, 650, 1050].map((frequency, i) => {
    const radius = Math.exp(-1 / (ctx.sampleRate * (0.004 + random() * 0.005)));
    const angle = TAU * frequency * (0.85 + random() * 0.3) / ctx.sampleRate;
    // Compensate for frequency so the lower, heavily damped modes do not become a hollow ringing note.
    return { a: 2 * radius * Math.cos(angle), b: radius * radius,
      gain: 2 * (1 - radius) * Math.sin(angle) * [1, 0.85, 0.6, 0.3][i], y1: 0, y2: 0 };
  });
  const lowCoefficient = 1 - Math.exp(-TAU * 140 / ctx.sampleRate);
  const highCoefficient = 1 - Math.exp(-TAU * 2400 / ctx.sampleRate);
  let low = 0, high = 0;
  return makeBuffer(ctx, 0.43, (t) => {
    const noise = random() * 2 - 1;
    low += (noise - low) * lowCoefficient;
    high += (noise - high) * highCoefficient;
    let pressure = (1 - Math.exp(-t * 1800)) * Math.exp(-t / 0.025);
    for (const crease of creases) {
      const local = t - crease.time;
      if (local > 0) pressure += (1 - Math.exp(-local * 2200)) * Math.exp(-local / crease.decay) * crease.level;
    }
    const excitation = noise * pressure;
    let panel = 0;
    for (const mode of modes) {
      const y = excitation + mode.a * mode.y1 - mode.b * mode.y2;
      mode.y2 = mode.y1;
      mode.y1 = y;
      panel += y * mode.gain;
    }
    // Uneven folds and short saturated noise bursts dominate; panel vibration is only a quiet undertone.
    return panel * 0.35 + Math.tanh((high - low) * 2.4) * pressure * 0.75;
  }, 0.65);
}

function crashDebris(ctx, seed) {
  const random = randomSource(seed);
  const grains = Array.from({ length: 14 }, () => {
    const time = 0.015 + random() ** 1.7 * 0.51;
    return { time, frequency: 1400 + random() * 4300, decay: 0.003 + random() * 0.010,
      level: (0.25 + random() * 0.75) * (1 - time * 0.9) };
  });
  const coefficient = 1 - Math.exp(-TAU * 1100 / ctx.sampleRate);
  let low = 0;
  return makeBuffer(ctx, 0.67, (t) => {
    const noise = random() * 2 - 1;
    low += (noise - low) * coefficient;
    let fragments = 0;
    for (const grain of grains) {
      const local = t - grain.time;
      if (local <= 0 || local > grain.decay * 7) continue;
      const envelope = (1 - Math.exp(-local * 3500)) * Math.exp(-local / grain.decay) * grain.level;
      const ring = Math.sin(TAU * grain.frequency * local) + Math.sin(TAU * grain.frequency * 1.71 * local) * 0.3;
      fragments += ((noise - low) * 0.7 + ring * 0.16) * envelope;
    }
    return fragments;
  }, 0.55);
}

function gustBuffer(ctx) {
  // Low-rate, looping control signal: uneven overlapping gusts with a smooth seam, rather than a sine LFO.
  const sampleRate = 8000, duration = 24;
  const buffer = ctx.createBuffer(1, sampleRate * duration, sampleRate);
  const data = buffer.getChannelData(0), random = randomSource(349);
  const fast = Array.from({ length: 48 }, () => random()), slow = Array.from({ length: 12 }, () => random());
  const interpolate = (knots, position) => {
    const index = Math.floor(position), t = position - index;
    const a = knots[(index + knots.length - 1) % knots.length], b = knots[index % knots.length];
    const c = knots[(index + 1) % knots.length], d = knots[(index + 2) % knots.length];
    return 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  };
  for (let i = 0; i < data.length; i++) {
    const phase = i / data.length;
    data[i] = 0.38 + 0.54 * clamp(interpolate(fast, phase * fast.length) * 0.36 + interpolate(slow, phase * slow.length) * 0.64);
  }
  return buffer;
}

function signal(ctx, walk) {
  const random = randomSource(84);
  // NYC's newer APS units use rapid percussive ticks for WALK, with a quiet locator pulse between phases.
  return makeBuffer(ctx, walk ? 0.5 : 0.09, (t) => {
    const local = walk ? t % 0.125 : t;
    if (local > 0.055) return 0;
    const attack = 1 - Math.exp(-local * 2500);
    const tone = Math.sin(TAU * 880 * local) + Math.sin(TAU * 1760 * local) * 0.27;
    return (tone * 0.8 + (random() * 2 - 1) * 0.15) * attack * Math.exp(-local * (walk ? 105 : 85));
  }, 0.45);
}

// A short mechanical NS-style strike for the five-strikes-per-second crossing alarm.
function crossingBell(ctx) {
  const random = randomSource(173);
  const base = 1175;
  const partials = [[1, 1.0, 17], [2.71, 0.48, 23], [5.18, 0.22, 32], [7.85, 0.09, 42]];
  return makeBuffer(ctx, 0.18, (t) => {
    const strike = Math.exp(-t * 320) * (random() * 2 - 1) * 0.28;
    let tone = 0;
    for (const [ratio, amp, decay] of partials) {
      tone += Math.sin(TAU * base * ratio * t) * amp * Math.exp(-t * decay);
    }
    return (tone * (1 - Math.exp(-t * 2200)) + strike) * 0.65;
  }, 0.68);
}

// Dutch Hemony-style bronze bell using the classic minor-third partial series (hum, prime, tierce, quint, nominal).
function bronzeBell(ctx, fundamental, duration, seed) {
  const random = randomSource(seed);
  const partials = [
    [0.5, 0.55, 0.55], [1.0, 1.0, 0.95], [1.1892, 0.62, 1.25],
    [1.4983, 0.34, 1.75], [2.0, 0.72, 2.2], [2.5198, 0.24, 3.3], [3.0, 0.15, 4.4]
  ];
  return makeBuffer(ctx, duration, (t) => {
    const clapper = Math.exp(-t * 140) * (random() * 2 - 1) * 0.22;
    const attack = 1 - Math.exp(-t * 900);
    let tone = 0;
    for (const [ratio, amp, decay] of partials) {
      const shimmer = 1 + 0.04 * Math.sin(TAU * (1.8 + ratio * 0.7) * t);
      tone += Math.sin(TAU * fundamental * ratio * t) * amp * shimmer * Math.exp(-t * decay);
    }
    return tone * attack + clapper;
  }, 0.72);
}

// Veluwe daytime bird calls: (0) heathland skylark trill, (1) forest two-tone songbird, (2) distant woodpecker tap.
function birdCall(ctx, variant) {
  const random = randomSource(701 + variant * 37);
  if (variant === 0) {
    return makeBuffer(ctx, 0.72, (t) => {
      const note = Math.floor(t / 0.12);
      const local = t - note * 0.12;
      if (local > 0.095) return 0;
      const freqs = [3300, 3950, 3550, 4200, 3700, 3400];
      const base = freqs[note % freqs.length];
      const sweep = base + 420 * Math.sin(TAU * 22 * local) - 180 * (local / 0.095);
      const env = Math.sin(Math.PI * local / 0.095);
      return (Math.sin(TAU * sweep * local) + 0.18 * Math.sin(TAU * sweep * 2 * local)) * env;
    }, 0.42);
  }
  if (variant === 1) {
    return makeBuffer(ctx, 0.64, (t) => {
      const pair = t % 0.32;
      const freq = pair < 0.13 ? 4100 - pair * 2800 : pair < 0.26 ? 3050 + (pair - 0.13) * 1400 : 0;
      if (!freq) return 0;
      const local = pair < 0.13 ? pair : pair - 0.13;
      const env = Math.sin(Math.PI * local / 0.13);
      return Math.sin(TAU * freq * local) * env;
    }, 0.42);
  }
  return makeBuffer(ctx, 0.48, (t) => {
    const spacing = 0.055;
    const hit = Math.floor(t / spacing);
    if (hit >= 7) return 0;
    const local = t - hit * spacing;
    const env = (1 - Math.exp(-local * 2600)) * Math.exp(-local * 140);
    const wood = Math.sin(TAU * 920 * local) * 0.7 + Math.sin(TAU * 1580 * local) * 0.35 + (random() * 2 - 1) * 0.25;
    return wood * env * (1 - hit * 0.07);
  }, 0.48);
}

function nightjarChurr(ctx) {
  const duration = 3.6;
  return makeBuffer(ctx, duration, t => {
    const pulse = Math.sin(TAU * (26 * t + 0.28 * Math.sin(TAU * 0.33 * t)));
    const register = smoothstep((t - 1.45) / 0.08) - smoothstep((t - 2.65) / 0.08);
    const phase = TAU * (1190 * t + 24 * (Math.max(0, t - 1.45) - Math.max(0, t - 2.65)));
    const tone = Math.sin(phase) + (0.34 + 0.15 * register) * Math.sin(2 * phase);
    return tone * (0.22 + 0.78 * Math.max(0, pulse)) * smoothstep(t / 0.18) * smoothstep((duration - t) / 0.23);
  }, 0.42);
}

// Gentle nasal sheep bleat for the Edese Schaapskudden at Ginkelse Heide and De Kreel.
function sheepBleat(ctx, pitch, seed) {
  const random = randomSource(seed);
  const duration = 0.78 + random() * 0.28;
  const f1 = 680, f2 = 1650;
  const r1 = Math.exp(-Math.PI * 110 / ctx.sampleRate);
  const r2 = Math.exp(-Math.PI * 180 / ctx.sampleRate);
  const a1 = 2 * r1 * Math.cos(TAU * f1 / ctx.sampleRate), b1 = r1 * r1;
  const a2 = 2 * r2 * Math.cos(TAU * f2 / ctx.sampleRate), b2 = r2 * r2;
  let y1a = 0, y2a = 0, y1b = 0, y2b = 0, phase = 0;
  return makeBuffer(ctx, duration, (t) => {
    const vibrato = 1 + 0.045 * Math.sin(TAU * 15.5 * t);
    const contour = 1.04 - 0.12 * (t / duration);
    phase = (phase + pitch * contour * vibrato / ctx.sampleRate) % 1;
    const glottal = (phase < 0.4 ? Math.sin(Math.PI * phase / 0.4) : -0.15) + (random() * 2 - 1) * 0.04;
    const out1 = glottal + a1 * y1a - b1 * y2a;
    y2a = y1a; y1a = out1;
    const out2 = glottal + a2 * y1b - b2 * y2b;
    y2b = y1b; y1b = out2;
    const env = smoothstep(t / 0.07) * smoothstep((duration - t) / 0.14) * (0.82 + 0.18 * Math.sin(TAU * 14 * t));
    return (out1 * 0.65 + out2 * 0.35) * env;
  }, 0.46);
}

// One plucked string. The short high partials decay faster than the body resonance.
function guitarString(ctx) {
  const pick = randomSource(724);
  return makeBuffer(ctx, 1.15, t => {
    const phase = TAU * 164.81 * t;
    const attack = Math.min(1, t * 420);
    return attack * (Math.sin(phase) * Math.exp(-3.7 * t) +
      (0.65 * Math.sin(2.001 * phase) + 0.39 * Math.sin(3.003 * phase)) * Math.exp(-6 * t) +
      (0.24 * Math.sin(5.01 * phase) + 0.15 * Math.sin(7.02 * phase)) * Math.exp(-11 * t) +
      (pick() - 0.5) * 0.4 * Math.exp(-105 * t));
  });
}

function fountainSplashes(ctx) {
  const random = randomSource(1923);
  const duration = 2.24;
  const bursts = Array.from({ length: 31 }, (_, i) => ({
    time: (i + random() * 0.75) * duration / 31,
    level: 0.12 + 0.43 * random(),
    decay: 23 + 50 * random(),
  }));
  const slow = 1 - Math.exp(-TAU * 430 / ctx.sampleRate);
  const fast = 1 - Math.exp(-TAU * 4800 / ctx.sampleRate);
  let low = 0, high = 0, first = 0;
  return makeBuffer(ctx, duration, (t) => {
    const noise = random() * 2 - 1;
    low += (noise - low) * slow;
    high += (noise - high) * fast;
    let spray = 0;
    while (first < bursts.length && bursts[first].time + 0.23 < t) first++;
    for (let i = first; i < bursts.length && bursts[i].time <= t; i++) {
      const { time, level, decay } = bursts[i];
      const age = t - time;
      spray += level * (1 - Math.exp(-age * 650)) * Math.exp(-age * decay);
    }
    const edge = smoothstep(t / 0.13) * smoothstep((duration - t) / 0.16);
    return edge * ((high - low) * (0.11 + spray) + (noise - high) * spray * 0.19 + low * spray * 0.27);
  }, 0.54);
}

function shoreline(ctx, kind) {
  const reeds = kind === 'reeds';
  const random = randomSource(reeds ? 1772 : 2081);
  const duration = reeds ? 3.8 : 4.4;
  const speed = reeds ? 850 : 140;
  let body = 0, high = 0;
  const bodyFilter = 1 - Math.exp(-TAU * speed / ctx.sampleRate);
  const highFilter = 1 - Math.exp(-TAU * (reeds ? 3800 : 2250) / ctx.sampleRate);
  const pulses = Array.from({ length: reeds ? 16 : 11 }, () => ({
    time: random() * duration, decay: (reeds ? 11 : 32) + random() * 35,
    level: random() * (reeds ? 0.34 : 0.66),
  }));
  return makeBuffer(ctx, duration, t => {
    const noise = 2 * random() - 1;
    body += (noise - body) * bodyFilter;
    high += (noise - high) * highFilter;
    let texture = 0;
    for (const { time, decay, level } of pulses) {
      const age = t - time;
      if (age > 0) texture += level * (1 - Math.exp(-age * (reeds ? 74 : 220))) * Math.exp(-age * decay);
    }
    const fade = smoothstep(t / 0.21) * smoothstep((duration - t) / 0.5);
    const wave = Math.pow(Math.max(0, Math.sin(TAU * t * 0.73 + Math.sin(t * 2) * 0.32)), 2);
    const gust = 0.17 + 0.28 * smoothstep(0.5 + 0.5 * Math.sin(t * 3.3));
    return fade * (reeds
      ? (high - body) * (gust + texture) + (noise - high) * texture * 0.25
      : body * (0.19 + wave * 0.8) + (high - body) * (0.09 + wave * 0.11 + texture));
  }, 0.53);
}

export function createEventResources(ctx, resources) {
  const speakers = [
    { pitch: 99, formants: 0.88, breath: 0.06 }, { pitch: 119, formants: 0.94, breath: 0.10 },
    { pitch: 143, formants: 1.00, breath: 0.08 }, { pitch: 166, formants: 1.04, breath: 0.12 },
    { pitch: 191, formants: 1.10, breath: 0.09 }, { pitch: 216, formants: 1.14, breath: 0.13 }
  ];
  return {
    ...resources,
    footsteps: Array.from({ length: 8 }, (_, i) => footstep(ctx, i + 1, 'hard')),
    footSurfaces: Object.fromEntries(['klinkers', 'sand', 'timber'].map((surface, j) =>
      [surface, Array.from({ length: 5 }, (_, i) => footstep(ctx, 32 + j * 5 + i, surface))])),
    trainCues: createValleilijnCueBuffers(ctx, makeBuffer, randomSource),
    syllables: speakers.map((speaker, voice) => Array.from({ length: 4 }, (_, i) => speechFragment(ctx, speaker, i + voice * 4 + 20))),
    horns: [0.22, 0.37, 0.55].map((duration, i) => horn(ctx, duration, 17 + i)),
    bells: [0, 1, 2].map((i) => bicycleBell(ctx, 2300 + i * 150, 61 + i)),
    crashes: {
      body: Array.from({ length: 3 }, (_, i) => crashBody(ctx, i + 301)),
      metal: Array.from({ length: 3 }, (_, i) => crashMetal(ctx, i + 401)),
      debris: Array.from({ length: 3 }, (_, i) => crashDebris(ctx, i + 501))
    },
    gusts: gustBuffer(ctx),
    fountain: fountainSplashes(ctx),
    guitar: guitarString(ctx),
    pondLap: shoreline(ctx, 'pondLap'),
    reeds: shoreline(ctx, 'reeds'),
    signalTick: signal(ctx, false),
    signalWalk: signal(ctx, true),
    crossingBell: crossingBell(ctx),
    churchBell: bronzeBell(ctx, 220, 2.8, 811),
    // The archive sample has prominent tuned partials about 17 cents below A440.
    carillonBell: bronzeBell(ctx, 616.0, 2.2, 823),
    birds: [0, 1, 2].map((i) => birdCall(ctx, i)),
    nightjar: nightjarChurr(ctx),
    sheep: [175, 205].map((pitch, i) => sheepBleat(ctx, pitch, 911 + i))
  };
}

export function playEvent(ctx, resources, kind, output, options = {}) {
  const random = randomSource(options.seed);
  const start = Math.max(ctx.currentTime, finite(options.when, ctx.currentTime));
  const intensity = clamp(finite(options.intensity, 1));
  const levels = {
    footstep: 0.22, talk: 0.065, horn: 0.23, bell: 0.2, signal: 0.13, crash: 0.35,
    crossingBell: 0.28, churchBell: 0.68, carillon: 0.62, bird: 0.14, skylark: 0.18, nightjar: 0.15, sheep: 0.16,
    market: 0.10, guitar: 0.16, fountain: 0.19, weir: 0.22, pondLap: 0.17, reeds: 0.15,
    trainApproach: 0.27, trainBrake: 0.30, trainDoors: 0.32, trainDeparture: 0.29
  };
  if (!Object.hasOwn(levels, kind) || intensity === 0) return { endTime: start, dispose() {} };
  const gain = ctx.createGain();
  gain.gain.value = intensity * levels[kind];
  gain.connect(output);
  const sources = new Map();
  let disposed = false;
  const release = (source) => {
    const envelope = sources.get(source);
    if (!envelope) return;
    source.onended = null;
    source.disconnect();
    envelope.disconnect();
    sources.delete(source);
    if (!sources.size) {
      disposed = true;
      gain.disconnect();
    }
  };
  const event = {
    endTime: start,
    dispose(immediate = false) {
      if (disposed) return;
      disposed = true;
      const now = ctx.currentTime;
      const fade = !immediate && ctx.state === 'running' ? 0.04 : 0;
      event.endTime = Math.min(event.endTime, now + fade);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.008);
      for (const source of sources.keys()) source.stop(now + fade);
      // Suspended contexts may not dispatch ended until resumed; reset also releases future syllables now.
      if (!fade) for (const source of sources.keys()) release(source);
    }
  };
  const play = (buffer, when, rate = 1, volume = 1) => {
    const source = ctx.createBufferSource();
    const envelope = ctx.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    envelope.gain.value = volume;
    source.connect(envelope).connect(gain);
    sources.set(source, envelope);
    source.onended = () => release(source);
    const end = when + buffer.duration / rate;
    event.endTime = Math.max(event.endTime, end);
    source.start(when);
    source.stop(end);
    return end;
  };

  if (kind === 'footstep') {
    const speed = clamp(Math.abs(finite(options.speed)) / 8);
    const steps = resources.footSurfaces[options.surface] ?? resources.footsteps;
    play(steps[Math.floor(random() * steps.length)], start, 0.9 + random() * 0.17 + speed * 0.13);
  } else if (resources.trainCues?.[kind]) {
    play(resources.trainCues[kind], start);
  } else if (kind === 'pondLap' || kind === 'reeds') {
    play(resources[kind], start, 0.93 + random() * 0.15);
  } else if (kind === 'talk') {
    const identity = randomSource(finite(options.voiceSeed, finite(options.seed, 1)));
    const voice = resources.syllables[Math.floor(identity() * resources.syllables.length)];
    const pitch = 0.95 + identity() * 0.1;
    const count = random() < 0.65 ? 2 : 1;
    let when = start;
    let variant = Math.floor(random() * voice.length);
    for (let i = 0; i < count; i++) {
      const buffer = voice[variant];
      const end = play(buffer, when, pitch * (0.985 + random() * 0.03), 0.78 + random() * 0.22);
      when = end + 0.065 + random() * 0.13;
      variant = (variant + 1 + Math.floor(random() * (voice.length - 1))) % voice.length;
    }
  } else if (kind === 'guitar') {
    const stroke = options.stroke ?? 0;
    const chord = [[-5, 2, 5, 10], [-2, 5, 9, 12], [-7, 0, 3, 10], [0, 5, 7, 12]][Math.floor(stroke / 4) % 4];
    for (const [i, fret] of chord.entries()) {
      play(resources.guitar, start + i * 0.014, 2 ** (fret / 12), (stroke % 2 ? 0.48 : 0.75) - i * 0.06);
    }
  } else if (kind === 'market') {
    const voices = resources.syllables;
    const offset = Math.floor(random() * voices.length);
    for (let i = 0; i < 4; i++) {
      const voice = voices[(offset + i) % voices.length];
      const fragment = voice[Math.floor(random() * voice.length)];
      play(fragment, start + i * 0.34 + random() * 0.18, 0.89 + random() * 0.16, 0.34 + random() * 0.31);
    }
  } else if (kind === 'weir') {
    // Layer low rushing water with a faster, offset splash under the crest.
    play(resources.fountain, start, 0.61 + random() * 0.09, 0.82);
    play(resources.fountain, start + 0.23, 0.91 + random() * 0.12, 0.5);
  } else if (kind === 'fountain') {
    play(resources.fountain, start, 0.88 + random() * 0.24);
  } else if (kind === 'horn') {
    play(resources.horns[Math.floor(random() * resources.horns.length)], start, 0.94 + random() * 0.12);
  } else if (kind === 'bell') {
    // "tring tring": two quick rings
    const bell = resources.bells[Math.floor(random() * resources.bells.length)];
    const rate = 0.97 + random() * 0.08;
    const end = play(bell, start, rate);
    play(bell, end - bell.duration / rate + 0.17, rate, 0.85);
  } else if (kind === 'crash') {
    const severity = clamp(finite(options.severity, intensity));
    const variant = Math.floor(random() * resources.crashes.body.length);
    const rate = (1.16 - severity * 0.24) * (0.96 + random() * 0.08);
    play(resources.crashes.body[variant], start, rate, 0.9 + severity * 0.1);
    play(resources.crashes.metal[variant], start + 0.003, rate, 0.04 + severity ** 1.4 * 0.56);
    if (severity > 0.6) {
      play(resources.crashes.debris[variant], start + 0.012, rate, (severity - 0.6) / 0.4 * 0.24);
    }
  } else if (kind === 'crossingBell') {
    play(resources.crossingBell, start, 0.98 + random() * 0.04);
  } else if (kind === 'churchBell') {
    const pitch = finite(options.pitch, 1);
    const strikes = Math.max(1, Math.min(12, Math.round(finite(options.strikes, 1))));
    const spacing = finite(options.spacing, 1.65);
    for (let i = 0; i < strikes; i++) {
      play(resources.churchBell, start + i * spacing, pitch * (0.996 + random() * 0.008), i === 0 ? 1 : 0.92);
    }
  } else if (kind === 'carillon') {
    const notes = Array.isArray(options.notes) && options.notes.length
      ? options.notes : [{ semitone: 0, offset: 0, gain: 1 }];
    for (const note of notes) {
      const rate = Math.pow(2, finite(note.semitone, 0) / 12);
      play(resources.carillonBell, start + Math.max(0, finite(note.offset, 0)), rate, clamp(finite(note.gain, 1), 0.1, 1));
    }
  } else if (kind === 'bird') {
    const variant = Number.isInteger(options.variant)
      ? Math.abs(options.variant) % resources.birds.length
      : Math.floor(random() * resources.birds.length);
    play(resources.birds[variant], start, 0.93 + random() * 0.14);
  } else if (kind === 'skylark') {
    for (let i = 0; i < 4; i++) {
      play(resources.birds[0], start + i * 0.68, 0.94 + random() * 0.14, 0.88 + random() * 0.12);
    }
  } else if (kind === 'nightjar') {
    play(resources.nightjar, start, 0.98 + random() * 0.04);
  } else if (kind === 'sheep') {
    const variant = Math.floor(random() * resources.sheep.length);
    play(resources.sheep[variant], start, 0.92 + random() * 0.16);
  } else {
    play(options.walk ? resources.signalWalk : resources.signalTick, start);
  }
  return event;
}

function smoothParameter(parameter, timeConstant, epsilon = 0.0001) {
  let target = NaN;
  return (value, now) => {
    if (Math.abs(value - target) < epsilon) return;
    parameter.cancelScheduledValues(now);
    parameter.setTargetAtTime(value, now, timeConstant);
    target = value;
  };
}

export function createWindVoice(ctx, resources, output) {
  const master = ctx.createGain();
  master.gain.setValueAtTime(0, ctx.currentTime);
  master.gain.setTargetAtTime(1, ctx.currentTime, 0.8);
  master.connect(output);
  const nodes = [master], sources = [], channels = [];
  let disposed = false, remaining = 4;
  const disconnect = () => {
    for (const node of nodes) node.disconnect();
  };
  for (let i = 0; i < 2; i++) {
    const noise = ctx.createBufferSource();
    noise.buffer = resources.noise;
    noise.loop = true;
    const highpass = ctx.createBiquadFilter();
    setControlRate(highpass.frequency, highpass.detune, highpass.Q, highpass.gain);
    highpass.type = 'highpass';
    highpass.frequency.value = 80;
    highpass.Q.value = 0.5;
    const lowpass = ctx.createBiquadFilter();
    setControlRate(lowpass.frequency, lowpass.detune, lowpass.Q, lowpass.gain);
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 1550;
    lowpass.Q.value = 0.4;
    const air = ctx.createGain();
    air.gain.value = 0.010;
    const rumbleFilter = ctx.createBiquadFilter();
    setControlRate(rumbleFilter.frequency, rumbleFilter.detune, rumbleFilter.Q, rumbleFilter.gain);
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 480;
    rumbleFilter.Q.value = 0.5;
    const rumble = ctx.createGain();
    rumble.gain.value = 0.006;
    const pan = ctx.createStereoPanner();
    pan.pan.value = i ? 0.7 : -0.7;
    const gust = ctx.createBufferSource();
    gust.buffer = resources.gusts;
    gust.loop = true;
    gust.playbackRate.value = i ? 0.79 : 1;
    const modulation = ctx.createGain();
    modulation.gain.value = 0;
    noise.connect(highpass).connect(lowpass).connect(air).connect(modulation).connect(pan).connect(master);
    highpass.connect(rumbleFilter).connect(rumble).connect(modulation);
    const railFilter = ctx.createBiquadFilter();
    setControlRate(railFilter.frequency, railFilter.Q);
    railFilter.type = 'bandpass';
    railFilter.frequency.value = 920;
    railFilter.Q.value = 0.75;
    const rail = ctx.createGain();
    rail.gain.value = 0;
    highpass.connect(railFilter).connect(rail).connect(modulation);
    gust.connect(modulation.gain);
    channels.push({
      air: smoothParameter(air.gain, 0.6),
      rumble: smoothParameter(rumble.gain, 1),
      rail: smoothParameter(rail.gain, 1),
      cutoff: smoothParameter(lowpass.frequency, 0.8, 1)
    });
    sources.push(noise, gust);
    nodes.push(noise, highpass, lowpass, air, rumbleFilter, rumble, railFilter, rail, pan, gust, modulation);
    for (const source of [noise, gust]) source.onended = () => { if (--remaining === 0) disconnect(); };
    noise.start(ctx.currentTime, i * resources.noise.duration * 0.43);
    gust.start(ctx.currentTime, i * resources.gusts.duration * 0.37);
  }
  return {
    update({ speed = 0, altitude = 0, night = 0, traffic = 0, road = 0, rail = 0, enclosure = 0 } = {}, now = ctx.currentTime) {
      if (disposed) return;
      now = Math.max(ctx.currentTime, finite(now, ctx.currentTime));
      const motion = clamp(Math.abs(finite(speed)) / 55);
      const exposure = Math.sqrt(clamp(altitude / 300));
      const quiet = 1 - clamp(Number(night)) * 0.3;
      const shelter = 1 - clamp(enclosure) * 0.65;
      for (const channel of channels) {
        // Walls shelter ambient wind; the rush from riding or flying still follows the player's motion.
        channel.air((0.010 * shelter + motion * 0.012 + exposure * 0.015) * quiet, now);
        channel.cutoff(1550 + motion * 700 + exposure * 850, now);
        const remote = quiet * (1 - exposure * 0.5) * (1 - enclosure * 0.46);
        channel.rumble((0.003 + Math.max(clamp(traffic) * 0.020, clamp(road) * 0.018)) * remote, now);
        channel.rail(clamp(rail) * 0.009 * remote, now);
      }
    },
    dispose(immediate = false) {
      if (disposed) return;
      disposed = true;
      const now = ctx.currentTime;
      const fade = !immediate && ctx.state === 'running' ? 0.08 : 0;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(0, now, 0.015);
      for (const source of sources) source.stop(now + fade);
      if (!fade) disconnect();
    }
  };
}
