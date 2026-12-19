import { JOURNEY } from './journey';
import { temperatureToRgb, type Rgb255 } from './palette';
import { gaussian, truncatedGaussian, uniform, type Random } from './random';

/**
 * 3D Milky Way corridor that the camera backs into as the user scrolls away
 * from Andromeda.
 *
 * Particles sit along a tilted galactic disk band stretching from the Milky
 * Way's outer halo (`z ≈ +180`) down past the local Orion Spur (`z ≈ -1080`).
 * Because the camera starts at `cameraStartZ` (+280) and moves backwards to
 * `cameraEndZ` (-1150) while still facing Andromeda (+Z), these clouds, dark
 * dust rifts, and stars start behind the camera (invisible at scroll 0), sweep
 * past the viewport periphery in real 3D perspective as we enter the galaxy,
 * and settle into the inclined Milky Way band arching across the sky.
 */

export type MilkyWayKind = 'mwCloud' | 'mwHii' | 'mwStar' | 'mwDust';

export interface MilkyWayParticle {
  kind: MilkyWayKind;
  /** 3D position in Milky Way corridor units (+X right, +Y down, +Z toward Andromeda). */
  x: number;
  y: number;
  z: number;
  /** Base point size in CSS px at reference depth. */
  size: number;
  /** Peak opacity in [0, 1]. */
  brightness: number;
  color: Rgb255;
  /** Bright foreground/arm stars get the warmer halo treatment. */
  warmHalo: boolean;
}

export interface MilkyWayScene {
  /** Soft glowing gas and HII puffs drawn in the half-resolution glow layer. */
  clouds: readonly MilkyWayParticle[];
  /** Crisp stars drawn at full resolution. */
  stars: readonly MilkyWayParticle[];
  /** Absorbing dust rift puffs drawn in the half-resolution dust layer. */
  dustLanes: readonly MilkyWayParticle[];
  /** Total particle count across all three layers. */
  totalCount: number;
}

export const MILKY_WAY = {
  /** Tilt of the Milky Way galactic band across the sky (~-26°). */
  bandTilt: (-26 * Math.PI) / 180,
  /** Vertical offset of the band's spine relative to screen centre (in corridor units). */
  bandOffsetY: -65,
  /** Z range of Milky Way structure along the backward dolly corridor. */
  outerZ: 190,
  innerZ: -1060,
  /** Population counts, tuned for 60fps alongside Andromeda. */
  cloudPuffs: 960,
  spineClouds: 340,
  hiiPuffs: 140,
  bandStars: 1650,
  haloStars: 520,
  brightStars: 44,
  dustPuffs: 520,
} as const;

const COS_TILT = Math.cos(MILKY_WAY.bandTilt);
const SIN_TILT = Math.sin(MILKY_WAY.bandTilt);

// Muted astronomical Milky Way palette: silvery-blue outer arm light, warm
// cream-peach starlight near the core of the band, pale rose HII knots, and
// warm umber dust rifts matching Andromeda's filmic colour grading.
const MW_SILVER_BLUE: Rgb255 = [152, 184, 236];
const MW_CREAM_GOLD: Rgb255 = [242, 220, 194];
const MW_TEAL_MIST: Rgb255 = [132, 178, 224];
const MW_HII_ROSE: Rgb255 = [220, 154, 192];
const MW_DUST_RIFT: Rgb255 = [88, 56, 42];

function mix(a: Rgb255, b: Rgb255, t: number): Rgb255 {
  const c = (i: 0 | 1 | 2) => Math.round(a[i] + (b[i] - a[i]) * t);
  return [c(0), c(1), c(2)];
}

function jitter(color: Rgb255, random: Random, amount: number): Rgb255 {
  const shift = (random() - 0.5) * 2 * amount;
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v + shift)));
  return [c(color[0]), c(color[1]), c(color[2])];
}

