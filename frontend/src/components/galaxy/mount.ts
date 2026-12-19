import { ANIMATION, layoutForWidth, MAX_PIXEL_RATIO, POINTER_TILT, type ThemeMode } from './config';
import { FLOATS_PER_VERTEX, writeFrame, type FrameState } from './frame';
import { clamp01, evaluateJourney, JOURNEY } from './journey';
import { generateMilkyWay } from './milkyway';
import { generateParticles } from './particles';
import type { Random } from './random';
import { GalaxyRenderer } from './renderer';

/** Initial Earth longitude offset (radians) framing the Americas, Atlantic & Europe. */
const INITIAL_EARTH_SPIN = 1.65;
/** Earth axial rotation speed in radians per unit of simulation time. */
const EARTH_SPIN_SPEED = 0.000018;

export interface GalaxyOptions {
  theme?: ThemeMode;
  /** Enables the scroll-driven journey from Andromeda through the Milky Way to Earth. */
  journey?: boolean;
  /** Random source for the particle layout and light-mode shimmer. Defaults to `Math.random`. */
  random?: Random;
}

export interface GalaxyHandle {
  setTheme(theme: ThemeMode): void;
  setJourney(enabled: boolean): void;
  /** Stops the animation, removes listeners and frees GPU resources. */
  destroy(): void;
}

function readScrollProgress(): number {
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  if (maxScroll <= 1) return 0;
  return clamp01(window.scrollY / maxScroll);
}

/**
 * Starts the galaxy animation on `canvas`, sized to the window. It follows
 * window resizes, tilts slightly toward the mouse, and when `journey` is
 * enabled drives the backward pull from Andromeda through the Milky Way to
 * Earth as the user scrolls down the homepage. Framework-agnostic; see
 * `SpiralGalaxy` for the React wrapper.
 */
export function mountGalaxy(canvas: HTMLCanvasElement, options: GalaxyOptions = {}): GalaxyHandle {
  const random = options.random ?? Math.random;
  const particles = generateParticles(random);
  const milkyWay = generateMilkyWay(random);
  const maxVertices = particles.length + milkyWay.totalCount;
  const vertices = new Float32Array(maxVertices * FLOATS_PER_VERTEX);

  let renderer = GalaxyRenderer.create(canvas, maxVertices);
  let frameId: number | null = null;
  let lastFrameAt: number | null = null;
  let pixelRatio = 1;
  let journeyEnabled = options.journey ?? false;
  let targetScroll = journeyEnabled ? readScrollProgress() : 0;
  const reducedMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const targetTilt = { pitch: 0, yaw: 0 };
  const state: FrameState = {
    time: 0,
    pitch: 0,
    yaw: 0,
    layout: layoutForWidth(window.innerWidth),
    width: 0,
    height: 0,
    theme: options.theme ?? 'dark',
    scroll: targetScroll,
  };

  const syncScrollTarget = () => {
    targetScroll = journeyEnabled ? readScrollProgress() : 0;
  };

  const resize = () => {
    // Render at device resolution so star cores stay crisp; layout stays in CSS px.
    pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    state.width = window.innerWidth;
    state.height = window.innerHeight;
    state.layout = layoutForWidth(window.innerWidth);
    canvas.width = Math.round(state.width * pixelRatio);
    canvas.height = Math.round(state.height * pixelRatio);
    syncScrollTarget();
  };

  const onMouseMove = (event: MouseEvent) => {
    // -1…1 from the centre of the viewport.
    const nx = (event.clientX - window.innerWidth / 2) / (window.innerWidth / 2);
    const ny = (event.clientY - window.innerHeight / 2) / (window.innerHeight / 2);
    targetTilt.pitch = ny * POINTER_TILT.maxAngle;
    targetTilt.yaw = nx * POINTER_TILT.maxAngle;
  };

  const onMouseLeave = () => {
    targetTilt.pitch = 0;
    targetTilt.yaw = 0;
  };

  const frame = (now: number) => {
    if (!renderer) return;
    const dtMs = Math.min(100, now - (lastFrameAt ?? now));
    state.time += dtMs * ANIMATION.timePerMs;
    lastFrameAt = now;
    state.pitch += (targetTilt.pitch - state.pitch) * POINTER_TILT.easing;
    state.yaw += (targetTilt.yaw - state.yaw) * POINTER_TILT.easing;

    // Re-read scroll each frame so async content height changes stay in sync.
    syncScrollTarget();
    const currentScroll = state.scroll ?? 0;
    if (reducedMotion || dtMs <= 0) {
      state.scroll = targetScroll;
    } else {
      const alpha = 1 - Math.exp(-(dtMs / 1000) * JOURNEY.scrollDamping);
      const next = currentScroll + (targetScroll - currentScroll) * alpha;
      state.scroll = Math.abs(targetScroll - next) < 0.0002 ? targetScroll : next;
    }

    const cam = evaluateJourney(state.scroll, state.width, state.height, state.layout);
    const counts = writeFrame(particles, state, vertices, random, milkyWay);
    renderer.draw(vertices, counts, {
      theme: state.theme,
      cssWidth: state.width,
      cssHeight: state.height,
      pixelRatio,
      celestial: {
        time: state.time,
        pitch: state.pitch,
        yaw: state.yaw,
        sunX: cam.sunX,
        sunY: cam.sunY,
        sunRadius: cam.sunRadius,
        sunAlpha: cam.sunAlpha,
        sunDirection: cam.sunDirection,
        earthX: cam.earthX,
        earthY: cam.earthY,
        earthRadius: cam.earthRadius,
        earthAlpha: cam.earthAlpha,
        earthSpin: INITIAL_EARTH_SPIN + state.time * EARTH_SPIN_SPEED,
      },
    });
    frameId = requestAnimationFrame(frame);
  };

  const start = () => {
    if (renderer && frameId === null) frameId = requestAnimationFrame(frame);
  };

  const stop = () => {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    // Resume without a jump in time.
    lastFrameAt = null;
  };

  const onContextLost = (event: Event) => {
    event.preventDefault(); // allows the browser to restore the context
    stop();
    renderer = null;
  };

  const onContextRestored = () => {
    renderer = GalaxyRenderer.create(canvas, maxVertices);
    start();
  };

  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('scroll', syncScrollTarget, { passive: true });
  window.addEventListener('mousemove', onMouseMove);
  document.documentElement.addEventListener('mouseleave', onMouseLeave);
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);
  start();

  return {
    setTheme(theme) {
      state.theme = theme;
    },
    setJourney(enabled) {
      journeyEnabled = enabled;
      syncScrollTarget();
      if (!enabled) state.scroll = 0;
    },
    destroy() {
      stop();
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', syncScrollTarget);
      window.removeEventListener('mousemove', onMouseMove);
      document.documentElement.removeEventListener('mouseleave', onMouseLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      renderer?.dispose();
      renderer = null;
    },
  };
}

