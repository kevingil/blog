import type { Particle, ParticleKind } from './particles';
import { temperatureToRgb, type Rgb255 } from './palette';
import { gaussian, truncatedGaussian, uniform, type Random } from './random';

const TWO_PI = 2 * Math.PI;

/**
 * The Milky Way, built at the same sprite scale as Andromeda so flying into
 * it keeps the starfield dense. Coordinates are galactocentric: the disk
 * lies in XY, the Sun sits on +X, and the camera looks from the Sun toward
 * Andromeda (out of the disk, slightly above the plane).
 */
export const MILKY_WAY = {
  diskRadius: 920,
  coreRadius: 70,
  sunRadius: 430,
  /** Camera height above the plane once we are inside, in galaxy units. */
  cameraHeight: 18,
  inclination: (62 * Math.PI) / 180,
  diskLightPuffs: 1400,
  hazePuffs: 800,
  streamers: 340,
  puffsPerStreamer: 24,
  dustStreamers: 520,
  puffsPerDustStreamer: 18,
  stars: 5200,
  nearbyStars: 1400,
  brightNearby: 22,
} as const;

const CORE_CENTRE: Rgb255 = [255, 236, 214];
const CORE_EDGE: Rgb255 = [232, 196, 168];
const DISK_INNER: Rgb255 = [220, 206, 196];
const DISK_OUTER: Rgb255 = [156, 176, 220];
const CLOUD_INNER: Rgb255 = [214, 198, 190];
const CLOUD_OUTER: Rgb255 = [150, 172, 216];
const DUST_LANE: Rgb255 = [88, 56, 40];

function mix(a: Rgb255, b: Rgb255, t: number): Rgb255 {
  const channel = (i: 0 | 1 | 2) => Math.round(a[i] + (b[i] - a[i]) * t);
  return [channel(0), channel(1), channel(2)];
}

function jitter(color: Rgb255, random: Random, amount: number): Rgb255 {
  const shift = (random() - 0.5) * 2 * amount;
  const channel = (c: number) => Math.max(0, Math.min(255, Math.round(c + shift)));
  return [channel(color[0]), channel(color[1]), channel(color[2])];
}