function toRgb255([r, g, b]: readonly [number, number, number]): Rgb255 {
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

/**
 * Converts band-local coordinates `(along, across, z)` into corridor 3D space.
 * `along` runs along the inclined Milky Way plane; `across` is perpendicular
 * to the galactic plane (disk thickness).
 */
function bandToWorld(along: number, across: number, z: number): [number, number, number] {
  // Slight organic wave along the galactic plane so the band feels natural, not ruler-straight.
  const wave = Math.sin(along * 0.0022 + z * 0.003) * 34;
  const shiftedAcross = across + wave;
  const x = along * COS_TILT - shiftedAcross * SIN_TILT;
  const y = along * SIN_TILT + shiftedAcross * COS_TILT + MILKY_WAY.bandOffsetY;
  return [x, y, z];
}

/**
 * Depth-weighted Z sample: denser in the outer-to-mid spiral arms we pass
 * through (so the Milky Way band looks lush once we arrive at Earth), while
 * keeping foreground layers close enough to sweep vividly past the camera.
 */
function sampleCorridorZ(random: Random): number {
  // Bias slightly toward the earlier-passed half so more clouds sit at a
  // scenic medium distance in front of the camera at scroll = 1.
  const u = Math.pow(random(), 0.78);
  return MILKY_WAY.outerZ + (MILKY_WAY.innerZ - MILKY_WAY.outerZ) * u;
}

/**
 * Generates the deterministic 3D Milky Way particle populations.
 */
export function generateMilkyWay(random: Random = Math.random): MilkyWayScene {
  const clouds: MilkyWayParticle[] = [];
  const stars: MilkyWayParticle[] = [];
  const dustLanes: MilkyWayParticle[] = [];

  // 1. Milky Way glowing starlight & gas clouds along the tilted galactic plane.
  for (let i = 0; i < MILKY_WAY.cloudPuffs; i++) {
    const z = sampleCorridorZ(random);
    // Keep puffs scaled nicely to the cone of view at their depth.
    const cone = 0.7 + ((z - JOURNEY.cameraEndZ) / (JOURNEY.cameraStartZ - JOURNEY.cameraEndZ)) * 1.15;
    const along = (random() - 0.5) * 2400 * cone;
    const across = truncatedGaussian(random, 2.2) * 140 * cone;
    const [x, y, wz] = bandToWorld(along, across, z);

    // Warmer cream-gold toward the spine of the band; cooler silvery-blue on the flanks.
    const coreWeight = Math.exp(-Math.pow(across / (120 * cone), 2));
    const base =
      random() < 0.22
        ? mix(MW_TEAL_MIST, MW_CREAM_GOLD, coreWeight * 0.6)
        : mix(MW_SILVER_BLUE, MW_CREAM_GOLD, coreWeight * 0.78);
    const size = uniform(random, 76, 86) * (0.75 + 0.4 * cone);
    const brightness = uniform(random, 0.017, 0.02) * (0.45 + 0.55 * coreWeight);

    clouds.push({
      kind: 'mwCloud',
      x,
      y,
      z: wz,
      size,
      brightness,
      color: jitter(base, random, 8),
      warmHalo: false,
    });
  }

  // 1b. Tighter luminous star-cloud knots flanking the dark central rift
  // (like the Cygnus / Perseus star clouds) for crisp galactic structure.
  for (let i = 0; i < MILKY_WAY.spineClouds; i++) {
    const z = sampleCorridorZ(random);
    const cone = 0.7 + ((z - JOURNEY.cameraEndZ) / (JOURNEY.cameraStartZ - JOURNEY.cameraEndZ)) * 1.1;
    const along = (random() - 0.5) * 2100 * cone;
    const side = random() < 0.5 ? -1 : 1;
    const across = side * uniform(random, 26, 56) * cone + truncatedGaussian(random, 1.8) * 26 * cone;
    const [x, y, wz] = bandToWorld(along, across, z);
    const base = mix(MW_SILVER_BLUE, MW_CREAM_GOLD, uniform(random, 0.35, 0.5));
    clouds.push({
      kind: 'mwCloud',
      x,
      y,
      z: wz,
      size: uniform(random, 42, 42) * (0.75 + 0.35 * cone),
      brightness: uniform(random, 0.02, 0.018),
      color: jitter(base, random, 10),
      warmHalo: false,
    });
  }

  // 2. Rose/mauve HII star-forming nebulae clustered along the spiral arm spine.
  const hiiClusters = 26;
  for (let c = 0; c < hiiClusters; c++) {
    const cz = MILKY_WAY.outerZ + (MILKY_WAY.innerZ + 220 - MILKY_WAY.outerZ) * Math.pow(random(), 0.85);
    const cone = 0.75 + ((cz - JOURNEY.cameraEndZ) / (JOURNEY.cameraStartZ - JOURNEY.cameraEndZ)) * 1.1;
    const cAlong = (random() - 0.5) * 1850 * cone;
    const cAcross = truncatedGaussian(random, 1.6) * 70 * cone;
    const puffs = Math.max(3, Math.round(MILKY_WAY.hiiPuffs / hiiClusters));

    for (let j = 0; j < puffs; j++) {
      const [x, y, z] = bandToWorld(
        cAlong + truncatedGaussian(random, 2) * 32 * cone,
        cAcross + truncatedGaussian(random, 2) * 22 * cone,
        cz + truncatedGaussian(random, 2) * 26,
      );
      clouds.push({
        kind: 'mwHii',
        x,
        y,
        z,
        size: uniform(random, 34, 34) * (0.75 + 0.35 * cone),
        brightness: uniform(random, 0.016, 0.016),
        color: jitter(MW_HII_ROSE, random, 10),
        warmHalo: false,
      });
    }
  }

  // 3. Stars concentrated along the Milky Way band.
  for (let i = 0; i < MILKY_WAY.bandStars; i++) {
    const z = sampleCorridorZ(random);
    const cone = 0.65 + ((z - JOURNEY.cameraEndZ) / (JOURNEY.cameraStartZ - JOURNEY.cameraEndZ)) * 1.2;
    const along = (random() - 0.5) * 2600 * cone;
    const across = gaussian(random) * 185 * cone;
    const [x, y, wz] = bandToWorld(along, across, z);

    const roll = random();
    const temp =
      roll < 0.42
        ? uniform(random, 4200, 2200) // warm K/G stars
        : roll < 0.8
          ? uniform(random, 6500, 3500) // crisp F/A white stars
          : uniform(random, 11000, 14000); // hot blue-white B stars
    const brightness = uniform(random, 0.14, 0.52);
    const size = uniform(random, 0.65, 1.45) * (0.65 + 0.55 * brightness);

    stars.push({
      kind: 'mwStar',
      x,
      y,
      z: wz,
      size,
      brightness,
      color: toRgb255(temperatureToRgb(temp)),
      warmHalo: roll < 0.25 && brightness > 0.45,
    });
  }

  // 4. Wider 3D halo & local-neighborhood stars filling the whole volume we fly through.
  for (let i = 0; i < MILKY_WAY.haloStars + MILKY_WAY.brightStars; i++) {
    const bright = i >= MILKY_WAY.haloStars;
    const z = MILKY_WAY.outerZ + (MILKY_WAY.innerZ - MILKY_WAY.outerZ) * random();
    const cone = 0.65 + ((z - JOURNEY.cameraEndZ) / (JOURNEY.cameraStartZ - JOURNEY.cameraEndZ)) * 1.3;
    const x = (random() - 0.5) * 2600 * cone;
    const y = (random() - 0.5) * 1800 * cone;

    const roll = random();
    const temp = bright
      ? roll < 0.45
        ? uniform(random, 7500, 8000)
        : uniform(random, 4500, 2000)
      : uniform(random, 4000, 7500);
    const brightness = bright ? uniform(random, 0.55, 0.4) : uniform(random, 0.12, 0.28);
    const size = bright ? uniform(random, 1.5, 1.5) : uniform(random, 0.7, 1.2);

    stars.push({
      kind: 'mwStar',
      x,
      y,
      z,
      size,
      brightness,
      color: toRgb255(temperatureToRgb(temp)),
      warmHalo: bright && roll >= 0.45,
    });
  }

  // 5. Dark dust rift clouds woven through the centre of the Milky Way band
  // (carves the iconic Great Rift / Perseus dark lanes using the absorbing pass).
  const riftStreamers = 22;
  const puffsPerRift = Math.round(MILKY_WAY.dustPuffs / riftStreamers);
  for (let s = 0; s < riftStreamers; s++) {
    const sz = MILKY_WAY.outerZ - 40 + (MILKY_WAY.innerZ + 280 - (MILKY_WAY.outerZ - 40)) * Math.pow(random(), 0.8);
    const cone = 0.72 + ((sz - JOURNEY.cameraEndZ) / (JOURNEY.cameraStartZ - JOURNEY.cameraEndZ)) * 1.1;
    const sAlong = (random() - 0.5) * 2000 * cone;
    const sAcross = truncatedGaussian(random, 1.4) * 48 * cone;
    const length = uniform(random, 160, 220) * cone;

    for (let j = 0; j < puffsPerRift; j++) {
      const t = j / Math.max(1, puffsPerRift - 1) - 0.5;
      const [x, y, z] = bandToWorld(
        sAlong + t * length + truncatedGaussian(random, 1.8) * 18 * cone,
        sAcross + Math.sin(t * 4) * 16 * cone + truncatedGaussian(random, 1.8) * 18 * cone,
        sz + truncatedGaussian(random, 1.8) * 20,
      );
      dustLanes.push({
        kind: 'mwDust',
        x,
        y,
        z,
        size: uniform(random, 42, 46) * (0.75 + 0.35 * cone),
        brightness: uniform(random, 0.08, 0.09),
        color: MW_DUST_RIFT,
        warmHalo: false,
      });
    }
  }

  return {
    clouds,
    stars,
    dustLanes,
    totalCount: clouds.length + stars.length + dustLanes.length,
  };
}
