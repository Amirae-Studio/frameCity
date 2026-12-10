"use client";

// "Edit buildings" for handmade (catalog) models.
//
// Generated models carry each building's ground point in every vertex, so the
// Explore editor can tell buildings apart. Handmade layers don't: a layer
// (main-building, small-building, and their colour sub-parts) is a few big
// meshes. Here they are split back into buildings the first time editing is
// used: triangles that share corners form one piece, and pieces standing on
// the same footprint (a tower and its roof, the red middle of a multi-colour
// building) are one building.
//
// Like the Explore editor, only selected or edited buildings are lifted out
// into their own meshes (own colour in the 3MF, own size and place); the rest
// stay merged. Everything is worked out in the layer's own space, so the layer
// sliders (which scale the layer group) still apply on top.

import { useEffect, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { isDefaultEdit, type BuildingEdit, type BuildingEdits, type CityControls } from "@/lib/studio";
import { outline } from "./buildingEditor";
import type { BuildingEditor } from "./ExploreStudioScene";

export const HANDMADE_BUILDING_LAYERS = ["main-building", "small-building"] as const;

type Axis = "x" | "y" | "z";
const IDX: Record<Axis, number> = { x: 0, y: 1, z: 2 };

type Src = {
  mesh: THREE.Mesh;
  /** Rest triangles, all attributes, 3 vertices each. */
  attrs: Record<string, { array: Float32Array; size: number }>;
  triCount: number;
  /** Triangle → building index. */
  owner: Int32Array;
  /** Current base mesh triangle → building index (for picking). */
  baseOwner: Int32Array;
  liftedKey: string;
};

type Piece = { src: Src; tris: Uint32Array };

type Building = {
  id: string;
  group: THREE.Object3D;
  pieces: Piece[];
  /** Footprint centre; on the up axis, the building's lowest point. Layer-group space. */
  anchor: THREE.Vector3;
  min: THREE.Vector3;
  max: THREE.Vector3;
};

type Index = {
  buildings: Building[];
  byId: Map<string, Building>;
  srcs: Src[];
  bySrcMesh: Map<THREE.Mesh, Src>;
  /** Lifted-out meshes per building (one per source mesh it spans). */
  parts: Map<string, THREE.Mesh[]>;
};

/** Mesh → its group's space, baked into fresh non-indexed geometry, re-parented under the group. */
function bake(mesh: THREE.Mesh, group: THREE.Object3D) {
  mesh.updateWorldMatrix(true, false);
  group.updateWorldMatrix(true, false);
  const rel = new THREE.Matrix4().copy(group.matrixWorld).invert().multiply(mesh.matrixWorld);
  const g = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()) as THREE.BufferGeometry;
  g.applyMatrix4(rel);
  if (!g.attributes.normal) g.computeVertexNormals();
  mesh.geometry = g;
  group.add(mesh); // removes it from its old parent
  mesh.position.set(0, 0, 0);
  mesh.rotation.set(0, 0, 0);
  mesh.scale.set(1, 1, 1);
  mesh.updateMatrix();
  const attrs: Src["attrs"] = {};
  for (const [name, a] of Object.entries(g.attributes)) {
    const ba = a as THREE.BufferAttribute;
    if ((ba as unknown as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) continue;
    attrs[name] = { array: Float32Array.from(ba.array as ArrayLike<number>), size: ba.itemSize };
  }
  return attrs;
}

class DSU {
  p: Int32Array;
  constructor(n: number) {
    this.p = new Int32Array(n);
    for (let i = 0; i < n; i++) this.p[i] = i;
  }
  find(a: number): number {
    while (this.p[a] !== a) {
      this.p[a] = this.p[this.p[a]];
      a = this.p[a];
    }
    return a;
  }
  union(a: number, b: number) {
    const x = this.find(a), y = this.find(b);
    if (x !== y) this.p[x] = y;
  }
}

/** Splits the building layers of a handmade model into single buildings. */
function buildIndex(object: THREE.Object3D, up: Axis): Index | null {
  const u = IDX[up];
  const [h0, h1] = [0, 1, 2].filter((a) => a !== u);
  const buildings: Building[] = [];
  const srcs: Src[] = [];
  const bySrcMesh = new Map<THREE.Mesh, Src>();

  for (const layer of HANDMADE_BUILDING_LAYERS) {
    const group = object.children.find((c) => c.name === layer);
    if (!group) continue;
    const meshes: THREE.Mesh[] = [];
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry?.attributes.position && !Array.isArray(m.material) && !m.userData.buildingId) meshes.push(m);
    });
    // Pieces: triangles joined by shared corners.
    type Comp = { src: Src; tris: number[]; min: THREE.Vector3; max: THREE.Vector3 };
    const comps: Comp[] = [];
    for (const mesh of meshes) {
      const attrs = bake(mesh, group);
      const pos = attrs.position.array;
      const triCount = pos.length / 9;
      if (!triCount) continue;
      const src: Src = { mesh, attrs, triCount, owner: new Int32Array(triCount), baseOwner: new Int32Array(0), liftedKey: "" };
      srcs.push(src);
      bySrcMesh.set(mesh, src);
      const box = new THREE.Box3().setFromArray(pos);
      const eps = Math.max(1e-6, box.getSize(new THREE.Vector3()).length() * 1e-6);
      const keys = new Map<string, number>();
      const vid = new Int32Array(triCount * 3);
      for (let v = 0; v < triCount * 3; v++) {
        const k = `${Math.round(pos[v * 3] / eps)},${Math.round(pos[v * 3 + 1] / eps)},${Math.round(pos[v * 3 + 2] / eps)}`;
        let id = keys.get(k);
        if (id === undefined) keys.set(k, (id = keys.size));
        vid[v] = id;
      }
      const dsu = new DSU(keys.size);
      for (let t = 0; t < triCount; t++) {
        dsu.union(vid[t * 3], vid[t * 3 + 1]);
        dsu.union(vid[t * 3], vid[t * 3 + 2]);
      }
      const byRoot = new Map<number, Comp>();
      for (let t = 0; t < triCount; t++) {
        const r = dsu.find(vid[t * 3]);
        let c = byRoot.get(r);
        if (!c) {
          c = { src, tris: [], min: new THREE.Vector3(Infinity, Infinity, Infinity), max: new THREE.Vector3(-Infinity, -Infinity, -Infinity) };
          byRoot.set(r, c);
          comps.push(c);
        }
        c.tris.push(t);
        for (let v = t * 9; v < t * 9 + 9; v += 3) {
          c.min.x = Math.min(c.min.x, pos[v]);
          c.min.y = Math.min(c.min.y, pos[v + 1]);
          c.min.z = Math.min(c.min.z, pos[v + 2]);
          c.max.x = Math.max(c.max.x, pos[v]);
          c.max.y = Math.max(c.max.y, pos[v + 1]);
          c.max.z = Math.max(c.max.z, pos[v + 2]);
        }
      }
    }
    if (!comps.length) continue;

    // Pieces on the same footprint are one building: overlapping by at least
    // half of the smaller footprint (a roof on its walls, a colour band).
    const dsu = new DSU(comps.length);
    const area = (c: Comp) => Math.max(1e-12, (c.max.getComponent(h0) - c.min.getComponent(h0)) * (c.max.getComponent(h1) - c.min.getComponent(h1)));
    const order = comps.map((_, i) => i).sort((a, b) => comps[a].min.getComponent(h0) - comps[b].min.getComponent(h0));
    for (let i = 0; i < order.length; i++) {
      const a = comps[order[i]];
      for (let j = i + 1; j < order.length; j++) {
        const b = comps[order[j]];
        if (b.min.getComponent(h0) > a.max.getComponent(h0)) break;
        const ox = Math.min(a.max.getComponent(h0), b.max.getComponent(h0)) - Math.max(a.min.getComponent(h0), b.min.getComponent(h0));
        const oz = Math.min(a.max.getComponent(h1), b.max.getComponent(h1)) - Math.max(a.min.getComponent(h1), b.min.getComponent(h1));
        if (ox <= 0 || oz <= 0) continue;
        if (ox * oz >= 0.5 * Math.min(area(a), area(b))) dsu.union(order[i], order[j]);
      }
    }
    const groups = new Map<number, Comp[]>();
    comps.forEach((c, i) => {
      const r = dsu.find(i);
      const list = groups.get(r) ?? [];
      list.push(c);
      groups.set(r, list);
    });
    // Stable ids: buildings sorted by place.
    const list = [...groups.values()].map((cs) => {
      const min = new THREE.Vector3(Infinity, Infinity, Infinity), max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
      for (const c of cs) {
        min.min(c.min);
        max.max(c.max);
      }
      return { cs, min, max };
    });
    list.sort((a, b) => a.min.getComponent(h0) - b.min.getComponent(h0) || a.min.getComponent(h1) - b.min.getComponent(h1));
    list.forEach(({ cs, min, max }, k) => {
      const bySrc = new Map<Src, number[]>();
      for (const c of cs) {
        const l = bySrc.get(c.src) ?? [];
        for (const t of c.tris) l.push(t);
        bySrc.set(c.src, l);
      }
      const anchor = min.clone().add(max).multiplyScalar(0.5);
      anchor.setComponent(u, min.getComponent(u));
      const b: Building = {
        id: `${layer}:${k}`,
        group,
        pieces: [...bySrc].map(([src, tris]) => ({ src, tris: Uint32Array.from(tris) })),
        anchor,
        min,
        max,
      };
      const index = buildings.length;
      buildings.push(b);
      for (const p of b.pieces) for (const t of p.tris) p.src.owner[t] = index;
    });
  }
  if (!buildings.length) return null;
  const idx: Index = { buildings, byId: new Map(buildings.map((b) => [b.id, b])), srcs, bySrcMesh, parts: new Map() };
  for (const s of srcs) rebuildBase(idx, s, new Set());
  return idx;
}

