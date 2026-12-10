"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Edges } from "@react-three/drei";
import * as THREE from "three";
import { MM } from "@/lib/studio";
import { markerGeometry, type Marker } from "@/lib/markers";

export type MarkerEditor = {
  items: Marker[];
  selected: string | null;
  /** Shapes can be picked and dragged (the Edit tab is open). */
  interactive: boolean;
  onSelect: (id: string | null) => void;
  onMove: (id: string, x: number, z: number) => void;
};

/** Sunk this far into the surface, mm, so slicers fuse it with the model. */
const EMBED = 0.4;
/** Ground this much lower or higher under the shape is followed, mm; beyond it is a wall or a drop. */
const SLOPE = 3;

const isShown = (o: THREE.Object3D, root: THREE.Object3D) => {
  for (let n: THREE.Object3D | null = o; n; n = n.parent) {
    if (!n.visible) return false;
    if (n === root) return true;
  }
  return true;
};

/**
 * The user's shapes, standing on the model. Rendered inside the model's
 * transform group (a sibling of the model itself), so they move, turn and scale
 * with it and export with it. Each one sits 0.4 mm into the surface under
 * its centre and stands `height` above it, following a gentle slope, so it is
 * always attached — on a street, a hillside or a roof.
 * Sizes stay in millimetres whatever the model's scale.
 *
 * `surface` is what the shapes stand on; `surfaceKey` changes whenever that
 * surface does (layer sliders, building edits), to re-seat them.
 */
