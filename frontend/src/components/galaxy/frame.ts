import { ANIMATION, CAMERA, GALAXY, STAR_HALO, type GalaxyLayout, type ThemeMode } from './config';
import { clamp01, evaluateJourney, JOURNEY, smoothstep, type JourneyCamera } from './journey';
import type { MilkyWayParticle, MilkyWayScene } from './milkyway';
import { toLightMode, type Rgb } from './palette';
import type { Particle } from './particles';
import type { Random } from './random';
import { armGlow, laneDepth, patternAngle, youth } from './wave';

/** Interleaved vertex layout: x, y, size, r, g, b, alpha, kind, halo. */
export const FLOATS_PER_VERTEX = 9;

/** How the shader draws each vertex. Mirrored as `#define`s in the shader. */
export const SPRITE = {
  star: 0,
  armStar: 1,
  nucleus: 2,
  gas: 3,
  dust: 4,
  cloud: 5,
  dustLane: 6,
} as const;

export interface FrameState {
  /** Simulation time; see `ANIMATION.timePerMs`. */
  time: number;
  /** Pointer-driven pitch (about the x axis), in radians. */
  pitch: number;
  /** Pointer-driven yaw (about the view axis), in radians. */
  yaw: number;
  layout: GalaxyLayout;
  /** Viewport size in CSS pixels. */
  width: number;
  height: number;
  theme: ThemeMode;
  /** Normalized cosmic scroll journey progress in [0, 1]. Defaults to 0 (Andromeda hero). */
  scroll?: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
  /** Perspective scale, including zoom. */
  scale: number;
  /** Distance behind the galaxy's centre plane along the view axis; negative is nearer. */
  depth: number;
  /** Optional smooth boundary fade multiplier in [0, 1] for recycling 3D field stars. */
  alphaScale?: number;
}

/**
 * Vertex counts for one frame, in draw order: soft gas first (drawn into a
 * low-resolution layer), then the sharp emissive sprites, then absorbing
 * dust lanes.
 */
export interface FrameCounts {
  total: number;
  /** Leading vertices that are soft gas. */
  soft: number;
  /** Leading vertices that emit light (soft gas included). */
  emissive: number;
}

const COS_INCLINATION = Math.cos(-GALAXY.inclination);
const SIN_INCLINATION = Math.sin(-GALAXY.inclination);
const COS_ORIENTATION = Math.cos(GALAXY.orientation);
const SIN_ORIENTATION = Math.sin(GALAXY.orientation);

/** Neutral ink for gas in light mode, where colour would look garish. */
const LIGHT_MODE_GAS_INK: Rgb = [0.24, 0.22, 0.22];
/** Dust lanes in light mode: a slightly warmer, darker ink. */
const LIGHT_MODE_DUST_INK: Rgb = [0.26, 0.18, 0.14];

/**
 * Places a particle on screen: differential rotation in the galaxy plane,
 * pointer tilt, the fixed inclination and position angle, then perspective.
 */
