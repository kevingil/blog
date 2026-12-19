import { SATURATION } from './config';
import { SPRITE } from './frame';

const SPRITE_DEFINES = Object.entries(SPRITE)
  .map(([name, value]) => `#define SPRITE_${name.toUpperCase()} ${value.toFixed(1)}`)
  .join('\n');

/** Positions and sizes arrive in CSS pixels (origin top-left). */
export const VERTEX_SHADER = /* glsl */ `
  attribute vec2 a_position;
  attribute float a_size;
  attribute vec3 a_color;
  attribute float a_alpha;
  attribute float a_kind;
  attribute float a_halo;

  uniform vec2 u_resolution;
  uniform float u_pixelRatio;
  uniform float u_maxPointSize;

  varying vec3 v_color;
  varying float v_alpha;
  varying float v_kind;
  varying float v_halo;

  void main() {
    vec2 clip = (a_position / u_resolution) * 2.0 - 1.0;
    gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
    gl_PointSize = min(a_size * u_pixelRatio, u_maxPointSize);
    v_color = a_color;
    v_alpha = a_alpha;
    v_kind = a_kind;
    v_halo = a_halo;
  }
`;

/**
 * Draws each point sprite according to its kind. Every profile fades to zero
 * before the sprite's edge, so nothing shows as a hard disc.
 * - Stars: a point-spread function, a soft core (white-hot in dark mode)
 *   inside a faint halo.
 * - Gas, dust, clouds and dust lanes: soft glows of different widths. Volume
 *   comes from where the sprites sit in 3D, not from any texture.
 */
export const FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  ${SPRITE_DEFINES}
  #define SATURATION ${SATURATION.toFixed(3)}

  uniform float u_light;
  // 1 when drawing into a layer that is composited with premultiplied alpha.
  uniform float u_premultiply;

  varying vec3 v_color;
  varying float v_alpha;
  varying float v_kind;
  varying float v_halo;

  const vec3 WARM = vec3(1.0, 0.85, 0.3);
  // Dust blocks blue light more than red, so lanes look reddish-brown.
  const vec3 DUST_ABSORPTION = vec3(0.55, 0.75, 0.95);
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

  bool isSprite(float kind) {
    return abs(v_kind - kind) < 0.5;
  }

  vec4 star(float dist) {
    // x is 1 at the edge of the core; the sprite extends to x = halo.
    float x = dist * 2.0 * v_halo;
    float core = exp(-x * x * 0.7);
    float glow = pow(1.0 + x * x * 0.5, -1.4);
    float fade = 1.0 - smoothstep(v_halo * 0.35, v_halo, x);

    vec3 color = v_color;
    if (isSprite(SPRITE_ARMSTAR)) color = mix(color, WARM, 0.25 * glow);
    if (isSprite(SPRITE_NUCLEUS)) color = mix(color, WARM, 0.4 * glow);
    // Bright cores saturate to white, leaving the colour in the halo.
    if (u_light < 0.5) color = mix(color, vec3(1.0), core * 0.3);
    return vec4(color, v_alpha * (core * 0.8 + glow * 0.55) * fade);
  }

  // Gaussian glows: brightest at the centre and falling off continuously, so
  // no sprite has a flat top or a visible rim (which reads as a bokeh disc).
  vec4 glow(float dist, float peak) {
    return vec4(v_color, v_alpha * peak * exp(-dist * dist * 13.0));
  }

  void main() {
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;

    vec4 color;
    if (isSprite(SPRITE_DUSTLANE)) {
      color = glow(dist, 1.0);
      if (u_light < 0.5) {
        // The absorbing pass multiplies what is behind by (1 - rgb).
        gl_FragColor = vec4(DUST_ABSORPTION * color.a, color.a);
        return;
      }
    } else if (isSprite(SPRITE_CLOUD)) {
      color = glow(dist, 1.0);
    } else if (isSprite(SPRITE_GAS)) {
      color = glow(dist, 1.4);
    } else if (isSprite(SPRITE_DUST)) {
      color = glow(dist, 2.0);
    } else {
      color = star(dist);
    }
    if (color.a < 0.002) discard;

    if (u_light < 0.5) {
      color.rgb = mix(vec3(dot(color.rgb, LUMA)), color.rgb, SATURATION);
    }
    gl_FragColor = u_premultiply > 0.5 ? vec4(color.rgb * color.a, color.a) : color;
  }
