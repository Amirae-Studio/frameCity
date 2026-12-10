"use client";

import { useEffect, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { MM } from "@/lib/studio";

/** A printable frame shown around the model: geometry in mm, Z up, back at z = 0. */
export type SceneFrame = {
  geometry: THREE.BufferGeometry;
  color: string;
  position: [number, number, number];
  /** Each text's letters, a separate part in its own colour. */
  texts: { id: string; geometry: THREE.BufferGeometry; color: string }[];
  /** Half width / depth of the frame, mm: text positions are fractions of it. */
  half: [number, number];
  /** Texts can be dragged along the frame (the Frame tab is open). */
  onTextMove?: ((id: string, u: number, v: number) => void) | null;
};

/**
 * The frame and its texts. With `onTextMove`, a text can be dragged to
 * anywhere on the frame: it follows the pointer, and on release the frame is
 * rebuilt with the text snapped to the nearest rail, turned to run along it.
 */
export function FrameView({ frame }: { frame: SceneFrame }) {
  const group = useRef<THREE.Group>(null);
  const meshes = useRef(new Map<string, THREE.Mesh>());
  const live = useRef(frame);
  useEffect(() => {
    live.current = frame;
  });

  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const orbit = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const draggable = !!frame.onTextMove;

  useEffect(() => {
    if (!draggable) return;
    const el = gl.domElement;
    const r = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const aim = (e: PointerEvent) => {
      const b = el.getBoundingClientRect();
      ndc.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
      r.setFromCamera(ndc, camera);
    };
    let drag: { mesh: THREE.Mesh; id: string; plane: THREE.Plane; from: THREE.Vector3; centre: THREE.Vector3; x: number; y: number; moved: boolean } | null = null;

    const onDown = (e: PointerEvent) => {
      const g = group.current;
      if (e.target !== el || e.button !== 0 || !g) return;
      aim(e);
      const hit = r.intersectObjects([...meshes.current.values()], false)[0];
      if (!hit) return;
      const mesh = hit.object as THREE.Mesh;
      g.updateWorldMatrix(true, true);
      const normal = new THREE.Vector3(0, 0, 1).transformDirection(g.matrixWorld);
      mesh.geometry.computeBoundingBox();
      drag = {
        mesh,
        id: mesh.userData.textId as string,
        plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.point),
        from: g.worldToLocal(hit.point.clone()),
        centre: mesh.geometry.boundingBox!.getCenter(new THREE.Vector3()),
        x: e.clientX,
        y: e.clientY,
        moved: false,
      };
      if (orbit) orbit.enabled = false;
      e.stopImmediatePropagation();
    };
    const onMove = (e: PointerEvent) => {
      const g = group.current;
      if (!drag || !g) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
      drag.moved = true;
      aim(e);
      const p = r.ray.intersectPlane(drag.plane, new THREE.Vector3());
      if (!p) return;
      const c = g.worldToLocal(p);
      drag.mesh.position.set(c.x - drag.from.x, c.y - drag.from.y, 0);
      el.style.cursor = "grabbing";
    };
    const onUp = () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      el.style.cursor = "";
      if (orbit) orbit.enabled = true;
      if (!d.moved) return;
      const f = live.current;
      const x = d.centre.x + d.mesh.position.x, y = d.centre.y + d.mesh.position.y;
      const clamp = (v: number) => Math.max(-1.2, Math.min(1.2, v));
      f.onTextMove?.(d.id, clamp(x / (f.half[0] || 1)), clamp(y / (f.half[1] || 1)));
      // The offset stays until the rebuilt letters arrive (see below).
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      if (orbit) orbit.enabled = true;
      el.style.cursor = "";
    };
  }, [draggable, gl, camera, orbit]);

  return (
    // Z-up millimetres → Y-up scene units; the top rail ends up at the back.
    <group ref={group} position={frame.position} rotation={[-Math.PI / 2, 0, 0]} scale={MM}>
      <mesh geometry={frame.geometry} castShadow receiveShadow>
        <meshStandardMaterial color={frame.color} roughness={0.55} metalness={0.05} />
      </mesh>
      {frame.texts.map((t) => (
        <mesh
          // New letters (a rebuild) start from where they were built, dropping any drag offset.
          key={`${t.id}:${t.geometry.uuid}`}
          geometry={t.geometry}
          userData={{ textId: t.id }}
          ref={(o) => {
            if (o) meshes.current.set(t.id, o);
            else if (meshes.current.get(t.id)?.geometry === t.geometry) meshes.current.delete(t.id);
          }}
          castShadow
        >
          <meshStandardMaterial
            color={t.color}
            roughness={0.5}
            metalness={0.05}
            emissive={draggable ? t.color : "#000000"}
            emissiveIntensity={draggable ? 0.08 : 0}
          />
        </mesh>
      ))}
    </group>
  );
}