export function projectParticle(
  particle: Particle,
  state: FrameState,
  journey?: JourneyCamera,
): ScreenPoint {
  const { time, layout, width, height } = state;
  const cam = journey ?? evaluateJourney(state.scroll ?? 0, width, height, layout);
  const angle = particle.angle + particle.angularSpeed * time * ANIMATION.rotationSpeed;
  let x = particle.radius * Math.cos(angle);
  let y = particle.radius * Math.sin(angle);
  const z = particle.z;

  if (particle.kind === 'bulge') {
    // Slow turbulent drift of the central gas.
    x += Math.sin(time * 0.00005 + particle.x * 0.01) * 0.5;
    y += Math.cos(time * 0.00005 + particle.y * 0.01) * 0.5;
  }

  // Pointer pitch, about the x axis.
  const cosPitch = Math.cos(state.pitch);
  const sinPitch = Math.sin(state.pitch);
  const pitchedY = y * cosPitch - z * sinPitch;
  const pitchedZ = y * sinPitch + z * cosPitch;

  // Pointer yaw, about the z axis.
  const cosYaw = Math.cos(state.yaw);
  const sinYaw = Math.sin(state.yaw);
  const yawedX = x * cosYaw - pitchedY * sinYaw;
  const yawedY = x * sinYaw + pitchedY * cosYaw;

  // Fixed inclination, then position angle on screen.
  const inclinedY = yawedY * COS_INCLINATION - pitchedZ * SIN_INCLINATION;
  const depth = yawedY * SIN_INCLINATION + pitchedZ * COS_INCLINATION;
  const screenX = yawedX * COS_ORIENTATION - inclinedY * SIN_ORIENTATION;
  const screenY = yawedX * SIN_ORIENTATION + inclinedY * COS_ORIENTATION;

  if (particle.kind === 'background') {
    const baseScale = (CAMERA.distance / (CAMERA.distance + depth)) * layout.zoom;
    const baseOffsetX = -screenX * baseScale;
    const baseOffsetY = screenY * baseScale;

    if (cam.fieldStarDollyZ <= 0) {
      return {
        x: width / 2 + layout.offsetX + baseOffsetX,
        y: layout.offsetY + baseOffsetY,
        scale: baseScale,
        depth,
      };
    }

    // Continuous 3D perspective pullback through the surrounding starfield
    // (pure pinpoint stars, no warp trails): nearer stars glide inward faster
    // than distant ones, and stars drifting past the far boundary recycle
    // seamlessly from outside the peripheral field of view.
    const u = clamp01((particle.z + 500) / 1000);
    const baseDz = JOURNEY.starVolumeNear + u * JOURNEY.starVolumeInitialSpan;
    const raw = baseDz - JOURNEY.starVolumeNear + cam.fieldStarDollyZ;
    const wrapped = raw >= JOURNEY.starVolumeSpan;
    const local = raw % JOURNEY.starVolumeSpan;
    const dz = JOURNEY.starVolumeNear + local;
    const parallaxRatio = baseDz / dz;

    const nearFade = wrapped ? smoothstep(0, 260, local) : 1;
    const farFade = 1 - smoothstep(JOURNEY.starVolumeSpan - 180, JOURNEY.starVolumeSpan, local);

    const heroOriginX = width / 2 + layout.offsetX;
    const heroOriginY = layout.offsetY;
    // Deep stars around Andromeda stay locked to the galaxy's sky drift (100%
    // at u=1), while nearer foreground stars pan gently less for cohesive 3D parallax.
    const panWeight = 0.55 + 0.45 * u;
    const originX = heroOriginX + (cam.andromedaX - heroOriginX) * panWeight;
    const originY = heroOriginY + (cam.andromedaY - heroOriginY) * panWeight;

    return {
      x: originX + baseOffsetX * parallaxRatio,
      y: originY + baseOffsetY * parallaxRatio,
      scale: baseScale * Math.min(1.35, Math.pow(parallaxRatio, 0.35)),
      depth,
      alphaScale: nearFade * farFade,
    };
  }

  const scale = (CAMERA.distance / (CAMERA.distance + depth)) * cam.andromedaZoom;
  return {
    // The galaxy is mirrored horizontally on screen.
    x: cam.andromedaX - screenX * scale,
    y: cam.andromedaY + screenY * scale,
    scale,
    depth,
  };
}

/**
 * Projects a 3D Milky Way corridor particle relative to the backing camera.
 * Returns `null` if the particle is behind the camera (not yet passed).
 */
export function projectMilkyWayParticle(
  particle: MilkyWayParticle,
  state: FrameState,
  cam: JourneyCamera,
): (ScreenPoint & { nearFade: number }) | null {
  const dz = particle.z - cam.cameraZ;
  if (dz <= JOURNEY.nearClip) return null;

  // Subtle pointer-driven pitch & yaw parallax across the 3D Milky Way volume.
  const px = particle.x + dz * Math.sin(state.yaw) * 1.4;
  const py = particle.y + dz * Math.sin(state.pitch) * 1.4;
  const zoomFactor = Math.max(0.75, state.layout.zoom);
  const scale = (JOURNEY.milkyWayFocal / dz) * zoomFactor;
  const nearFade = smoothstep(JOURNEY.nearClip, JOURNEY.nearClip + JOURNEY.nearFadeSpan, dz);

  return {
    x: state.width * 0.5 + px * scale,
    y: state.height * 0.5 + py * scale,
    scale,
    depth: dz,
    nearFade,
  };
}

function isOnScreen({ x, y }: ScreenPoint, radius: number, width: number, height: number): boolean {
  const margin = CAMERA.cullMargin + radius;
  return x >= -margin && x <= width + margin && y >= -margin && y <= height + margin;
}

function spriteFor(particle: Particle): number {
  switch (particle.kind) {
    case 'haze':
    case 'diskLight':
    case 'cloud':
    case 'hii':
    case 'satellite':
      return SPRITE.cloud;
    case 'dustLane':
      return SPRITE.dustLane;
    case 'bulge':
      return SPRITE.gas;
    case 'dust':
      return SPRITE.dust;
    case 'nucleus':
      return SPRITE.nucleus;
    default:
      return particle.spiralArm ? SPRITE.armStar : SPRITE.star;
  }
}

/**
 * Dust only hides what is behind it. Lanes on the near side of the disk
 * (in front of the bulge) keep full opacity; far-side lanes mostly fade, since
 * the light they would block is in front of them.
 */
function dustLaneVisibility(depth: number): number {
  return Math.max(0.15, Math.min(1, 0.5 - depth / (GALAXY.diskRadius * 0.5)));
}