`;

/** Draws a full-screen triangle that samples an offscreen layer. */
export const COMPOSITE_VERTEX_SHADER = /* glsl */ `
  attribute vec2 a_corner;
  varying vec2 v_uv;

  void main() {
    v_uv = a_corner * 0.5 + 0.5;
    gl_Position = vec4(a_corner, 0.0, 1.0);
  }
`;

export const COMPOSITE_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;
  uniform sampler2D u_layer;
  varying vec2 v_uv;

  void main() {
    gl_FragColor = texture2D(u_layer, v_uv);
  }
`;

/**
 * Full-screen analytic pass for the final leg of the cosmic journey:
 * 1. The distant Sun gleaming in the upper background (photosphere, corona,
 *    subtle diffraction spikes).
 * 2. Earth's upper hemisphere rising to become the footer backdrop, with an
 *    exact analytic sphere, NASA Blue Marble surface texture (plus procedural
 *    fallback), drifting 3D cloud bands, ocean specular glint, warm twilight
 *    terminator, night-side city lights, and Rayleigh/Mie atmospheric rim.
 *
 * Output is premultiplied RGBA blended with (ONE, ONE_MINUS_SRC_ALPHA) so
 * Earth's opaque disc cleanly occludes stars and the Sun behind it while the
 * outer atmosphere halo and Sun corona glow seamlessly over space.
 */
