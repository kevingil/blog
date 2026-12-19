/**
 * Scroll-driven camera for the public galaxy. Progress 0 is the current
 * Andromeda view; 1 is the footer, with Earth filling the lower half of
 * the sky and the Sun far behind it.
 *
 * The beats overlap so the pull-back, the arrival in the Milky Way, and
 * the descent to Earth read as one continuous move.
 */

export const JOURNEY = {
  /** Andromeda holds still for a short scroll so the opening view stays put. */
  zoomOutStart: 0.03,
  zoomOutEnd: 0.32,
  /** The Milky Way is already a distant spiral before we fly into it. */
  milkyWayStart: 0.26,
  milkyWayEnd: 0.58,
  earthStart: 0.62,
  earthEnd: 1,
  /** Andromeda's remaining scale once the camera has pulled far away. */
  distantScale: 0.048,
  /** How far the Milky Way camera sits from the galactic centre, outside the disk. */
  milkyWayFar: 9800,
} as const;

export interface Journey {
  /** 0 at the top of the page, 1 at the footer. */
  scroll: number;
  /** 0 at the opening Andromeda view, 1 once the camera is far away. */
  zoomOut: number;
  /** 0 before the Milky Way appears, 1 once the camera is inside it. */
  milkyWay: number;
  /** 0 until Earth begins to rise, 1 when half the globe fills the footer. */
  earth: number;
}

export interface ScreenBody {
  x: number;
  y: number;
  radius: number;
  visible: number;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** Hermite ease so each beat starts and ends without a jump in speed. */
export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Maps window scroll onto 0–1. A page that does not scroll stays at the opening view. */
export function scrollProgress(scrollY: number, scrollHeight: number, innerHeight: number): number {
  const range = scrollHeight - innerHeight;
  if (range <= 1) return 0;
  return clamp01(scrollY / range);
}

export function journeyAt(scroll: number): Journey {
  const t = clamp01(scroll);
  return {
    scroll: t,
    zoomOut: smoothstep(JOURNEY.zoomOutStart, JOURNEY.zoomOutEnd, t),
    milkyWay: smoothstep(JOURNEY.milkyWayStart, JOURNEY.milkyWayEnd, t),
    earth: smoothstep(JOURNEY.earthStart, JOURNEY.earthEnd, t),
  };
}

/**
 * Earth sits with its centre on the bottom edge, so a disk of radius ≈ half
 * the viewport shows as a hemisphere. It rises from below as `earth` grows.
 */
export function   earthBody(journey: Journey, width: number, height: number): ScreenBody {
  const radius = height * 0.5;
  const hiddenY = height + radius * 1.2;
  const shownY = height;
  return {
    x: width * 0.5,
    y: mix(hiddenY, shownY, journey.earth),
    radius,
    visible: journey.earth,
  };
}

/** The Sun is a small disk, far away, high in the sky opposite the footer. */
export function sunBody(journey: Journey, width: number, height: number): ScreenBody {
  const radius = Math.max(9, Math.min(width, height) * 0.014);
  return {
    x: width * 0.76,
    y: height * 0.17,
    radius,
    visible: journey.earth,
  };
}

/** Andromeda's layout after the camera has pulled back, still facing the galaxy. */
export function pulledLayout(
  zoom: number,
  offsetX: number,
  offsetY: number,
  height: number,
  zoomOut: number,
): { zoom: number; offsetX: number; offsetY: number } {
  return {
    zoom: zoom * mix(1, JOURNEY.distantScale, zoomOut),
    offsetX: mix(offsetX, 0, zoomOut),
    offsetY: mix(offsetY, height * 0.27, zoomOut),
  };
}