/** Density-wave multiplier on a particle's brightness: 1 for particles it does not affect. */
function waveFactor(particle: Particle, time: number): number {
  if (!particle.arms) return 1;
  const phase = patternAngle(particle, time);
  if (particle.kind === 'cloud') return armGlow(particle.arms, phase);
  if (particle.kind === 'dustLane') return laneDepth(particle.arms, phase);
  // Young stars and the nebulae around them share a lifetime.
  return youth(particle.arms, phase);
}

/**
 * Gaussian gas and dust sprites show about half their width, so they are
 * drawn this much larger to keep their apparent size.
 */
const SOFT_SPRITE_SCALE = 1.8;

/** Below this opacity a sprite contributes nothing visible, so it is skipped. */
const MIN_ALPHA = 0.003;

function writeMilkyWayGroup(
  list: readonly MilkyWayParticle[],
  sprite: number,
  state: FrameState,
  cam: JourneyCamera,
  out: Float32Array,
  startCount: number,
  random: Random,
): number {
  if (cam.milkyWayVisibility <= MIN_ALPHA) return startCount;
  const { width, height, theme } = state;
  const light = theme === 'light';
  const isStar = sprite === SPRITE.star;
  const isDust = sprite === SPRITE.dustLane;
  const isGasOrDust = sprite === SPRITE.cloud || isDust;
  let count = startCount;

  for (const particle of list) {
    const point = projectMilkyWayParticle(particle, state, cam);
    if (!point) continue;

    // Gentle distance attenuation so far-away clouds settle into a silky band
    // while close puffs sweep past cleanly without saturating the frame.
    const distScale = Math.min(1.6, point.scale);
    let size = particle.size * point.scale;
    if (isGasOrDust) size = Math.min(size, isDust ? 170 : 280);
    let alpha =
      particle.brightness *
      point.nearFade *
      cam.milkyWayVisibility *
      (isStar ? Math.min(1, 0.35 + 0.65 * distScale) : Math.min(1, 0.45 + 0.55 * distScale));
    if (alpha < MIN_ALPHA) continue;

    const [baseR, baseG, baseB] = particle.color;
    let color: Rgb = [baseR / 255, baseG / 255, baseB / 255];
    let halo = 0;

    if (light && isGasOrDust) {
      color = isDust ? LIGHT_MODE_DUST_INK : [0.28, 0.30, 0.34];
      alpha *= isDust ? 0.14 : 0.09;
    } else if (light) {
      color = toLightMode(particle.color, color, random);
      alpha = Math.min(1.0, alpha * 1.35);
    }

    size = Math.max(1.0, size);
    const kind = isStar && particle.warmHalo ? SPRITE.armStar : sprite;
    if (isStar) {
      halo = STAR_HALO.min + STAR_HALO.perBrightness * clamp01(alpha);
      size *= halo;
    }
    if (!isOnScreen(point, size / 2, width, height)) continue;

    const offset = count * FLOATS_PER_VERTEX;
    out[offset] = point.x;
    out[offset + 1] = point.y;
    out[offset + 2] = size;
    out[offset + 3] = color[0];
    out[offset + 4] = color[1];
    out[offset + 5] = color[2];
    out[offset + 6] = alpha;
    out[offset + 7] = kind;
    out[offset + 8] = halo;
    count++;
  }

  return count;
}

/**
 * Writes one vertex per visible particle into `out`, in particle order, and
 * returns the counts. Particles must list absorbing dust lanes last (as
 * `generateParticles` does). `random` drives light mode's star shimmer.
 */
