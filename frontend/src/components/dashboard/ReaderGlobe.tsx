import { useEffect, useRef } from "react";
import * as THREE from "three";

export type ReaderPlace = {
  latitude: number;
  longitude: number;
  place: string;
  visitors: number;
  live: boolean;
};

const PAPER = 0xf3ead7;
const INK = 0x243044;
const LINE = 0x9aafc7;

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
      data[index] = 243;
      data[index + 1] = 234;
      data[index + 2] = 215;
    } else if (shade < 18) {
      data[index] = 27;
      data[index + 1] = 38;
      data[index + 2] = 54;
    } else {
      const lift = (shade - 18) / 60;
      data[index] = 42 + lift * 28;
      data[index + 1] = 58 + lift * 30;
      data[index + 2] = 82 + lift * 34;
    }
  }
  context.putImageData(pixels, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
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

function addGraticule(globe: THREE.Group) {
  const material = new THREE.LineBasicMaterial({
    color: LINE,
    transparent: true,
    opacity: 0.12,
  });
  for (let lat = -60; lat <= 60; lat += 30) {
    const points = [];
    for (let lng = -180; lng <= 180; lng += 4) points.push(latLng(lat, lng, 1.004));
    globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material));
  }
  for (let lng = -180; lng < 180; lng += 30) {
    const points = [];
    for (let lat = -90; lat <= 90; lat += 3) points.push(latLng(lat, lng, 1.004));
    globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material));
  }
}

function paintLights(lights: THREE.Group, places: ReaderPlace[], reduceMotion: boolean) {
  while (lights.children.length) {
    const child = lights.children[0];
    lights.remove(child);
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      const material = child.material;
      if (Array.isArray(material)) material.forEach((item) => item.dispose());
      else material.dispose();
    }
  }
  for (const place of places) {
    const mark = new THREE.Mesh(
      new THREE.SphereGeometry(place.live ? 0.028 : 0.016, 16, 16),
      new THREE.MeshBasicMaterial({ color: PAPER }),
    );
    mark.position.copy(latLng(place.latitude, place.longitude, 1.02));
    lights.add(mark);
    if (place.live && !reduceMotion) {
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(0.045, 20, 20),
        new THREE.MeshBasicMaterial({ color: PAPER, transparent: true, opacity: 0.35 }),
      );
      halo.position.copy(mark.position);
      halo.userData.pulse = true;
      halo.userData.phase = Math.random();
      lights.add(halo);
    }
  }
}

export function ReaderGlobe({ places }: { places: ReaderPlace[] }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const lightsRef = useRef<THREE.Group | null>(null);
  const placesRef = useRef(places);
  placesRef.current = places;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
    camera.position.set(0, 0.08, 4.45);

    const globe = new THREE.Group();
    globe.rotation.y = 0.9;
    scene.add(globe);
    const surface = new THREE.MeshStandardMaterial({
      color: INK,
      roughness: 0.95,
      metalness: 0,
    });
    globe.add(new THREE.Mesh(new THREE.SphereGeometry(1, 72, 72), surface));
    const earth = new Image();
    earth.onload = () => {
      surface.map = tintEarth(earth);
      surface.color.set(0xffffff);
      surface.needsUpdate = true;
    };
    earth.src = "/globe/earth-dark.jpg";
    addGraticule(globe);
    globe.add(
      new THREE.Mesh(
        new THREE.SphereGeometry(1.12, 48, 48),
        new THREE.MeshBasicMaterial({
          color: 0x7f96b8,
          transparent: true,
          opacity: 0.07,
          side: THREE.BackSide,
        }),
      ),
    );

    const lights = new THREE.Group();
    lightsRef.current = lights;
    globe.add(lights);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    paintLights(lights, placesRef.current, reduceMotion);

    scene.add(new THREE.AmbientLight(0xb7c6dc, 0.85));
    const sun = new THREE.DirectionalLight(0xfff6e8, 1.6);
    sun.position.set(4, 2, 3);
    scene.add(sun);

    let frame = 0;
    let width = 0;
    let height = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const resize = () => {
      const side = Math.max(Math.min(mount.clientWidth, mount.clientHeight), 1);
      if (side === width && side === height) return;
      width = side;
      height = side;
      renderer.setSize(side, side, false);
      camera.aspect = 1;
      camera.updateProjectionMatrix();
    };
    const render = () => {
      resize();
      if (!reduceMotion && !dragging) globe.rotation.y += 0.0011;
      if (!reduceMotion) {
        const beat = performance.now() / 1400;
        for (const child of lights.children) {
          if (!child.userData.pulse) continue;
          const material = (child as THREE.Mesh).material;
          if (Array.isArray(material) || !("opacity" in material)) continue;
          const phase = (beat + Number(child.userData.phase ?? 0)) % 1;
          child.scale.setScalar(1 + phase * 2.4);
          material.opacity = 0.42 * (1 - phase);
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
      globe.rotation.y += (event.clientX - lastX) * 0.005;
      globe.rotation.x = Math.max(-0.6, Math.min(0.6, globe.rotation.x + (event.clientY - lastY) * 0.005));
      lastX = event.clientX;
      lastY = event.clientY;
    };
    const onPointerUp = () => {
      dragging = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") globe.rotation.y -= 0.12;
      if (event.key === "ArrowRight") globe.rotation.y += 0.12;
      if (event.key === "ArrowUp") globe.rotation.x = Math.max(-0.6, globe.rotation.x - 0.08);
      if (event.key === "ArrowDown") globe.rotation.x = Math.min(0.6, globe.rotation.x + 0.08);
    };

    mount.addEventListener("pointerdown", onPointerDown);
    mount.addEventListener("pointermove", onPointerMove);
    mount.addEventListener("pointerup", onPointerUp);
    mount.addEventListener("pointercancel", onPointerUp);
    mount.addEventListener("keydown", onKey);

    return () => {
      window.cancelAnimationFrame(frame);
      lightsRef.current = null;
      mount.removeEventListener("pointerdown", onPointerDown);
      mount.removeEventListener("pointermove", onPointerMove);
      mount.removeEventListener("pointerup", onPointerUp);
      mount.removeEventListener("pointercancel", onPointerUp);
      mount.removeEventListener("keydown", onKey);
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    const lights = lightsRef.current;
    if (!lights) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    paintLights(lights, places, reduceMotion);
  }, [places]);

  const label = places.length
    ? places.map((place) => `${place.place}, ${place.visitors}`).join(". ")
    : "Globe of readers. None have a time zone yet.";

  return (
    <div
      ref={mountRef}
      aria-label={label}
      tabIndex={0}
      className="flex h-full min-h-[280px] w-full items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-foreground/50 [&_canvas]:cursor-grab [&_canvas]:active:cursor-grabbing"
    />
  );
}
