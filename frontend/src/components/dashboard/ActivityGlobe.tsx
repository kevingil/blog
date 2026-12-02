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
  const curveRef = useRef<THREE.QuadraticBezierCurve3 | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
    camera.position.set(0, 0.35, 2.05);

    const world = new THREE.Group();
    world.rotation.y = 0.35;
    world.position.y = -0.42;
    scene.add(world);

    const surface = new THREE.MeshStandardMaterial({
      color: OCEAN,
      roughness: 1,
      metalness: 0,
    });
    world.add(new THREE.Mesh(new THREE.SphereGeometry(1, 80, 80), surface));
    const earth = new Image();
    earth.onload = () => {
      surface.map = tintEarth(earth);
      surface.color.set(0xffffff);
      surface.needsUpdate = true;
    };
    earth.src = "/globe/earth-dark.jpg";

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

    scene.add(new THREE.AmbientLight(0xc5d4e6, 1.15));
    const sun = new THREE.DirectionalLight(0xfff8ee, 1.8);
    sun.position.set(3, 2, 4);
    scene.add(sun);

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let width = 0;
    let height = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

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

    const render = () => {
      resize();
      if (!reduceMotion && !dragging) world.rotation.y += 0.0007;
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

    const onPointerDown = (event: PointerEvent) => {
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      mount.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!dragging) return;
      world.rotation.y += (event.clientX - lastX) * 0.005;
      world.rotation.x = Math.max(-0.35, Math.min(0.45, world.rotation.x + (event.clientY - lastY) * 0.003));
      lastX = event.clientX;
      lastY = event.clientY;
    };
    const onPointerUp = () => {
      dragging = false;
    };

    mount.addEventListener("pointerdown", onPointerDown);
    mount.addEventListener("pointermove", onPointerMove);
    mount.addEventListener("pointerup", onPointerUp);
    mount.addEventListener("pointercancel", onPointerUp);

    return () => {
      window.cancelAnimationFrame(frame);
      lightsRef.current = null;
      arcsRef.current = null;
      sparkRef.current = null;
      mount.removeEventListener("pointerdown", onPointerDown);
      mount.removeEventListener("pointermove", onPointerMove);
      mount.removeEventListener("pointerup", onPointerUp);
      mount.removeEventListener("pointercancel", onPointerUp);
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
    <div
      ref={mountRef}
      aria-label={label}
      className="absolute inset-0 cursor-grab active:cursor-grabbing"
    />
  );
}