function toRgb255([r, g, b]: readonly [number, number, number]): Rgb255 {
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function milkyWayParticle(
  kind: ParticleKind,
  x: number,
  y: number,
  z: number,
  size: number,
  brightness: number,
  color: Rgb255,
): Particle {
  const radius = Math.sqrt(x * x + y * y);
  return {
    kind,
    system: 'milkyway',
    x,
    y,
    z,
    radius,
    angle: Math.atan2(y, x),
    angularSpeed: 0,
    size,
    brightness,
    color,
    spiralArm: kind === 'youngStar',
    arms: null,
  };
}

function polar(
  kind: ParticleKind,
  r: number,
  theta: number,
  z: number,
  size: number,
  brightness: number,
  color: Rgb255,
): Particle {
  return milkyWayParticle(kind, r * Math.cos(theta), r * Math.sin(theta), z, size, brightness, color);
}

function outwardness(r: number): number {
  return Math.min(1, Math.max(0, (r - MILKY_WAY.coreRadius * 1.4) / (MILKY_WAY.diskRadius * 0.7)));
}

const GAS_SPREAD_LIMIT = 2.2;

function addHaze(out: Particle[], random: Random): void {
  const spread = MILKY_WAY.coreRadius * 1.5;
  for (let i = 0; i < MILKY_WAY.hazePuffs; i++) {
    const x = truncatedGaussian(random, GAS_SPREAD_LIMIT) * spread;
    const y = truncatedGaussian(random, GAS_SPREAD_LIMIT) * spread;
    const z = truncatedGaussian(random, GAS_SPREAD_LIMIT) * spread * 0.32;
    const edge = Math.min(1, Math.sqrt(x * x + y * y + z * z) / (spread * 2));
    out.push(
      milkyWayParticle(
        'haze',
        x,
        y,
        z,
        uniform(random, 42, 32),
        uniform(random, 0.01, 0.006),
        jitter(mix(CORE_CENTRE, CORE_EDGE, edge), random, 5),
      ),
    );
  }
}

function addDiskLight(out: Particle[], random: Random): void {
  for (let i = 0; i < MILKY_WAY.diskLightPuffs; i++) {
    const r = MILKY_WAY.coreRadius * 0.8 + Math.min(MILKY_WAY.diskRadius * 1.1, -Math.log(1 - random()) * MILKY_WAY.diskRadius * 0.34);
    const theta = random() * TWO_PI;
    const height = 6 + 14 * Math.exp(-r / (MILKY_WAY.diskRadius * 0.35));
    const z = truncatedGaussian(random, GAS_SPREAD_LIMIT) * height;
    const color = mix(DISK_INNER, DISK_OUTER, Math.pow(outwardness(r), 0.8));
    const brightness = uniform(random, 0.016, 0.008) * (0.4 + 0.6 * Math.exp(-r / (MILKY_WAY.diskRadius * 0.5)));
    out.push(polar('diskLight', r, theta, z, uniform(random, 38, 28), brightness, jitter(color, random, 6)));
  }
}

function addClouds(out: Particle[], random: Random): void {
  for (let i = 0; i < MILKY_WAY.streamers; i++) {
    const centreR = MILKY_WAY.coreRadius * 1.2 + (MILKY_WAY.diskRadius - MILKY_WAY.coreRadius * 1.2) * Math.sqrt(random());
    const centreTheta = random() * TWO_PI;
    const scaleHeight = 6 + 16 * Math.exp(-centreR / (MILKY_WAY.diskRadius * 0.5));
    const centreZ = truncatedGaussian(random, GAS_SPREAD_LIMIT) * scaleHeight * 0.4;
    const tone = mix(CLOUD_INNER, CLOUD_OUTER, outwardness(centreR));
    const arc = uniform(random, 0.45, 0.7);
    for (let j = 0; j < MILKY_WAY.puffsPerStreamer; j++) {
      const r = centreR + truncatedGaussian(random, GAS_SPREAD_LIMIT) * 5;
      const theta = centreTheta + (random() - 0.5) * arc;
      const z = centreZ + truncatedGaussian(random, GAS_SPREAD_LIMIT) * scaleHeight * 0.4;
      out.push(polar('cloud', r, theta, z, uniform(random, 28, 18), uniform(random, 0.014, 0.008), jitter(tone, random, 8)));
    }
  }
}

function addStars(out: Particle[], random: Random): void {
  for (let i = 0; i < MILKY_WAY.stars; i++) {
    const r = MILKY_WAY.coreRadius * 0.5 + Math.min(MILKY_WAY.diskRadius * 1.45, -Math.log(1 - random()) * MILKY_WAY.diskRadius * 0.34);
    const theta = random() * TWO_PI;
    const z = gaussian(random) * (4 + 12 * Math.exp(-r / (MILKY_WAY.diskRadius * 0.35)));
    const temperature = random() < 0.82 ? uniform(random, 3200, 2800) : uniform(random, 6500, 8000);
    let brightness = uniform(random, 0.16, 0.38);
    brightness *=
      r <= MILKY_WAY.diskRadius
        ? Math.exp(-Math.pow(r / (MILKY_WAY.diskRadius * 0.72), 1.7))
        : 0.16 * Math.exp(-(r - MILKY_WAY.diskRadius) / (MILKY_WAY.diskRadius * 0.16));
    const size = uniform(random, 0.18, 0.95) * (0.25 + brightness * 1.7);
    out.push(polar('star', r, theta, z, Math.max(size, 0.08), Math.min(brightness, 1), toRgb255(temperatureToRgb(temperature))));
  }
}

/**
 * Stars packed around the Sun so the sky stays crowded once the camera is
 * inside the disk, matching the opening view's field-star density.
 */
function addNearbyStars(out: Particle[], random: Random): void {
  const count = MILKY_WAY.nearbyStars + MILKY_WAY.brightNearby;
  for (let i = 0; i < count; i++) {
    const bright = i >= MILKY_WAY.nearbyStars;
    const x = MILKY_WAY.sunRadius + (random() - 0.5) * 280;
    const y = (random() - 0.5) * 640;
    const z = (random() - 0.5) * 360;
    const brightness = bright ? uniform(random, 0.45, 0.35) : uniform(random, 0.1, 0.18);
    const size = bright ? uniform(random, 0.9, 0.8) : uniform(random, 0.35, 0.7);
    const roll = random();
    const color: Rgb255 = roll < 0.6 ? [255, 255, 255] : roll < 0.8 ? [255, 250, 200] : [200, 220, 255];
    out.push(milkyWayParticle(bright ? 'star' : 'background', x, y, z, size, brightness, color));
  }
}

function addDustLanes(out: Particle[], random: Random): void {
  for (let i = 0; i < MILKY_WAY.dustStreamers; i++) {
    const centreR = MILKY_WAY.coreRadius * 1.3 + (MILKY_WAY.diskRadius * 0.95 - MILKY_WAY.coreRadius * 1.3) * Math.pow(random(), 1.25);
    const centreTheta = random() * TWO_PI;
    const arc = uniform(random, 0.5, 0.6);
    const centreZ = truncatedGaussian(random, GAS_SPREAD_LIMIT) * 3;
    for (let j = 0; j < MILKY_WAY.puffsPerDustStreamer; j++) {
      const r = centreR + truncatedGaussian(random, GAS_SPREAD_LIMIT) * 2.6;
      const theta = centreTheta + (random() - 0.5) * arc;
      const z = centreZ + truncatedGaussian(random, GAS_SPREAD_LIMIT) * 2;
      const size = uniform(random, 10, 8) * (0.7 + (0.6 * r) / MILKY_WAY.diskRadius);
      out.push(polar('dustLane', r, theta, z, size, uniform(random, 0.12, 0.08), DUST_LANE));
    }
  }
}

/** Soft gas first, then stars, then dust lanes — the same draw order as Andromeda. */
export function generateMilkyWay(random: Random = Math.random): Particle[] {
  const particles: Particle[] = [];
  addHaze(particles, random);
  addDiskLight(particles, random);
  addClouds(particles, random);
  particles.push(milkyWayParticle('nucleus', 0, 0, 0, 7, 0.55, [255, 244, 226]));
  addStars(particles, random);
  addNearbyStars(particles, random);
  addDustLanes(particles, random);
  return particles;
}

const GAS_KINDS: ReadonlySet<ParticleKind> = new Set(['haze', 'diskLight', 'cloud', 'hii', 'satellite']);

function isGas(particle: Particle): boolean {
  return GAS_KINDS.has(particle.kind);
}

/**
 * Concatenates Andromeda and the Milky Way so every gas sprite still leads,
 * every dust lane still trails, and `writeFrame` can keep its prefix counts.
 */
export function mergeScene(andromeda: readonly Particle[], milkyWay: readonly Particle[]): Particle[] {
  const gas: Particle[] = [];
  const mid: Particle[] = [];
  const lanes: Particle[] = [];
  for (const particle of [...milkyWay, ...andromeda]) {
    if (isGas(particle)) gas.push(particle);
    else if (particle.kind === 'dustLane') lanes.push(particle);
    else mid.push(particle);
  }
  return [...gas, ...mid, ...lanes];
}
