import { useEffect, useRef, useState } from "react";
import { Earth, Minus, Plus } from "lucide-react";

import { cn } from "@/lib/utils";
import * as THREE from "three";

export type GlobeMark = {
  latitude: number;
  longitude: number;
  place: string;
  live: boolean;
};

export type GlobeHop = {
  from: { latitude: number; longitude: number };
  to: { latitude: number; longitude: number };
};

const SIGNAL = 0xf6f1e6;
const FOV = 30;
/** How much empty sky surrounds the whole globe. */
const FIT_MARGIN = 1.18;
/** Nearest the camera gets, in globe radii from the centre. */
const CLOSEST = 1.32;
const SATELLITE_SMALL = "/globe/earth-satellite-2k.jpg";
const SATELLITE_LARGE = "/globe/earth-satellite-8k.jpg";
const FALLBACK_MAP = "/globe/earth-dark.jpg";

type EarthUniforms = {
  map: { value: THREE.Texture | null };
  hasMap: { value: number };
  sun: { value: THREE.Vector3 };
};

/** Where the sun is overhead right now, close enough for a day/night line. */
function subsolarPoint(now: Date) {
  const start = Date.UTC(now.getUTCFullYear(), 0, 0);
  const day = (now.getTime() - start) / 86_400_000;
  const latitude = -23.44 * Math.cos(((2 * Math.PI) / 365) * (day + 10));
  const hours = now.getUTCHours() + now.getUTCMinutes() / 60;
  const longitude = ((((12 - hours) * 15 + 540) % 360) - 180);
  return { latitude, longitude };
}

/**
 * The satellite image, graded to the dashboard: near-black seas, cool grey
 * land, a faint 15-degree graticule, and the night side dimmed along the
 * live terminator.
 */
function earthMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      map: { value: null },
      hasMap: { value: 0 },
      sun: { value: new THREE.Vector3(1, 0, 0) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewNormal;
      void main() {
        vUv = uv;
        vNormal = normalize(normal);
        vViewNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D map;
      uniform float hasMap;
      uniform vec3 sun;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewNormal;

      float gridLine(float value, float step) {
        float cell = abs(fract(value / step - 0.5) - 0.5) * step;
        float width = fwidth(value) * 0.9;
        return 1.0 - smoothstep(0.0, width, cell);
      }

      void main() {
        vec3 source = hasMap > 0.5 ? texture2D(map, vUv).rgb : vec3(0.0);
        float lum = dot(source, vec3(0.299, 0.587, 0.114));
        // Seas are blue-dominant in Blue Marble; land is warmer, ice is bright.
        float land = max(smoothstep(-0.03, 0.05, source.r - source.b), smoothstep(0.5, 0.75, lum));
        float depth = clamp(source.b * 2.2, 0.0, 1.0);
        vec3 sea = mix(vec3(0.02, 0.03, 0.045), vec3(0.05, 0.085, 0.12), depth);
        vec3 ground = mix(vec3(0.34, 0.38, 0.43), vec3(0.86, 0.88, 0.9), smoothstep(0.08, 0.7, lum));
        vec3 color = mix(sea, ground, land);
        // Keep a trace of the real colour so terrain still reads.
        color = mix(color, source, 0.08);

        // Graticule every 15 degrees, a little brighter on the equator.
        float lon = vUv.x * 360.0;
        float lat = vUv.y * 180.0;
        float grid = max(gridLine(lon, 15.0), gridLine(lat, 15.0));
        float equator = 1.0 - smoothstep(0.0, fwidth(lat) * 1.2, abs(lat - 90.0));
        color += vec3(0.55, 0.68, 0.85) * (grid * 0.07 + equator * 0.12);

        // Day and night along the live terminator, with a thin warm edge.
        float sunlit = dot(normalize(vNormal), normalize(sun));
        float day = smoothstep(-0.12, 0.18, sunlit);
        color *= mix(0.42, 1.0, day);
        color += vec3(0.96, 0.82, 0.6) * (1.0 - smoothstep(0.0, 0.07, abs(sunlit))) * 0.05;

        // Cool rim toward the limb.
        float rim = pow(1.0 - max(dot(normalize(vViewNormal), vec3(0.0, 0.0, 1.0)), 0.0), 2.6);
        color += vec3(0.42, 0.6, 0.9) * rim * 0.18;

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** A thin blue rim, brightest at the edge, like the real atmosphere from orbit. */
function atmosphere() {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: `
      varying vec3 vNormal;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vNormal;
      void main() {
        float rim = pow(max(0.0, 0.62 - dot(vNormal, vec3(0.0, 0.0, 1.0))), 3.0);
        gl_FragColor = vec4(0.42, 0.62, 1.0, 1.0) * rim * 0.85;
      }
    `,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(1.08, 64, 64), material);
}

function latLng(lat: number, lng: number, radius: number) {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  );
}

function hopCurve(from: GlobeHop["from"], to: GlobeHop["to"]) {
  const start = latLng(from.latitude, from.longitude, 1.02);
  const end = latLng(to.latitude, to.longitude, 1.02);
  const mid = start.clone().add(end).normalize().multiplyScalar(1.42);
  return new THREE.QuadraticBezierCurve3(start, mid, end);
}

export function ActivityGlobe({
  marks,
  hops,
}: {
  marks: GlobeMark[];
  hops: GlobeHop[];
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef(marks);
  const hopsRef = useRef(hops);
  marksRef.current = marks;
  hopsRef.current = hops;
  const lightsRef = useRef<THREE.Group | null>(null);
  const arcsRef = useRef<THREE.Group | null>(null);
  const sparkRef = useRef<THREE.Mesh | null>(null);
  const zoomRef = useRef<((step: number) => void) | null>(null);
  const curveRef = useRef<THREE.QuadraticBezierCurve3 | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // The drawing buffer is sized in device pixels. The canvas itself has to
    // stay the size of this pane, or a retina screen shows only one corner
    // and the globe sits off to the side.
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 40);
    camera.position.set(0, 0, 4);

    const world = new THREE.Group();
    world.rotation.x = 0.32;
    world.rotation.y = 0.35;
    scene.add(world);

    const surface = earthMaterial();
    const uniforms = surface.uniforms as EarthUniforms;
    world.add(new THREE.Mesh(new THREE.SphereGeometry(1, 128, 128), surface));
    world.add(atmosphere());

    // NASA Blue Marble imagery, served from our own origin and graded in the
    // shader to the dashboard's palette. A small copy paints first; the sharp
    // one follows on screens that can use it. If the imagery is missing, the
    // old outline map stands in.
    const anisotropy = renderer.capabilities.getMaxAnisotropy();
    let disposed = false;
    const adopt = (texture: THREE.Texture) => {
      if (disposed) return texture.dispose();
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = anisotropy;
      uniforms.map.value?.dispose();
      uniforms.map.value = texture;
      uniforms.hasMap.value = 1;
    };
    const loader = new THREE.TextureLoader();
    loader.load(
      SATELLITE_SMALL,
      (texture) => {
        adopt(texture);
        if (window.innerWidth >= 720) loader.load(SATELLITE_LARGE, adopt);
      },
      undefined,
      () => loader.load(FALLBACK_MAP, adopt),
    );

    const placeSun = () => {
      const { latitude, longitude } = subsolarPoint(new Date());
      uniforms.sun.value.copy(latLng(latitude, longitude, 1).normalize());
    };
    placeSun();
    const sunTimer = window.setInterval(placeSun, 60_000);

    const lights = new THREE.Group();
    const arcs = new THREE.Group();
    lightsRef.current = lights;
    arcsRef.current = arcs;
    world.add(arcs);
    world.add(lights);

    const spark = new THREE.Mesh(
      new THREE.SphereGeometry(0.018, 12, 12),
      new THREE.MeshBasicMaterial({ color: SIGNAL }),
    );
    spark.visible = false;
    world.add(spark);
    sparkRef.current = spark;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let width = 0;
    let height = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    // Zoom is a share of the way from the whole globe (0) to close in (1).
    let zoom = 0;
    let shownZoom = 0;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;

    const fitDistance = () => {
      // Distance at which the sphere, plus a margin, fits the shorter side.
      const half = (FOV * Math.PI) / 360;
      const vertical = 1 / Math.sin(half);
      const horizontal = 1 / Math.sin(Math.atan(Math.tan(half) * camera.aspect));
      return Math.max(vertical, horizontal) * FIT_MARGIN;
    };

    const resize = () => {
      const nextWidth = Math.max(mount.clientWidth, 1);
      const nextHeight = Math.max(mount.clientHeight, 1);
      if (nextWidth === width && nextHeight === height) return;
      width = nextWidth;
      height = nextHeight;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };

    const setZoom = (next: number) => {
      zoom = Math.max(0, Math.min(1, next));
    };
    zoomRef.current = (step: number) => setZoom(step === 0 ? 0 : zoom + step);

    const render = () => {
      resize();
      shownZoom += (zoom - shownZoom) * 0.18;
      const far = fitDistance();
      camera.position.z = far - (far - CLOSEST) * shownZoom;
      if (!reduceMotion && !dragging && zoom === 0) world.rotation.y += 0.0007;
      if (!reduceMotion && curveRef.current && sparkRef.current) {
        const travel = (performance.now() % 3200) / 3200;
        sparkRef.current.position.copy(curveRef.current.getPoint(travel));
        sparkRef.current.visible = true;
      }
      if (!reduceMotion) {
        const beat = performance.now() / 1200;
        for (const child of lights.children) {
          if (!child.userData.pulse) continue;
          const material = (child as THREE.Mesh).material;
          if (Array.isArray(material) || !("opacity" in material)) continue;
          const phase = (beat + Number(child.userData.phase ?? 0)) % 1;
          child.scale.setScalar(1 + phase * 3.2);
          material.opacity = 0.55 * (1 - phase);
        }
      }
      renderer.render(scene, camera);
      frame = window.requestAnimationFrame(render);
    };
    render();

    const spread = () => {
      const [a, b] = [...pointers.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    const onPointerDown = (event: PointerEvent) => {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      mount.setPointerCapture(event.pointerId);
      if (pointers.size === 2) {
        pinch = spread();
        dragging = false;
        return;
      }
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        const next = spread();
        if (pinch > 0) setZoom(zoom + (next - pinch) / 300);
        pinch = next;
        return;
      }
      if (!dragging) return;
      // Turn slower when zoomed in so a drag moves the same distance on screen.
      const turn = (camera.position.z - 1) / (fitDistance() - 1);
      world.rotation.y += (event.clientX - lastX) * 0.005 * turn;
      world.rotation.x = Math.max(-1.2, Math.min(1.2, world.rotation.x + (event.clientY - lastY) * 0.005 * turn));
      lastX = event.clientX;
      lastY = event.clientY;
    };
    const onPointerUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      pinch = 0;
      dragging = false;
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const lines = event.deltaMode === 1 ? 16 : 1;
      setZoom(zoom - (event.deltaY * lines) / 1600);
    };
    const onDoubleClick = () => setZoom(zoom > 0.5 ? 0 : zoom + 0.35);

    mount.addEventListener("pointerdown", onPointerDown);
    mount.addEventListener("pointermove", onPointerMove);
    mount.addEventListener("pointerup", onPointerUp);
    mount.addEventListener("pointercancel", onPointerUp);
    mount.addEventListener("wheel", onWheel, { passive: false });
    mount.addEventListener("dblclick", onDoubleClick);

    return () => {
      window.cancelAnimationFrame(frame);
      lightsRef.current = null;
      arcsRef.current = null;
      sparkRef.current = null;
      mount.removeEventListener("pointerdown", onPointerDown);
      mount.removeEventListener("pointermove", onPointerMove);
      mount.removeEventListener("pointerup", onPointerUp);
      mount.removeEventListener("pointercancel", onPointerUp);
      mount.removeEventListener("wheel", onWheel);
      mount.removeEventListener("dblclick", onDoubleClick);
      disposed = true;
      window.clearInterval(sunTimer);
      zoomRef.current = null;
      uniforms.map.value?.dispose();
      surface.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    const lights = lightsRef.current;
    const arcs = arcsRef.current;
    if (!lights || !arcs) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    while (lights.children.length) {
      const child = lights.children[0];
      lights.remove(child);
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    }
    while (arcs.children.length) {
      const child = arcs.children[0];
      arcs.remove(child);
      if (child instanceof THREE.Line) child.geometry.dispose();
    }

    for (const mark of marks) {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(mark.live ? 0.02 : 0.012, 16, 16),
        new THREE.MeshBasicMaterial({ color: SIGNAL }),
      );
      dot.position.copy(latLng(mark.latitude, mark.longitude, 1.03));
      lights.add(dot);
      if (mark.live && !reduceMotion) {
        const ring = new THREE.Mesh(
          new THREE.SphereGeometry(0.03, 18, 18),
          new THREE.MeshBasicMaterial({ color: SIGNAL, transparent: true, opacity: 0.45 }),
        );
        ring.position.copy(dot.position);
        ring.userData.pulse = true;
        ring.userData.phase = Math.random();
        lights.add(ring);
      }
    }

    const arcMaterial = new THREE.LineBasicMaterial({
      color: SIGNAL,
      transparent: true,
      opacity: 0.55,
    });
    hops.forEach((hop, index) => {
      const curve = hopCurve(hop.from, hop.to);
      arcs.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(64)), arcMaterial));
      if (index === hops.length - 1) curveRef.current = curve;
    });
    if (!hops.length) {
      curveRef.current = null;
      if (sparkRef.current) sparkRef.current.visible = false;
    }
  }, [marks, hops]);

  const label = marks.length
    ? marks.map((mark) => mark.place).join(", ")
    : "World activity. No places yet.";

  return (
    <>
      <div
        ref={mountRef}
        aria-label={label}
        className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
      />
      <Hud />
      <div className="absolute bottom-3 right-3 z-10 flex flex-col border border-border/60 bg-[#070b10]/75 backdrop-blur-sm">
        {[
          { step: 0.25, Icon: Plus, name: "Zoom in" },
          { step: -0.25, Icon: Minus, name: "Zoom out" },
          { step: 0, Icon: Earth, name: "Show the whole globe" },
        ].map(({ step, Icon, name }, index) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            title={name}
            onClick={() => zoomRef.current?.(step)}
            className={cn(
              "grid size-8 place-items-center text-muted-foreground hover:bg-white/5 hover:text-foreground",
              index > 0 && "border-t border-border/60",
            )}
          >
            <Icon className="size-3.5" strokeWidth={1.75} />
          </button>
        ))}
      </div>
    </>
  );
}

function utcClock(now: Date) {
  return now.toISOString().slice(11, 19);
}

/** Operations-room framing: corner brackets, a live tag and a UTC clock. */
function Hud() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const corner = "absolute size-3 border-[#f6f1e6]/35";
  return (
    <div aria-hidden className="pointer-events-none absolute inset-3 z-[5] font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
      <span className={cn(corner, "left-0 top-0 border-l border-t")} />
      <span className={cn(corner, "right-0 top-0 border-r border-t")} />
      <span className={cn(corner, "bottom-0 left-0 border-b border-l")} />
      <span className={cn(corner, "bottom-0 right-0 border-b border-r")} />
      <div className="absolute left-5 top-1.5 flex items-center gap-2">
        <span className="size-1.5 animate-pulse rounded-full bg-[#f6f1e6]" />
        Live
      </div>
      <div className="absolute right-5 top-1.5 tabular-nums">{utcClock(now)} UTC</div>
      <div className="absolute bottom-1.5 left-5">Day / night: live</div>
    </div>
  );
}