export function MarkerLayer({
  editor,
  surface,
  surfaceKey,
}: {
  editor: MarkerEditor;
  surface: THREE.Object3D;
  surfaceKey: unknown;
}) {
  const group = useRef<THREE.Group>(null);
  const meshes = useRef(new Map<string, THREE.Mesh>());
  /** Positions while dragging (React state is written once, on release). */
  const dragPos = useRef(new Map<string, { x: number; z: number }>());
  const dirty = useRef(true);
  const lastScale = useRef(new THREE.Vector3());

  const live = useRef(editor);
  useEffect(() => {
    live.current = editor;
  });

  useEffect(() => {
    dirty.current = true;
  }, [editor.items, surfaceKey]);

  const ray = useMemo(() => new THREE.Raycaster(), []);

  /** Lowest and highest surface point under a footprint, in the model group's space. */
  const seat = (target: THREE.Object3D, x: number, z: number, radius: number, top: number) => {
    let lo = Infinity, hi = -Infinity, mid = NaN;
    const pts: [number, number][] = [[x, z]];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      pts.push([x + Math.cos(a) * radius, z + Math.sin(a) * radius]);
    }
    const o = new THREE.Vector3(), b = new THREE.Vector3();
    for (const [px, pz] of pts) {
      target.localToWorld(o.set(px, top, pz));
      target.localToWorld(b.set(px, top - 1, pz));
      ray.set(o, b.sub(o).normalize());
      const hit = ray
        .intersectObject(surface, true)
        .find(
          (h) =>
            (h.object as THREE.Mesh).isMesh &&
            !h.object.userData.isMarker &&
            !h.object.name.startsWith("boolean_cube") &&
            isShown(h.object, surface)
        );
      if (!hit) continue;
      const y = target.worldToLocal(hit.point.clone()).y;
      if (px === x && pz === z) mid = y;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    if (!Number.isFinite(lo)) return { lo: 0, hi: 0, mid: 0 };
    return { lo, hi, mid: Number.isFinite(mid) ? mid : (lo + hi) / 2 };
  };

  /** Seats every shape on the surface and sizes it in mm. */
  const place = (only?: string) => {
    const g = group.current;
    const target = g?.parent;
    if (!g || !target) return;
    target.updateWorldMatrix(true, true);
    const sc = target.scale;
    // Highest point of the model, in the group's space: rays start above it.
    const box = new THREE.Box3();
    surface.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry && !m.userData.isMarker) {
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld));
      }
    });
    const top = box.isEmpty() ? 10 : target.worldToLocal(new THREE.Vector3(0, box.max.y, 0)).y + 1;

    for (const m of live.current.items) {
      if (only && m.id !== only) continue;
      const mesh = meshes.current.get(m.id);
      if (!mesh) continue;
      const p = dragPos.current.get(m.id) ?? { x: m.x, z: m.z };
      const w = (m.size * MM) / (sc.x || 1);
      const d = (m.size * MM) / (sc.z || 1);
      const { lo, hi, mid } = seat(target, p.x, p.z, Math.min(w, d) * 0.35, top);
      // Sit at the height under the centre, following a gentle slope (≤ SLOPE)
      // down and up; a wall or a drop at the edge doesn't stretch the shape —
      // it passes into the wall or overhangs the drop.
      const slope = (SLOPE * MM) / (sc.y || 1);
      const base = Math.max(lo, mid - slope) - (EMBED * MM) / (sc.y || 1);
      const head = Math.min(hi, mid + slope) + (Math.max(0.2, m.height) * MM) / (sc.y || 1);
      mesh.position.set(p.x, base, p.z);
      mesh.rotation.set(0, (-m.rotation * Math.PI) / 180, 0);
      mesh.scale.set(w, Math.max(1e-4, head - base), d);
    }
  };

  useFrame(() => {
    const target = group.current?.parent;
    if (!target) return;
    if (!lastScale.current.equals(target.scale)) {
      lastScale.current.copy(target.scale);
      dirty.current = true;
    }
    if (dirty.current) {
      dirty.current = false;
      place();
    }
  });

  // Pick a shape and drag it across the model. Listens on the window in the
  // capture phase, so a press on a shape never starts an orbit.
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const orbit = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  useEffect(() => {
    if (!editor.interactive) return;
    const el = gl.domElement;
    const r = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const aim = (e: PointerEvent) => {
      const b = el.getBoundingClientRect();
      ndc.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
      r.setFromCamera(ndc, camera);
    };
    type Drag = { id: string | null; x: number; y: number; moved: boolean; plane: THREE.Plane | null; from: THREE.Vector3 | null; start: { x: number; z: number } | null };
    let drag: Drag | null = null;
    let raf = 0;

    const onDown = (e: PointerEvent) => {
      const target = group.current?.parent;
      if (e.target !== el || e.button !== 0 || !target) return;
      aim(e);
      const hit = r.intersectObjects([...meshes.current.values()], false)[0];
      if (!hit) {
        drag = { id: null, x: e.clientX, y: e.clientY, moved: false, plane: null, from: null, start: null };
        return;
      }
      const id = hit.object.userData.markerId as string;
      const m = live.current.items.find((it) => it.id === id);
      if (!m) return;
      live.current.onSelect(id);
      const up = new THREE.Vector3(0, 1, 0).transformDirection(target.matrixWorld);
      drag = {
        id,
        x: e.clientX,
        y: e.clientY,
        moved: false,
        plane: new THREE.Plane().setFromNormalAndCoplanarPoint(up, hit.point),
        from: target.worldToLocal(hit.point.clone()),
        start: { x: m.x, z: m.z },
      };
      if (orbit) orbit.enabled = false;
      e.stopImmediatePropagation();
    };

    const onMove = (e: PointerEvent) => {
      const target = group.current?.parent;
      if (!drag || !target) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
      drag.moved = true;
      if (!drag.id || !drag.plane || !drag.from || !drag.start) return;
      aim(e);
      // Follow whatever is under the pointer — a street, a roof — so the shape
      // lands where it's aimed; off the model, slide on the grab plane.
      const onModel = r
        .intersectObject(surface, true)
        .find((h) => (h.object as THREE.Mesh).isMesh && !h.object.userData.isMarker && !h.object.name.startsWith("boolean_cube") && isShown(h.object, surface));
      if (onModel) {
        const c = target.worldToLocal(onModel.point.clone());
        dragPos.current.set(drag.id, { x: c.x, z: c.z });
      } else {
        const p = r.ray.intersectPlane(drag.plane, new THREE.Vector3());
        if (!p) return;
        const c = target.worldToLocal(p);
        dragPos.current.set(drag.id, { x: drag.start.x + c.x - drag.from.x, z: drag.start.z + c.z - drag.from.z });
      }
      el.style.cursor = "grabbing";
      const id = drag.id;
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          place(id);
        });
    };

    const onUp = (e: PointerEvent) => {
      const target = group.current?.parent;
      if (!drag) return;
      const d = drag;
      drag = null;
      el.style.cursor = "";
      if (d.id) {
        if (orbit) orbit.enabled = true;
        const p = dragPos.current.get(d.id);
        if (d.moved && p) live.current.onMove(d.id, p.x, p.z);
        // Keep the dragged spot until the new position comes back in props.
        return;
      }
      if (d.moved || !target) return;
      // A click (not an orbit) on the model moves the selected shape there;
      // a click on empty space lets go of it.
      const sel = live.current.selected;
      aim(e);
      const hit = sel
        ? r.intersectObject(surface, true).find((h) => (h.object as THREE.Mesh).isMesh && !h.object.userData.isMarker && isShown(h.object, surface))
        : undefined;
      if (sel && hit) {
        const c = target.worldToLocal(hit.point.clone());
        live.current.onMove(sel, c.x, c.z);
      } else live.current.onSelect(null);
    };

    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      cancelAnimationFrame(raf);
      if (orbit) orbit.enabled = true;
      el.style.cursor = "";
    };
    // `place` and `surface` are read live; the listeners only need re-binding when editing toggles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor.interactive, gl, camera, orbit, surface]);

  // A committed move replaces the drag preview.
  useEffect(() => {
    for (const m of editor.items) {
      const p = dragPos.current.get(m.id);
      if (p && Math.abs(p.x - m.x) < 1e-9 && Math.abs(p.z - m.z) < 1e-9) dragPos.current.delete(m.id);
    }
    for (const id of [...dragPos.current.keys()]) if (!editor.items.some((m) => m.id === id)) dragPos.current.delete(id);
  }, [editor.items]);

  return (
    <group ref={group}>
      {editor.items.map((m) => (
        <mesh
          key={m.id}
          name={m.name || "Shape"}
          ref={(o) => {
            if (o) meshes.current.set(m.id, o);
            else meshes.current.delete(m.id);
          }}
          geometry={markerGeometry(m.kind, m.svg)}
          userData={{ isMarker: true, markerId: m.id }}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial color={m.color} roughness={0.5} metalness={0.05} />
          {editor.interactive && editor.selected === m.id && <Edges color="#ffffff" threshold={25} />}
        </mesh>
      ))}
    </group>
  );
}
