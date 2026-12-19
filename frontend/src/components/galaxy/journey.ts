import type { GalaxyLayout } from './config';

/**
 * Scroll-driven cosmic camera choreography (`progress` in [0, 1]).
 *
 * The camera faces Andromeda (M31) the entire way while pulling continuously
 * backwards across 2.5 million light-years:
 *   0.00 -> 0.32  Leave Andromeda and cross intergalactic space.
 *   0.22 -> 0.78  Back through the Milky Way's outer halo and spiral arms.
 *   0.62 -> 1.00  Enter the Solar System; the distant Sun appears and Earth's
 *                 upper hemisphere rises to frame the footer.
 */
export const JOURNEY = {
  /** Scroll fraction where the unified cosmic pullback gently wakes up. */
  zoomStart: 0.01,
  /** Subtle backward dolly distance through the 3D background star volume across the scroll. */
  fieldStarTravel: 950,
  /** Near plane, initial depth spread, and wrap span for the 3D background star corridor. */
  starVolumeNear: 360,
  starVolumeInitialSpan: 960,
  starVolumeSpan: 1520,
  /** Minimum scale multiplier for Andromeda when viewed from Earth orbit (far, far away). */
  andromedaMinScale: 0.022,
  /** Exponential damping rate (per second) for smooth scroll following. */
  scrollDamping: 7.5,
  /** Camera world-Z range along the Milky Way corridor (looking toward +Z). */
  cameraStartZ: 280,
  cameraEndZ: -1150,
  /** Focal length for projecting 3D Milky Way particles into screen space. */
  milkyWayFocal: 640,
  /** Minimum distance in front of the camera before a particle is clipped. */
  nearClip: 24,
  /** Distance over which particles entering from behind the camera fade in. */
  nearFadeSpan: 110,
  /** Travel-phase range over which the distant Sun orbits into view from off-screen right. */
  sunRevealStart: 0.66,
  sunRevealEnd: 1.0,
  /** Travel-phase range over which Earth rises to become the footer backdrop. */
  earthRevealStart: 0.62,
  earthRevealEnd: 1.0,
} as const;

export interface JourneyCamera {
  /** Clamped scroll progress in [0, 1]. */
  progress: number;
  /** Apparent zoom of Andromeda (equals `layout.zoom` at progress 0). */
  andromedaZoom: number;
  /** Ratio `andromedaZoom / layout.zoom` in [andromedaMinScale, 1]. */
  andromedaScaleRatio: number;
  /** Screen position of Andromeda's nucleus in CSS pixels. */
  andromedaX: number;
  andromedaY: number;
  /** Camera Z coordinate along the backward dolly axis (decreasing as we pull back). */
  cameraZ: number;
  /** Overall visibility [0, 1] of the Milky Way corridor. */
  milkyWayVisibility: number;
  /** Subtle backward 3D dolly distance through the surrounding field stars. */
  fieldStarDollyZ: number;
  /** Distant Sun screen position, core radius, and visibility [0, 1]. */
  sunX: number;
  sunY: number;
  sunRadius: number;
  sunAlpha: number;
  /** Earth sphere center (CSS px), radius (CSS px), and visibility [0, 1]. */
  earthX: number;
  earthY: number;
  earthRadius: number;
  earthAlpha: number;
  /** Unit vector from Earth's centre toward the distant Sun, in view space (+X right, +Y up, +Z toward viewer). */
  sunDirection: readonly [number, number, number];
}

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv * inv;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Computes every camera and celestial placement parameter for a given scroll
 * progress `progress` in [0, 1]. A single unified camera pullback gently wakes
 * up at `JOURNEY.zoomStart`: nearby 3D stars drift subtly ahead with realistic
 * depth parallax while deep stars stay locked with Andromeda as it slowly
 * begins receding and then accelerates through the Milky Way to Earth.
 */