export function writeFrame(
  particles: readonly Particle[],
  state: FrameState,
  out: Float32Array,
  random: Random = Math.random,
  milkyWay?: MilkyWayScene,
): FrameCounts {
  const { time, theme, width, height, layout } = state;
  const light = theme === 'light';
  const cam = evaluateJourney(state.scroll ?? 0, width, height, layout);
  const preserveAndromedaBrightness =
    cam.andromedaScaleRatio < 1 ? 1 / Math.pow(cam.andromedaScaleRatio, 0.36) : 1;
  // Gently soften Andromeda as it recedes far into deep space so tightly packed
  // particles stay misty and delicate instead of clipping to white or black ink.
  const distantSoften = 0.42 + 0.58 * smoothstep(0.015, 0.22, cam.andromedaScaleRatio);
  // At very distant scales, soften dust absorption slightly so Andromeda stays
  // a recognizable luminous smudge rather than turning dark.
  const distantDustTaper = smoothstep(0.04, 0.28, cam.andromedaScaleRatio);

  let count = 0;
  let soft = 0;
  let emissive = 0;
  let mwCloudsWritten = false;
  let mwStarsWritten = false;

  for (const particle of particles) {
    const sprite = spriteFor(particle);

    // Insert Milky Way layers at the exact band boundaries so the renderer's
    // three-pass draw (soft glow -> sharp stars -> absorbing dust) shares the
    // same lighting and dust-absorption physics across both galaxies.
    if (milkyWay && !mwCloudsWritten && sprite !== SPRITE.cloud) {
      count = writeMilkyWayGroup(milkyWay.clouds, SPRITE.cloud, state, cam, out, count, random);
      soft = count;
      mwCloudsWritten = true;
    }
    if (milkyWay && !mwStarsWritten && sprite === SPRITE.dustLane) {
      count = writeMilkyWayGroup(milkyWay.stars, SPRITE.star, state, cam, out, count, random);
      emissive = count;
      mwStarsWritten = true;
    }

    // Cheap test first: most dust and young stars are dark at any moment.
    const wave = waveFactor(particle, time);
    if (particle.brightness * wave < MIN_ALPHA) continue;

    const point = projectParticle(particle, state, cam);
    const isStar = sprite === SPRITE.star || sprite === SPRITE.armStar || sprite === SPRITE.nucleus;
    const isGasOrDust = sprite === SPRITE.cloud || sprite === SPRITE.dustLane;

    let size = particle.size * point.scale;
    const scaleForAlpha =
      particle.kind === 'background'
        ? Math.min(1, point.scale) * (point.alphaScale ?? 1)
        : Math.min(1, point.scale * preserveAndromedaBrightness) * distantSoften;
    let alpha = particle.brightness * wave * scaleForAlpha;
    let halo = 0;

    const [baseR, baseG, baseB] = particle.color;
    let color: Rgb = [baseR / 255, baseG / 255, baseB / 255];

    if (sprite === SPRITE.gas) {
      // The central gas breathes: size, hue and opacity drift slowly.
      size *= 1.5 + Math.sin(time * 0.0001 + particle.x * 0.01) * 0.3;
      const shift = Math.sin(time * 0.00005 + particle.y * 0.01) * 0.1;
      color = [clamp01(color[0] + shift), clamp01(color[1] + shift * 0.5), clamp01(color[2] + shift * 0.8)];
      alpha *= 0.8 + 0.2 * Math.sin(time * 0.00008 + particle.x * 0.005 + particle.y * 0.003);
    }
    if (sprite === SPRITE.dustLane) {
      alpha *= dustLaneVisibility(point.depth) * (0.28 + 0.72 * distantDustTaper);
    }
    if (light && isGasOrDust) {
      // A faint wash: ink pools far more visibly than light adds up.
      color = sprite === SPRITE.dustLane ? LIGHT_MODE_DUST_INK : LIGHT_MODE_GAS_INK;
      alpha *= sprite === SPRITE.dustLane ? 0.6 : 0.35;
    } else if (light) {
      color = toLightMode(particle.color, color, random);
      alpha = Math.min(1.0, alpha * 2.0);
    }

    if (sprite === SPRITE.gas || sprite === SPRITE.dust) size *= SOFT_SPRITE_SCALE;
    if (sprite === SPRITE.cloud && cam.andromedaScaleRatio < 0.4) {
      // Keep distant Andromeda's glow velvety instead of aliasing to 1px dots.
      size = Math.max(2.4, size);
    }
    size = Math.max(1.0, size);
    if (isStar) {
      // The sprite holds the halo; the core keeps the star's own size.
      halo = STAR_HALO.min + STAR_HALO.perBrightness * clamp01(alpha);
      size *= halo;
    }
    if (!isOnScreen(point, size / 2, width, height)) continue;

    const offset = count * FLOATS_PER_VERTEX;
    out[offset] = point.x;
    out[offset + 1] = point.y;
    out[offset + 2] = size;
    out[offset + 3] = color[0];
    out[offset + 4] = color[1];
    out[offset + 5] = color[2];
    out[offset + 6] = alpha;
    out[offset + 7] = sprite;
    out[offset + 8] = halo;
    count++;
    // Particles list all soft gas first, so it forms a prefix.
    if (sprite === SPRITE.cloud && soft === count - 1) soft = count;
    if (sprite !== SPRITE.dustLane) emissive = count;
  }

  if (milkyWay) {
    if (!mwCloudsWritten) {
      count = writeMilkyWayGroup(milkyWay.clouds, SPRITE.cloud, state, cam, out, count, random);
      soft = count;
    }
    if (!mwStarsWritten) {
      count = writeMilkyWayGroup(milkyWay.stars, SPRITE.star, state, cam, out, count, random);
      emissive = count;
    }
    count = writeMilkyWayGroup(milkyWay.dustLanes, SPRITE.dustLane, state, cam, out, count, random);
  }

  return { total: count, soft, emissive };
}

