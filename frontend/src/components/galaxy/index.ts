/**
 * Animated cosmic backdrop (WebGL, no dependencies).
 *
 * - `SpiralGalaxy`: React component for the public site.
 * - `mountGalaxy`: the same animation on any canvas, without React.
 *
 * Layout: `config` holds every tunable constant; `particles` (with `spiral`
 * and `palette`) builds Andromeda and `milkyway` builds the 3D Milky Way
 * corridor; `journey` drives the scroll camera from Andromeda through the
 * Milky Way to Earth and the distant Sun; `frame` projects particles each
 * frame into a vertex buffer; `renderer` and `shaders` draw them along with
 * Earth and the Sun; `mount` runs the loop. Nothing here imports from the rest
 * of the app.
 */
export { SpiralGalaxy, type SpiralGalaxyProps } from './SpiralGalaxy';
export { mountGalaxy, type GalaxyHandle, type GalaxyOptions } from './mount';
export { evaluateJourney, JOURNEY, type JourneyCamera } from './journey';
export { generateMilkyWay, MILKY_WAY, type MilkyWayParticle, type MilkyWayScene } from './milkyway';
export type { ThemeMode } from './config';
export { seededRandom, type Random } from './random';