export function evaluateJourney(
  progress: number,
  width: number,
  height: number,
  layout: GalaxyLayout,
): JourneyCamera {
  const p = clamp01(progress);
  const travel = clamp01((p - JOURNEY.zoomStart) / (1 - JOURNEY.zoomStart));

  // Subtle 3D camera dolly through the surrounding starfield, coupled to the
  // same `travel` phase so foreground parallax leads gently without outrunning the galaxy.
  const fieldStarDollyZ = travel <= 0 ? 0 : JOURNEY.fieldStarTravel * Math.pow(travel, 1.65);

  // Accelerating ease-in pullback (`travel^2.35`): starts ultra-subtly alongside
  // deep background stars, then smoothly accelerates into intergalactic space.
  const pull = travel <= 0 ? 0 : Math.pow(travel, 2.35);
  const andromedaScaleRatio = Math.pow(JOURNEY.andromedaMinScale, pull);
  const andromedaZoom = layout.zoom * andromedaScaleRatio;

  // Hold Andromeda centered during the initial calm drift, then sweep it
  // smoothly into the upper-left deep sky balanced opposite the distant Sun.
  const drift = Math.pow(smoothstep(0.08, 0.93, travel), 1.5);
  const heroX = width / 2 + layout.offsetX;
  const heroY = layout.offsetY;
  const targetAndromedaX = width * (width < 640 ? 0.3 : 0.33);
  const targetAndromedaY = Math.min(heroY, Math.max(82, height * 0.17));
  const andromedaX = lerp(heroX, targetAndromedaX, drift);
  const andromedaY = lerp(heroY, targetAndromedaY, drift);

  // Camera backs smoothly along -Z through the Milky Way corridor.
  const camT = Math.pow(smoothstep(0.2, 0.96, travel), 1.4);
  const cameraZ = lerp(JOURNEY.cameraStartZ, JOURNEY.cameraEndZ, camT);
  const milkyWayVisibility = smoothstep(0.25, 0.44, travel);

  // Earth: a wide, sweeping planetary dome spanning the full width of the
  // viewport to form the footer backdrop, with unmistakable orbital curvature.
  const earthT = smoothstep(JOURNEY.earthRevealStart, JOURNEY.earthRevealEnd, travel);
  const earthRise = easeOutCubic(earthT);
  // Chord-sagitta sizing: spans edge-to-edge across the footer while curving
  // ~200-240px downward toward the left and right edges on desktop.
  const finalEarthRadius =
    width < 640
      ? Math.max(width * 0.95, 360)
      : Math.max(width * 0.78, height * 0.92, 920);
  // Subtle perspective growth as Earth rises into the foreground.
  const earthRadius = finalEarthRadius * lerp(0.88, 1.0, earthRise);
  const earthX = width * 0.5;
  // Crest height above the bottom edge of the viewport (frames the entire footer).
  const finalCrestHeight = Math.min(Math.max(330, height * 0.4), height * 0.48, 430);
  const finalEarthY = height - finalCrestHeight + earthRadius;
  // Start just below the bottom of the viewport so the glowing atmosphere rises cleanly in.
  const startEarthY = height + earthRadius + 140;
  const earthY = lerp(startEarthY, finalEarthY, earthRise);
  const earthAlpha = smoothstep(JOURNEY.earthRevealStart, JOURNEY.earthRevealStart + 0.12, travel);

  // Distant Sun: using Earth as the frame of reference, the Sun physically
  // orbits into view along a curved arc from off-screen right instead of
  // fading in out of nowhere, settling into the upper-right sky behind Earth.
  const sunT = smoothstep(JOURNEY.sunRevealStart, JOURNEY.sunRevealEnd, travel);
  const sunOrbit = 1 - Math.pow(1 - sunT, 2.2);
  const finalSunX = width * (width < 640 ? 0.78 : 0.76);
  const finalSunY = Math.max(102, Math.min(height * 0.24, height - finalCrestHeight - 88));
  const startSunX = width + 115;
  const startSunY = finalSunY + Math.min(180, height * 0.28);
  const arcAngle = sunOrbit * (Math.PI * 0.5);
  const sunX = finalSunX + (startSunX - finalSunX) * Math.cos(arcAngle);
  const sunY = finalSunY + (startSunY - finalSunY) * (1 - Math.sin(arcAngle));
  const finalSunRadius = width < 640 ? 4.2 : 5.4;
  const sunRadius = lerp(finalSunRadius * 0.72, finalSunRadius, sunOrbit);
  // Ramp brightness while still off-screen right so the solar disk enters the
  // viewport edge cleanly at full luminance with a gentle sunrise rim glow first.
  const sunAlpha = smoothstep(0, 0.22, sunT);

  // Lighting vector from Earth toward the distant Sun in view space
  // (+X right, +Y up, +Z toward viewer). Rotates smoothly in lockstep with the
  // Sun's orbital entrance so Earth's sunlit crescent and golden terminator
  // sweep naturally across the globe as the Sun glides into place.
  const sx = lerp(0.86, 0.56, sunOrbit);
  const sy = lerp(0.14, 0.34, sunOrbit);
  const sz = lerp(-0.49, -0.76, sunOrbit);
  const invLen = 1 / Math.hypot(sx, sy, sz);
  const sunDirection: readonly [number, number, number] = [sx * invLen, sy * invLen, sz * invLen];

  return {
    progress: p,
    andromedaZoom,
    andromedaScaleRatio,
    andromedaX,
    andromedaY,
    cameraZ,
    milkyWayVisibility,
    fieldStarDollyZ,
    sunX,
    sunY,
    sunRadius,
    sunAlpha,
    earthX,
    earthY,
    earthRadius,
    earthAlpha,
    sunDirection,
  };
}