export const CELESTIAL_FRAGMENT_SHADER = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif

  uniform vec2 u_resolution;
  uniform float u_light;
  uniform float u_time;
  uniform vec2 u_tilt;

  uniform vec2 u_sunPos;
  uniform float u_sunRadius;
  uniform float u_sunAlpha;
  uniform vec3 u_sunDir;

  uniform vec2 u_earthCenter;
  uniform float u_earthRadius;
  uniform float u_earthAlpha;
  uniform float u_earthSpin;
  uniform sampler2D u_earthMap;
  uniform float u_hasEarthMap;

  varying vec2 v_uv;

  const float PI = 3.14159265359;
  const float TWO_PI = 6.28318530718;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);

    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);

    float nxy0 = mix(nx00, nx10, u.y);
    float nxy1 = mix(nx01, nx11, u.y);
    return mix(nxy0, nxy1, u.z);
  }

  float fbm3(vec3 p) {
    float value = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      value += amp * noise3(p);
      p = p * 2.04 + vec3(13.1, 7.7, 5.3);
      amp *= 0.5;
    }
    return value;
  }

  vec3 rotX(vec3 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
  }

  vec3 rotY(vec3 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
  }

  vec3 rotZ(vec3 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(v.x * c - v.y * s, v.x * s + v.y * c, v.z);
  }

  vec4 renderSun(vec2 fragCss) {
    if (u_sunAlpha <= 0.001) return vec4(0.0);
    vec2 delta = fragCss - u_sunPos;
    float d = length(delta);
    float r = max(1.5, u_sunRadius);

    // Limb-darkened photosphere core + layered coronal falloff.
    float core = smoothstep(r * 1.25, r * 0.62, d);
    float innerHalo = exp(-d / (r * 2.4));
    float corona = 1.0 / (1.0 + pow(d / (r * 5.2), 1.85));
    float wideBloom = exp(-d / (r * 22.0)) * 0.22;

    // Subtle 4-ray astronomical diffraction spikes tilted slightly off axis.
    float ca = cos(0.32);
    float sa = sin(0.32);
    vec2 rot = vec2(delta.x * ca - delta.y * sa, delta.x * sa + delta.y * ca);
    float spikeA = exp(-abs(rot.y) / (r * 0.34)) * exp(-abs(rot.x) / (r * 13.5));
    float spikeB = exp(-abs(rot.x) / (r * 0.34)) * exp(-abs(rot.y) / (r * 13.5));
    float spikes = (spikeA + spikeB) * 0.24;

    float shimmer = 0.97 + 0.03 * sin(u_time * 0.004);

    if (u_light > 0.5) {
      // Light mode: crisp warm-gold distant sun with delicate diffraction rays on pale paper.
      vec3 sunInk = mix(vec3(0.82, 0.52, 0.16), vec3(0.96, 0.78, 0.36), clamp(core + innerHalo * 0.5, 0.0, 1.0));
      float a = clamp((core * 0.92 + innerHalo * 0.28 + corona * 0.1 + spikes * 0.42) * u_sunAlpha, 0.0, 0.92);
      return vec4(sunInk * a, a);
    }

    vec3 col =
      vec3(1.0, 0.99, 0.94) * (core * 1.15 + innerHalo * 0.45) +
      vec3(1.0, 0.84, 0.56) * (innerHalo * 0.48 + corona * 0.42 + spikes * 0.7) +
      vec3(0.94, 0.62, 0.32) * wideBloom;
    return vec4(col * u_sunAlpha * shimmer, 0.0);
  }

  vec4 renderEarth(vec2 fragCss) {
    if (u_earthAlpha <= 0.001 || u_earthRadius <= 1.0) return vec4(0.0);

    // View-space coordinates relative to Earth centre (+X right, +Y up).
    vec2 rel = vec2(fragCss.x - u_earthCenter.x, u_earthCenter.y - fragCss.y) / u_earthRadius;
    float r2 = dot(rel, rel);
    float maxHaloR = 1.0 + 135.0 / u_earthRadius;
    if (r2 > maxHaloR * maxHaloR) return vec4(0.0);

    float r = sqrt(r2);
    vec3 sunDir = normalize(u_sunDir);
    vec3 rimDir = normalize(vec3(rel, 0.14));
    float sunAlign = dot(rimDir, sunDir);
    float sunLitRim = smoothstep(-0.25, 0.72, sunAlign);

    // Outer Rayleigh & Mie atmospheric halo expressed in CSS pixels so the
    // horizon glow stays razor-crisp regardless of Earth's wide planetary radius.
    float altPx = max(0.0, (r - 1.0) * u_earthRadius);
    float outerFade = smoothstep(130.0, 0.0, altPx);
    float atmoDensity = (exp(-altPx / 16.0) * 0.95 + exp(-altPx / 52.0) * 0.28) * outerFade;
    float haloStrength = atmoDensity * mix(0.26, 1.18, sunLitRim);

    vec3 haloColorDark = mix(vec3(0.14, 0.34, 0.74), vec3(0.46, 0.78, 1.0), sunLitRim);
    // Warm forward-scattered sunrise kiss right along the sunward limb.
    float sunriseKiss = pow(clamp(sunAlign, 0.0, 1.0), 3.6) * exp(-altPx / 12.0);
    haloColorDark += vec3(0.96, 0.82, 0.60) * sunriseKiss * 0.42;

    if (r >= 1.0) {
      if (u_light > 0.5) {
        float a = clamp(haloStrength * 0.34 * u_earthAlpha, 0.0, 0.5);
        vec3 col = mix(vec3(0.38, 0.55, 0.78), vec3(0.58, 0.76, 0.95), sunLitRim);
        return vec4(col * a, a);
      }
      return vec4(haloColorDark * haloStrength * 0.82 * u_earthAlpha, 0.0);
    }

    // Solid sphere hit: analytic normal with silky anti-aliased limb.
    float z = sqrt(max(0.0, 1.0 - r2));
    vec3 nView = vec3(rel.x, rel.y, z);
    float aaWidth = max(0.0012, 1.65 / u_earthRadius);
    float edgeAA = smoothstep(1.0, 1.0 - aaWidth, r);

    // Rotate into planet-fixed space: tilt forward so mid-latitude continents,
    // oceans and weather bands sweep across the wide upper horizon.
    vec3 nPlanet = nView;
    nPlanet = rotX(nPlanet, 0.58 + u_tilt.y * 0.4);
    nPlanet = rotZ(nPlanet, -0.18);
    nPlanet = rotY(nPlanet, -u_earthSpin - u_tilt.x * 0.4);

    // Equirectangular UV matching /globe/earth-satellite-2k.jpg (North Pole at v=0).
    float u = fract(atan(nPlanet.x, nPlanet.z) / TWO_PI + 0.5);
    float v = clamp(0.5 - asin(clamp(nPlanet.y, -1.0, 1.0)) / PI, 0.001, 0.999);

    vec3 albedo;
    float landMask;
    float iceMask;

    if (u_hasEarthMap > 0.5) {
      vec3 tex = texture2D(u_earthMap, vec2(u, v)).rgb;
      float lum = dot(tex, vec3(0.299, 0.587, 0.114));
      // Blue Marble: oceans are blue-dominant, land is warmer, ice is bright white.
      landMask = smoothstep(-0.025, 0.055, tex.r - tex.b);
      iceMask = smoothstep(0.62, 0.84, lum) * smoothstep(0.45, 0.75, abs(nPlanet.y) + lum * 0.25);
      landMask = max(landMask, iceMask);

      float seaDepth = clamp(tex.b * 2.1, 0.0, 1.0);
      vec3 ocean = mix(vec3(0.025, 0.065, 0.145), vec3(0.055, 0.165, 0.30), seaDepth);
      // Slightly muted natural landmass so Earth shares Andromeda's filmic palette.
      vec3 mutedLand = mix(vec3(lum), tex, 0.62) * vec3(0.92, 0.94, 0.96);
      vec3 landCol = mix(mutedLand * 0.85 + vec3(0.04, 0.05, 0.04), vec3(0.76, 0.82, 0.88), iceMask);
      albedo = mix(ocean, landCol, landMask);
    } else {
      // Procedural FBM Earth fallback while the satellite texture loads.
      float cont = fbm3(nPlanet * 2.6 + vec3(1.7, 0.4, -2.1));
      landMask = smoothstep(0.49, 0.56, cont);
      iceMask = smoothstep(0.78, 0.9, abs(nPlanet.y) + (cont - 0.5) * 0.15);
      vec3 ocean = mix(vec3(0.03, 0.075, 0.16), vec3(0.06, 0.17, 0.31), smoothstep(0.25, 0.5, cont));
      vec3 landCol = mix(vec3(0.18, 0.26, 0.19), vec3(0.42, 0.38, 0.30), smoothstep(0.54, 0.75, cont));
      landCol = mix(landCol, vec3(0.76, 0.82, 0.88), iceMask);
      albedo = mix(ocean, landCol, max(landMask, iceMask));
    }

    // Drifting multi-layer procedural clouds (domain-warped 3D FBM, zero polar seam).
    vec3 cloudPos = rotY(nPlanet, -u_earthSpin * 0.22);
    float warp = fbm3(cloudPos * 3.1 + vec3(4.2, -1.9, 2.7));
    float cloudNoise = fbm3(cloudPos * 4.8 + vec3(warp * 1.45, -warp * 0.8, warp * 1.1));
    float clouds = smoothstep(0.51, 0.76, cloudNoise) * 0.72;

    // Illumination from the distant Sun behind & above-right of Earth.
    float ndotl = dot(nView, sunDir);
    float day = smoothstep(-0.14, 0.24, ndotl);
    float diffuse = max(0.0, ndotl);
    // Warm golden twilight belt along the day-night terminator.
    float terminator = exp(-pow((ndotl + 0.02) / 0.13, 2.0));

    // Ocean specular sun glint on sunlit water peeking between clouds.
    vec3 viewDir = vec3(0.0, 0.0, 1.0);
    vec3 halfVec = normalize(sunDir + viewDir);
    float spec = pow(max(dot(nView, halfVec), 0.0), 40.0) * (1.0 - landMask) * (1.0 - clouds) * day;

    // Surface Rayleigh Fresnel scattering (strongest right along the curved horizon).
    float depthPx = (1.0 - r) * u_earthRadius;
    float fresnel = pow(1.0 - z, 3.3) * smoothstep(260.0, 0.0, depthPx) + exp(-depthPx / 26.0) * 0.35;

    if (u_light > 0.5) {
      // Light mode: luminous pearl & pale ice-blue celestial globe so dark footer copy reads effortlessly.
      vec3 paleSea = vec3(0.925, 0.948, 0.982);
      vec3 paleLand = mix(vec3(0.845, 0.88, 0.925), vec3(0.955, 0.97, 0.988), iceMask);
      vec3 surf = mix(paleSea, paleLand, landMask);
      surf = mix(surf, vec3(0.99, 0.995, 1.0), clouds * 0.72);
      // Gentle terminator & directional highlight without darkening behind black text.
      surf *= mix(0.94, 1.01, day);
      surf += vec3(0.98, 0.86, 0.68) * terminator * 0.06;
      surf = mix(surf, vec3(0.75, 0.86, 0.97), clamp(fresnel * 0.58, 0.0, 0.68));
      float lightHaloA = clamp(haloStrength * 0.34 * u_earthAlpha, 0.0, 0.5);
      vec3 lightHaloCol = mix(vec3(0.38, 0.55, 0.78), vec3(0.58, 0.76, 0.95), sunLitRim);
      float alpha = edgeAA * u_earthAlpha + lightHaloA * (1.0 - edgeAA);
      vec3 rgb = surf * (edgeAA * u_earthAlpha) + lightHaloCol * lightHaloA * (1.0 - edgeAA);
      return vec4(rgb, alpha);
    }

    // Dark mode: rich orbital photography grading.
    vec3 surfaceColor = mix(albedo, vec3(0.86, 0.90, 0.95), clouds);
    // Subtle earthshine on night side, crisp sunlit detail on day side.
    float lighting = mix(0.055, 0.95, day) * (0.28 + 0.72 * smoothstep(-0.08, 0.75, diffuse));
    vec3 lit = surfaceColor * lighting;
    // Ocean glint & terminator sunrise glow.
    lit += vec3(0.96, 0.86, 0.70) * spec * 0.45;
    lit += vec3(0.96, 0.56, 0.28) * terminator * (0.15 + clouds * 0.25);

    // Gentle readability gradient deeper inside the horizon where footer copy sits,
    // keeping the curved horizon, sunlit crescent, and upper continents vivid.
    float footerCalm = smoothstep(32.0, 210.0, depthPx);
    lit *= mix(1.0, 0.46, footerCalm);

    // Fine pinpoint warm-gold orbital city lights on night-side continents
    // (high-frequency metropolitan clusters & pinpoint sparks, veiled by clouds).
    float night = smoothstep(0.08, -0.14, ndotl);
    float urbanRegion = smoothstep(0.49, 0.64, fbm3(nPlanet * 14.0 + vec3(2.3, -4.1, 6.7)));
    float urbanWeb = smoothstep(0.64, 0.84, noise3(nPlanet * 96.0 + vec3(1.1, 3.7, -2.4)));
    float urbanSpark = smoothstep(0.72, 0.9, noise3(nPlanet * 210.0));
    float cities =
      landMask * (1.0 - iceMask) * night * (1.0 - clouds * 0.7) * urbanRegion * (urbanWeb * 0.35 + urbanSpark * 1.1);
    lit += vec3(1.0, 0.79, 0.46) * cities * 0.52;

    // Luminous cerulean atmospheric limb in-scattering.
    vec3 limbCol = mix(vec3(0.14, 0.34, 0.76), vec3(0.46, 0.78, 1.0), sunLitRim);
    lit += limbCol * clamp(fresnel, 0.0, 1.2) * mix(0.32, 0.92, sunLitRim);
    lit += vec3(0.98, 0.85, 0.66) * sunriseKiss * clamp(fresnel, 0.0, 1.0) * 0.4;

    float alpha = edgeAA * u_earthAlpha;
    // Blend inner surface with a whisper of the outer halo right along the anti-aliased edge.
    vec3 finalRgb = lit * alpha + haloColorDark * (1.0 - edgeAA) * haloStrength * 0.82 * u_earthAlpha;
    return vec4(finalRgb, alpha);
  }

  void main() {
    vec2 fragCss = vec2(v_uv.x * u_resolution.x, (1.0 - v_uv.y) * u_resolution.y);
    vec4 sun = renderSun(fragCss);
    vec4 earth = renderEarth(fragCss);

    // Composite Earth over the distant Sun (premultiplied): Earth's opaque disc
    // cleanly occludes the Sun if they overlap, while glows combine smoothly.
    vec3 rgb = earth.rgb + sun.rgb * (1.0 - earth.a);
    float a = earth.a + sun.a * (1.0 - earth.a);
    if (a < 0.001 && dot(rgb, rgb) < 0.00001) discard;
    gl_FragColor = vec4(rgb, a);
  }
`;