/** Copies the given rest triangles (all attributes) into a fresh geometry. */
function gather(src: Src, tris: ArrayLike<number>) {
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(src.attrs)) {
    const per = a.size * 3;
    const out = new Float32Array(tris.length * per);
    for (let i = 0; i < tris.length; i++) out.set(a.array.subarray(tris[i] * per, tris[i] * per + per), i * per);
    g.setAttribute(name, new THREE.BufferAttribute(out, a.size));
  }
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** The merged mesh: every triangle of buildings that aren't lifted out. */
function rebuildBase(idx: Index, src: Src, lifted: Set<number>) {
  const keep: number[] = [];
  for (let t = 0; t < src.triCount; t++) if (!lifted.has(src.owner[t])) keep.push(t);
  const old = src.mesh.geometry;
  src.mesh.geometry = gather(src, keep);
  old.dispose();
  src.baseOwner = Int32Array.from(keep, (t) => src.owner[t]);
}

/** Lifts exactly `ids` out of the merged meshes (and puts the rest back). */
function split(idx: Index, ids: string[]) {
  const want = new Set(ids.filter((id) => idx.byId.has(id)));
  for (const [id, meshes] of idx.parts) {
    if (want.has(id)) continue;
    for (const m of meshes) {
      outline(m, false);
      m.removeFromParent();
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    idx.parts.delete(id);
  }
  const liftedIdx = new Set<number>();
  idx.buildings.forEach((b, i) => want.has(b.id) && liftedIdx.add(i));
  for (const src of idx.srcs) {
    const key = [...liftedIdx].filter((i) => idx.buildings[i].pieces.some((p) => p.src === src)).join("|");
    if (key !== src.liftedKey) {
      src.liftedKey = key;
      rebuildBase(idx, src, liftedIdx);
    }
  }
  for (const id of want) {
    if (idx.parts.has(id)) continue;
    const b = idx.byId.get(id)!;
    const meshes = b.pieces.map((p) => {
      const g = gather(p.src, p.tris);
      const m = new THREE.Mesh(g, (p.src.mesh.material as THREE.Material).clone());
      m.name = p.src.mesh.name;
      m.userData = { ...p.src.mesh.userData, clonedMat: true, buildingId: id, rest: Float32Array.from(g.attributes.position.array as Float32Array) };
      delete m.userData.outline;
      m.castShadow = true;
      m.receiveShadow = true;
      b.group.add(m);
      return m;
    });
    idx.parts.set(id, meshes);
  }
}

/** Writes a lifted building's vertices: resized about its ground point, then moved. */
function place(idx: Index, b: Building, e: BuildingEdit | null, off: [number, number, number], up: Axis) {
  const u = IDX[up];
  const size = e ? e.size / 100 : 1;
  const k = [size, size, size];
  k[u] = size * (e ? e.height / 100 : 1);
  const a = [b.anchor.x, b.anchor.y, b.anchor.z];
  for (const m of idx.parts.get(b.id) ?? []) {
    const rest = m.userData.rest as Float32Array;
    const attr = m.geometry.attributes.position as THREE.BufferAttribute;
    const out = attr.array as Float32Array;
    for (let i = 0; i < out.length; i++) {
      const ax = i % 3;
      out[i] = a[ax] + (rest[i] - a[ax]) * k[ax] + off[ax];
    }
    attr.needsUpdate = true;
    m.geometry.computeVertexNormals();
    m.geometry.computeBoundingBox();
    m.geometry.computeBoundingSphere();
  }
}

/**
 * The building editor for handmade models: call inside the model's assembly,
 * after the effects that apply the layer sliders, colours and visibility.
 */
export function useHandmadeBuildings({
  object,
  upAxis,
  controls,
  editor,
}: {
  object: THREE.Object3D;
  upAxis: Axis;
  controls: CityControls;
  editor?: BuildingEditor;
}) {
  const idxRef = useRef<{ object: THREE.Object3D; idx: Index | null } | null>(null);
  const editing = !!editor?.editing;
  const selectedKey = editing ? (editor?.selected ?? []).join("|") : "";
  const edits: BuildingEdits = editor?.edits ?? {};
  const u = IDX[upAxis];
  const [h0, h1] = [0, 1, 2].filter((a) => a !== u);

  const getIndex = (create: boolean) => {
    if (idxRef.current?.object === object) return idxRef.current.idx;
    if (!create) return null;
    idxRef.current = { object, idx: buildIndex(object, upAxis) };
    return idxRef.current.idx;
  };

  /** Ground under a point of a layer (its own space), along the model's down. Null off the land. */
  const ray = useRef(new THREE.Raycaster());
  const groundAt = (group: THREE.Object3D, p0: number, p1: number, top: number): number | null => {
    const terrain = object.getObjectByName("terrain");
    if (!terrain) return null;
    const v = new THREE.Vector3();
    v.setComponent(h0, p0).setComponent(h1, p1).setComponent(u, top);
    const from = group.localToWorld(v.clone());
    v.setComponent(u, top - 1);
    const dir = group.localToWorld(v).sub(from).normalize();
    ray.current.set(from, dir);
    const hit = ray.current.intersectObject(terrain, true).find((h) => (h.object as THREE.Mesh).isMesh && h.object.visible);
    return hit ? group.worldToLocal(hit.point.clone()).getComponent(u) : null;
  };
  /** Lowest ground under a (resized, moved) footprint; null if part of it leaves the land. */
  const lowGround = (b: Building, size: number, d0: number, d1: number) => {
    const c0 = b.anchor.getComponent(h0), c1 = b.anchor.getComponent(h1);
    const r0 = ((b.max.getComponent(h0) - b.min.getComponent(h0)) / 2) * size;
    const r1 = ((b.max.getComponent(h1) - b.min.getComponent(h1)) / 2) * size;
    const top = b.max.getComponent(u) + Math.abs(b.max.getComponent(u) - b.min.getComponent(u)) + 1000;
    let low = Infinity;
    for (const [x, y] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const g = groundAt(b.group, c0 + x * r0 + d0, c1 + y * r1 + d1, top);
      if (g === null) return null;
      low = Math.min(low, g);
    }
    return low;
  };
  /** Rise / sink for a moved building to stand on the land, or null if it'd leave it. */
  const offsetFor = (b: Building, e: BuildingEdit | null, d0: number, d1: number): [number, number, number] | null => {
    const off: [number, number, number] = [0, 0, 0];
    off[h0] = d0;
    off[h1] = d1;
    if (!d0 && !d1) return off;
    const size = e ? e.size / 100 : 1;
    const now = lowGround(b, size, d0, d1);
    if (now === null) return object.getObjectByName("terrain") ? null : off;
    const rest = lowGround(b, size, 0, 0);
    off[u] = rest === null ? 0 : now - rest;
    return off;
  };

  // Lift and place the selected / edited buildings (runs after the layer, colour and visibility effects).
  useEffect(() => {
    const anyEdit = Object.keys(edits).length > 0;
    const idx = getIndex(editing || anyEdit);
    if (!idx) return;
    const sel = new Set(selectedKey ? selectedKey.split("|") : []);
    const lifted = [...new Set([...sel, ...Object.keys(edits).filter((id) => !isDefaultEdit(edits[id]))])];
    split(idx, lifted);
    for (const id of lifted) {
      const b = idx.byId.get(id);
      if (!b) continue;
      const e = edits[id] ?? null;
      const off = offsetFor(b, e, e?.dx ?? 0, e?.dz ?? 0) ?? [0, 0, 0];
      place(idx, b, e, off, upAxis);
      idx.parts.get(id)!.forEach((m, i) => {
        const src = b.pieces[i].src.mesh;
        m.visible = src.visible && !e?.removed;
        (m.material as THREE.MeshStandardMaterial).color.set(
          e?.color ?? (src.material as THREE.MeshStandardMaterial).color
        );
        outline(m, sel.has(id) && m.visible);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [object, upAxis, editing, selectedKey, edits, controls]);

  // Click to pick (Shift / Ctrl adds), drag to move — as in the Explore editor.
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const orbit = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const live = useRef(editor);
  useEffect(() => {
    live.current = editor;
  });
  useEffect(() => {
    if (!editing) return;
    const idx = getIndex(true);
    if (!idx) return;
    const el = gl.domElement;
    const r = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const aim = (e: PointerEvent) => {
      const b = el.getBoundingClientRect();
      ndc.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
      r.setFromCamera(ndc, camera);
    };
    const pick = (): { id: string; point: THREE.Vector3 } | null => {
      const targets: THREE.Object3D[] = idx.srcs.map((s) => s.mesh);
      for (const ms of idx.parts.values()) targets.push(...ms);
      const hit = r.intersectObjects(targets, false).find((h) => {
        for (let n: THREE.Object3D | null = h.object; n && n !== object; n = n.parent) if (!n.visible) return false;
        return true;
      });
      if (!hit) return null;
      const partId = hit.object.userData.buildingId as string | undefined;
      if (partId) return { id: partId, point: hit.point };
      const src = idx.bySrcMesh.get(hit.object as THREE.Mesh);
      const owner = src && hit.faceIndex != null ? src.baseOwner[hit.faceIndex] : undefined;
      return owner !== undefined ? { id: idx.buildings[owner].id, point: hit.point } : null;
    };

    type Drag = {
      x: number;
      y: number;
      moved: boolean;
      onClick: (() => void) | null;
      move: { ids: string[]; start: Record<string, [number, number]>; plane: THREE.Plane; from: THREE.Vector3 } | null;
    };
    let drag: Drag | null = null;
    let raf = 0;
    let next: Record<string, { d: [number, number]; off: [number, number, number] }> | null = null;
    const preview = () => {
      raf = 0;
      if (!next) return;
      const edits = live.current?.edits ?? {};
      for (const [id, o] of Object.entries(next)) {
        const b = idx.byId.get(id);
        if (b && idx.parts.has(id)) place(idx, b, edits[id] ?? null, o.off, upAxis);
      }
    };

    const onDown = (e: PointerEvent) => {
      const ed = live.current;
      if (e.target !== el || e.button !== 0 || !ed) return;
      aim(e);
      const hit = pick();
      if (!hit) {
        drag = { x: e.clientX, y: e.clientY, moved: false, onClick: () => ed.onPick(null, "clear"), move: null };
        return;
      }
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        ed.onPick(hit.id, "toggle");
        e.stopImmediatePropagation();
        return;
      }
      const already = ed.selected.includes(hit.id);
      if (!already) ed.onPick(hit.id, "replace");
      const ids = already ? ed.selected : [hit.id];
      const start = Object.fromEntries(ids.map((id) => [id, [ed.edits[id]?.dx ?? 0, ed.edits[id]?.dz ?? 0] as [number, number]]));
      const b = idx.byId.get(hit.id)!;
      const upW = new THREE.Vector3().setComponent(u, 1).transformDirection(b.group.matrixWorld);
      drag = {
        x: e.clientX,
        y: e.clientY,
        moved: false,
        onClick: already && ed.selected.length > 1 ? () => ed.onPick(hit.id, "replace") : null,
        move: { ids, start, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(upW, hit.point), from: hit.point.clone() },
      };
      if (orbit) orbit.enabled = false;
      e.stopImmediatePropagation();
    };

    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
      drag.moved = true;
      const m = drag.move;
      if (!m) return;
      aim(e);
      const p = r.ray.intersectPlane(m.plane, new THREE.Vector3());
      if (!p) return;
      const edits = live.current?.edits ?? {};
      const cand: NonNullable<typeof next> = {};
      for (const id of m.ids) {
        const b = idx.byId.get(id);
        if (!b) continue;
        const a = b.group.worldToLocal(m.from.clone());
        const c = b.group.worldToLocal(p.clone());
        const d: [number, number] = [m.start[id][0] + c.getComponent(h0) - a.getComponent(h0), m.start[id][1] + c.getComponent(h1) - a.getComponent(h1)];
        const off = offsetFor(b, edits[id] ?? null, d[0], d[1]);
        if (!off) return; // would leave the land: stay at the last good spot
        cand[id] = { d, off };
      }
      next = cand;
      el.style.cursor = "grabbing";
      if (!raf) raf = requestAnimationFrame(preview);
    };

    const onUp = () => {
      if (!drag) return;
      if (!drag.moved) drag.onClick?.();
      else if (drag.move && next) {
        cancelAnimationFrame(raf);
        preview();
        live.current?.onMove(Object.fromEntries(Object.entries(next).map(([id, o]) => [id, { dx: o.d[0], dz: o.d[1] }])));
      }
      next = null;
      if (drag.move && orbit) orbit.enabled = true;
      el.style.cursor = "";
      drag = null;
    };

    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      cancelAnimationFrame(raf);
      if (orbit) orbit.enabled = true;
      el.style.cursor = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, object, upAxis, gl, camera, orbit]);
}
