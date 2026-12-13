import { useEffect, useRef } from "react";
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
const OCEAN = 0x10161e;
const FOV = 30;
/** How much empty sky surrounds the whole globe. */
const FIT_MARGIN = 1.18;
/** Nearest the camera gets, in globe radii from the centre. */
const CLOSEST = 1.32;
const SATELLITE_SMALL = "/globe/earth-satellite-2k.jpg";
const SATELLITE_LARGE = "/globe/earth-satellite-8k.jpg";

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

function tintEarth(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) return new THREE.CanvasTexture(canvas);
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let index = 0; index < data.length; index += 4) {
    const shade = data[index];
    if (shade > 78) {
      data[index] = 246;
      data[index + 1] = 241;
      data[index + 2] = 230;
    } else if (shade < 18) {
      data[index] = 154;
      data[index + 1] = 175;
      data[index + 2] = 198;
    } else {
      data[index] = 16;
      data[index + 1] = 22;
      data[index + 2] = 30;
    }
  }
  context.putImageData(pixels, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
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
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 40);
    camera.position.set(0, 0, 4);

    const world = new THREE.Group();
    world.rotation.x = 0.32;
    world.rotation.y = 0.35;
    scene.add(world);

    const surface = new THREE.MeshPhongMaterial({
      color: OCEAN,
      shininess: 6,
      specular: new THREE.Color(0x1b2633),
    });
    world.add(new THREE.Mesh(new THREE.SphereGeometry(1, 128, 128), surface));
    world.add(atmosphere());

    // NASA Blue Marble imagery, served from our own origin. A small copy
    // paints first; the sharp one follows on screens that can use it. If the
    // imagery is missing, fall back to the tinted outline map.
    const anisotropy = renderer.capabilities.getMaxAnisotropy();
    const adopt = (texture: THREE.Texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = anisotropy;
      surface.map?.dispose();
      surface.map = texture;
      surface.color.set(0xffffff);
      surface.needsUpdate = true;
    };
    let disposed = false;
    const loader = new THREE.TextureLoader();
    loader.load(
      SATELLITE_SMALL,
      (texture) => {
        if (disposed) return texture.dispose();
        adopt(texture);
        if (window.innerWidth < 720) return;
        loader.load(SATELLITE_LARGE, (sharp) => (disposed ? sharp.dispose() : adopt(sharp)));
      },
      undefined,
      () => {
        const earth = new Image();
        earth.onload = () => {
          if (!disposed) adopt(tintEarth(earth));
        };
        earth.src = "/globe/earth-dark.jpg";
      },
    );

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

    scene.add(new THREE.AmbientLight(0xdfe7f2, 1.35));
    const sun = new THREE.DirectionalLight(0xfff8ee, 1.6);
    sun.position.set(-3, 2, 4);
    scene.add(sun);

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
      zoomRef.current = null;
      surface.map?.dispose();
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
      <div className="absolute bottom-3 right-3 z-10 flex border border-border/60 bg-[#070b10]/75 text-sm backdrop-blur-sm">
        {[
          { step: 0.25, label: "+", name: "Zoom in" },
          { step: -0.25, label: "\u2212", name: "Zoom out" },
          { step: 0, label: "Whole globe", name: "Show the whole globe" },
        ].map((button, index) => (
          <button
            key={button.name}
            type="button"
            aria-label={button.name}
            title={button.name}
            onClick={() => zoomRef.current?.(button.step)}
            className={
              (index > 0 ? "border-l border-border/60 " : "") +
              (button.step === 0 ? "px-2.5 text-xs " : "w-8 ") +
              "h-8 text-muted-foreground hover:bg-white/5 hover:text-foreground"
            }
          >
            {button.label}
          </button>
        ))}
      </div>
    </>
  );
}
