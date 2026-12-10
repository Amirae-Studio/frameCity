// Printable picture frame for a city tile, sized to the tile's print size.
//
// Built like the hand-made sample frame: a border around a pocket the tile
// drops into, a ledge (or solid back) it rests on, and a keyhole hanger cut
// into the back of the top rail. The frame prints face-up with its back on
// the bed, so geometry is in millimetres, Z up, back at z = 0, centred on XY.
//
// The body is one swept surface: a cross-section profile (inset from the outer
// edge, height) is placed on rounded-rectangle rings that all share the same
// sample layout, so neighbouring rings stitch into clean quads. Textures and
// the nameplate displace the front face's vertices in Z.

import * as THREE from "three";
import { extrudePlates, layoutTexts, plateFade, type FrameText } from "../frameText";
import { distToPoly, fitOutline, isBoxOutline, offsetOutline, pointInPoly, shapedRings, type Pt, type ShapedRings } from "./frameShape";

export type FrameProfile =
  | "flat"
  | "chamfer"
  | "rounded"
  | "stepped"
  | "cove"
  // Pro
  | "bevel"
  | "scoop"
  | "ogee"
  | "bead"
  | "tiered";
export type LabelFont =
  | "sans"
  | "serif"
  | "mono"
  | "elegant"
  | "roman"
  | "tall"
  | "condensed"
  | "script"
  | "brush"
  | "retro"
  | "marker"
  | "tech";
export type FrameTexture =
  | "smooth"
  | "wood"
  | "reeded"
  | "crackle"
  | "hammered"
  | "knurl"
  // Pro
  | "leaves"
  | "waves"
  | "honeycomb"
  | "brick"
  | "weave"
  | "stars"
  | "custom"; // the user's own SVG/PNG, in FrameOptions.pattern

export type FrameOptions = {
  border: number; // rail width, mm
  depth: number; // total thickness, mm
  radius: number; // outer corner radius, mm (≤ border)
  profile: FrameProfile;
  texture: FrameTexture;
  textureDepth: number; // mm carved into the face
  textureScale: number; // 1 = default pattern size
  back: "open" | "solid";
  lip: number; // ledge the tile rests on, open back only, mm
  backThickness: number; // ledge / back panel thickness, mm
  clearance: number; // gap around the tile on each side, mm
  hanger: boolean;
  /** Lines of raised lettering, each placed on a rail by the user. */
  texts: FrameText[];
  labelColor: string; // the look's colour for letters (new texts start with it)
  labelFont: LabelFont; // the look's font for letters
  color: string;
  /** texture "custom": the user's pattern image as a data URL (SVG or PNG), "" for none. */
  pattern: string;
};

export const FRAME_DEFAULTS: FrameOptions = {
  border: 15,
  depth: 20,
  radius: 0,
  profile: "flat",
  texture: "smooth",
  textureDepth: 0.6,
  textureScale: 1,
  back: "open",
  lip: 10,
  backThickness: 1.5,
  clearance: 0.3,
  hanger: true,
  texts: [],
  labelColor: "#FFFFFF",
  labelFont: "sans",
  color: "#000000",
  pattern: "",
};

export const PROFILE_LABELS: Record<FrameProfile, string> = {
  flat: "Flat",
  chamfer: "Chamfer",
  rounded: "Rounded",
  stepped: "Stepped",
  cove: "Cove",
  bevel: "Bevel",
  scoop: "Scoop",
  ogee: "Ogee",
  bead: "Bead",
  tiered: "Tiered",
};

export const TEXTURE_LABELS: Record<FrameTexture, string> = {
  smooth: "Smooth",
  wood: "Wood grain",
  reeded: "Lines",
  crackle: "Cracks",
  hammered: "Hammered",
  knurl: "Diamond",
  leaves: "Leaves",
  waves: "Waves",
  honeycomb: "Honeycomb",
  brick: "Brick",
  weave: "Weave",
  stars: "Stars",
  custom: "Your pattern",
};

export const FONT_LABELS: Record<LabelFont, string> = {
  sans: "Sans",
  serif: "Serif",
  mono: "Mono",
  elegant: "Elegant",
  roman: "Roman",
  tall: "Tall",
  condensed: "Condensed",
  script: "Script",
  brush: "Brush",
  retro: "Retro",
  marker: "Marker",
  tech: "Tech",
};

/**
 * Font for each label style: [CSS weight, family list]. The web fonts are
 * self-hosted (@fontsource, imported in src/main.tsx), so they work under
 * MakerLab's CSP; system fonts back them up.
 */
export const LABEL_FONTS: Record<LabelFont, [number, string]> = {
  sans: [700, '"Instrument Sans", "Helvetica Neue", Arial, sans-serif'],
  serif: [700, 'Georgia, "Times New Roman", serif'],
  mono: [700, '"Space Mono", Menlo, Consolas, monospace'],
  elegant: [700, '"Playfair Display", Georgia, serif'],
  roman: [700, '"Cinzel", Georgia, serif'],
  tall: [400, '"Bebas Neue", Impact, sans-serif'],
  condensed: [700, '"Oswald", "Arial Narrow", sans-serif'],
  script: [700, '"Dancing Script", cursive'],
  brush: [400, '"Pacifico", cursive'],
  retro: [400, '"Lobster", cursive'],
  marker: [400, '"Permanent Marker", cursive'],
  tech: [700, '"Orbitron", sans-serif'],
};

const fontCss = (f: LabelFont, px: number) => `${LABEL_FONTS[f][0]} ${px.toFixed(1)}px ${LABEL_FONTS[f][1]}`;

/** Web fonts load lazily: make sure the label's font is ready before drawing it on a canvas. */
async function ensureFont(f: LabelFont) {
  if (typeof document === "undefined" || !document.fonts) return;
  try {
    await document.fonts.load(fontCss(f, 48));
  } catch {
    /* falls back to the next family in the list */
  }
}

/** Letters stand this far proud of the frame face, mm (four 0.2 mm layers). */
const LABEL_RAISE = 0.8;

/** Narrowest rail that still has room for the keyhole and its walls. */
export const MIN_HANGER_BORDER = 15;

export type FrameSize = {
  w: number;
  d: number;
  h: number;
  opening: { w: number; d: number };
  /** Open back: a centred rectangle that fits inside the ledge (for the slicer's prime tower). */
  window?: { w: number; d: number };
  /** The frame follows the model's outline instead of a rectangle. */
  shaped?: boolean;
};

export function frameSize(tile: { w: number; d: number }, o: FrameOptions): FrameSize {
  const ow = tile.w + o.clearance * 2;
  const od = tile.d + o.clearance * 2;
  return { w: ow + o.border * 2, d: od + o.border * 2, h: o.depth, opening: { w: ow, d: od } };
}

/** Height above the frame's back where the tile's base sits. */
export const seatHeight = (o: FrameOptions) => o.backThickness;

/* ── Textures ─────────────────────────────────────────────────────────── */

function hash(x: number, y: number) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

function valueNoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves = 4) {
  let v = 0, amp = 0.5, f = 1;
  for (let i = 0; i < octaves; i++) {
    v += amp * valueNoise(x * f, y * f);
    f *= 2;
    amp *= 0.5;
  }
  return v;
}

/** Distances to the nearest and second-nearest feature point of a jittered grid. */
function worley(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let f1 = Infinity, f2 = Infinity;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = ix + i, cy = iy + j;
      const px = cx + hash(cx, cy), py = cy + hash(cy * 1.7, cx * 0.3);
      const dd = Math.hypot(px - x, py - y);
      if (dd < f1) {
        f2 = f1;
        f1 = dd;
      } else if (dd < f2) f2 = dd;
    }
  }
  return [f1, f2];
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Surface height in [0, 1] (1 = the untouched face) at a point on the frame.
 * `along` runs down the length of the rail the point is on and `across` over
 * its width, so grain and lines follow each rail and meet at mitred corners.
 */
export function textureHeight(
  t: FrameTexture,
  x: number,
  y: number,
  along: number,
  across: number,
  scale: number,
  custom?: PatternSampler | null
) {
  const s = Math.max(0.25, scale);
  const fract = (v: number) => v - Math.floor(v);
  switch (t) {
    case "smooth":
      return 1;
    case "custom": {
      // The user's image, tiled along each rail like the other patterns.
      if (!custom) return 1;
      const tile = 12 * s;
      return custom(fract(along / tile), fract(across / tile));
    }
    case "leaves": {
      // A garland of raised leaves, tilted alternately, each with a carved midrib.
      const p = 6 * s;
      const row = Math.floor(across / p);
      const u = along / p + (row % 2 ? 0.5 : 0);
      const cx = fract(u) - 0.5, cy = fract(across / p) - 0.5;
      const tilt = (Math.floor(u) % 2 ? 1 : -1) * 0.6;
      const lx = cx * Math.cos(tilt) - cy * Math.sin(tilt);
      const ly = cx * Math.sin(tilt) + cy * Math.cos(tilt);
      // Leaf = lens where two circles overlap: 0.84 long, 0.32 wide.
      const R = 0.631, d = 0.471;
      const inside = Math.min(R - Math.hypot(lx, ly - d), R - Math.hypot(lx, ly + d));
      const leaf = smooth(-0.015, 0.03, inside);
      const vein = (1 - smooth(0.0, 0.025, Math.abs(ly))) * (1 - smooth(0.3, 0.36, Math.abs(lx)));
      return 0.15 + 0.85 * leaf * (1 - 0.45 * vein);
    }
    case "waves": {
      // Rolling ridges along the rail.
      const p = 3.2 * s;
      const v = across / p + 0.3 * Math.sin((along / (2.6 * p)) * Math.PI * 2);
      return 0.5 + 0.5 * Math.sin(v * Math.PI * 2);
    }
    case "honeycomb": {
      // Raised hexagonal cells with carved walls.
      const size = 4 * s;
      const px = along / size, py = across / size;
      const rx = 1, ry = Math.sqrt(3);
      const ax = ((px % rx) + rx) % rx - rx / 2, ay = ((py % ry) + ry) % ry - ry / 2;
      const bx = (((px - rx / 2) % rx) + rx) % rx - rx / 2, by = (((py - ry / 2) % ry) + ry) % ry - ry / 2;
      const [gx, gy] = ax * ax + ay * ay < bx * bx + by * by ? [ax, ay] : [bx, by];
      const dh = Math.max(Math.abs(gx), Math.abs(gx) * 0.5 + Math.abs(gy) * 0.866);
      return 1 - smooth(0.4, 0.48, dh);
    }
    case "brick": {
      // Running-bond bricks with carved mortar joints.
      const h = 3 * s, w = 6.5 * s;
      const row = Math.floor(across / h);
      const bx = fract(along / w + (row % 2 ? 0.5 : 0)), by = fract(across / h);
      const joint = Math.min(Math.min(bx, 1 - bx) * w, Math.min(by, 1 - by) * h);
      return smooth(0.2, 0.45, joint);
    }
    case "weave": {
      // Basket weave: blocks of strands alternating direction.
      const c = 3.5 * s;
      const i = Math.floor(along / c), j = Math.floor(across / c);
      const lx = fract(along / c), ly = fract(across / c);
      const strands = 3;
      const v = (i + j) % 2 ? ly : lx;
      const strand = Math.sin(fract(v * strands) * Math.PI);
      const edge = Math.min(lx, 1 - lx, ly, 1 - ly);
      return 0.25 + 0.75 * Math.pow(strand, 0.6) * smooth(0, 0.06, edge);
    }
    case "stars": {
      // Five-pointed stars on a staggered grid.
      const p = 6 * s;
      const row = Math.floor(across / p);
      const cx = fract(along / p + (row % 2 ? 0.5 : 0)) - 0.5, cy = fract(across / p) - 0.5;
      const r = Math.hypot(cx, cy);
      const a = Math.atan2(cy, cx) + Math.PI / 2;
      const k = Math.cos(((((a / (Math.PI * 2 / 5)) % 1) + 1) % 1 - 0.5) * (Math.PI * 2 / 5));
      // Radius of the star outline at this angle, between the inner and outer points.
      const outer = 0.34, inner = 0.14;
      const edgeR = inner + (outer - inner) * Math.pow(Math.max(0, (k - Math.cos(Math.PI / 5)) / (1 - Math.cos(Math.PI / 5))), 1.6);
      return 0.25 + 0.75 * (1 - smooth(edgeR - 0.02, edgeR + 0.02, r));
    }
    case "wood": {
      // Growth rings: stripes along the rail, bent by low-frequency noise,
      // with fine fibre streaks running the same way.
      const warp = 2.2 * fbm(along * 0.025 / s, across * 0.18 / s, 3) + 0.6 * fbm(along * 0.12 / s, across * 0.6 / s, 2);
      const ring = 0.5 + 0.5 * Math.sin(((across / (1.9 * s)) + warp * 2.4) * Math.PI);
      const fibre = valueNoise(along * 0.35 / s, across * 3.2 / s);
      return Math.min(1, 0.25 + 0.75 * Math.pow(ring, 0.55) * (0.78 + 0.22 * fibre));
    }
    case "reeded": {
      // Rounded flutes running along each rail.
      const p = 1.8 * s;
      const f = (((across / p) % 1) + 1) % 1;
      return Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2));
    }
    case "crackle": {
      // Thin cracks along cell borders; a little noise breaks up the cells.
      const cell = 7 * s;
      const nx = x / cell + 0.35 * fbm(x * 0.08 / s, y * 0.08 / s, 2);
      const ny = y / cell + 0.35 * fbm(y * 0.08 / s + 9, x * 0.08 / s, 2);
      const [f1, f2] = worley(nx, ny);
      return smooth(0.02, 0.09, f2 - f1);
    }
    case "hammered": {
      const cell = 4.5 * s;
      const [f1] = worley(x / cell, y / cell);
      return Math.min(1, 0.15 + f1 * f1 * 1.6);
    }
    case "knurl": {
      // Diamond pyramids, like a knurled grip.
      const p = 2.4 * s;
      const tri = (v: number) => Math.abs(((((v / p) % 1) + 1) % 1) * 2 - 1);
      return 1 - Math.min(tri(x + y), tri(x - y));
    }
  }
}

/** A tiled pattern: (u, v) in [0, 1) → surface height in [0, 1]. */
export type PatternSampler = (u: number, v: number) => number;

const patternCache = new Map<string, Promise<PatternSampler>>();

/**
 * The user's pattern image as a height map. Dark (inked) areas are carved
 * into the face, light or transparent areas stay at the surface — so a logo
 * or motif drawn in black is engraved into the frame. SVGs are drawn as
 * images (no scripts run), then sampled at 256×256 with bilinear filtering.
 */
export function loadPattern(dataUrl: string): Promise<PatternSampler> {
  let p = patternCache.get(dataUrl);
  if (!p) {
    p = (async () => {
      const img = new Image();
      img.decoding = "async";
      img.src = dataUrl;
      await img.decode();
      const N = 256;
      const c = document.createElement("canvas");
      c.width = c.height = N;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("No 2D canvas");
      // Fit the whole image in the tile, keeping its proportions.
      const k = Math.min(N / (img.naturalWidth || N), N / (img.naturalHeight || N));
      const w = (img.naturalWidth || N) * k, h = (img.naturalHeight || N) * k;
      ctx.drawImage(img, (N - w) / 2, (N - h) / 2, w, h);
      const data = ctx.getImageData(0, 0, N, N).data;
      const H = new Float32Array(N * N);
      for (let i = 0; i < N * N; i++) {
        const a = data[i * 4 + 3] / 255;
        const lum = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
        H[i] = 1 - a * (1 - lum); // inked → carved (0), paper/transparent → face (1)
      }
      return (u: number, v: number) => {
        const x = u * N - 0.5, y = (1 - v) * N - 0.5;
        const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
        const at = (i: number, j: number) => H[(((j % N) + N) % N) * N + (((i % N) + N) % N)];
        const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
        const bot = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
        return top * (1 - fy) + bot * fy;
      };
    })();
    patternCache.set(dataUrl, p);
    p.catch(() => patternCache.delete(dataUrl));
  }
  return p;
}

/* ── Profile ──────────────────────────────────────────────────────────── */

/** One cross-section point: inset from the outer edge, height above the back. */
type PP = { u: number; z: number; face?: boolean };

/** Outer side and front face, from the back's outer edge to the pocket's rim. */
function frontProfile(o: FrameOptions): PP[] {
  const B = o.border, D = o.depth;
  const c = Math.min(B * 0.3, D * 0.3, 4);
  switch (o.profile) {
    case "flat":
      return [{ u: 0, z: 0 }, { u: 0, z: D, face: true }, { u: B, z: D, face: true }];
    case "chamfer":
      return [{ u: 0, z: 0 }, { u: 0, z: D - c }, { u: c, z: D, face: true }, { u: B, z: D, face: true }];
    case "rounded": {
      const R = Math.min(B * 0.45, D * 0.45, 6);
      const pts: PP[] = [{ u: 0, z: 0 }, { u: 0, z: D - R }];
      for (let k = 1; k <= 10; k++) {
        const a = (k / 10) * (Math.PI / 2);
        pts.push({ u: R - R * Math.cos(a), z: D - R + R * Math.sin(a), face: k === 10 });
      }
      pts.push({ u: B, z: D, face: true });
      return pts;
    }
    case "stepped": {
      const step = Math.min(2.5, D * 0.2);
      const m = B * 0.5;
      return [
        { u: 0, z: 0 },
        { u: 0, z: D, face: true },
        { u: m, z: D, face: true },
        { u: m, z: D - step },
        { u: m + 0.01, z: D - step, face: true },
        { u: B, z: D - step, face: true },
      ];
    }
    case "cove": {
      // Flat outer band, then a concave sweep down toward the opening.
      const h = Math.min(4, D * 0.3);
      const m = B * 0.35;
      const pts: PP[] = [{ u: 0, z: 0 }, { u: 0, z: D, face: true }, { u: m, z: D, face: true }];
      for (let k = 1; k <= 12; k++) {
        const t = k / 12;
        pts.push({ u: m + t * (B - m), z: D - h * Math.sqrt(1 - (1 - t) ** 2), face: true });
      }
      return pts;
    }
    case "bevel": {
      // Face slopes down from a flat outer band toward the picture.
      const h = Math.min(5, D * 0.35);
      const m = B * 0.3;
      return [{ u: 0, z: 0 }, { u: 0, z: D, face: true }, { u: m, z: D, face: true }, { u: B, z: D - h, face: true }];
    }
    case "scoop": {
      // A shallow channel across the middle of the rail, flat bands either side.
      const h = Math.min(3, D * 0.25);
      const a = B * 0.3, b = B * 0.85;
      const pts: PP[] = [{ u: 0, z: 0 }, { u: 0, z: D, face: true }, { u: a, z: D, face: true }];
      for (let k = 1; k < 12; k++) {
        const t = k / 12;
        pts.push({ u: a + t * (b - a), z: D - h * Math.sin(t * Math.PI), face: true });
      }
      pts.push({ u: b, z: D, face: true }, { u: B, z: D, face: true });
      return pts;
    }
    case "ogee": {
      // Classic S-curve moulding: flat outer band, then convex into concave.
      const h = Math.min(4.5, D * 0.3);
      const m = B * 0.3;
      const pts: PP[] = [{ u: 0, z: 0 }, { u: 0, z: D, face: true }, { u: m, z: D, face: true }];
      for (let k = 1; k <= 16; k++) {
        const t = k / 16;
        pts.push({ u: m + t * (B - m), z: D - h * (0.5 - 0.5 * Math.cos(t * Math.PI)), face: true });
      }
      return pts;
    }
    case "bead": {
      // Flat face with a half-round bead along the inner edge.
      const r = Math.min(B * 0.16, D * 0.2, 2.5);
      const top = D - r;
      const pts: PP[] = [{ u: 0, z: 0 }, { u: 0, z: top, face: true }, { u: B - 2 * r, z: top, face: true }];
      for (let k = 1; k <= 12; k++) {
        const a = Math.PI - (k / 12) * Math.PI;
        pts.push({ u: B - r + r * Math.cos(a), z: top + r * Math.sin(a), face: true });
      }
      return pts;
    }
    case "tiered": {
      // Three steps down toward the picture, like an Art Deco frame.
      const step = Math.min(2, D * 0.15);
      const t1 = B / 3, t2 = (2 * B) / 3;
      return [
        { u: 0, z: 0 },
        { u: 0, z: D, face: true },
        { u: t1, z: D, face: true },
        { u: t1, z: D - step },
        { u: t1 + 0.01, z: D - step, face: true },
        { u: t2, z: D - step, face: true },
        { u: t2, z: D - 2 * step },
        { u: t2 + 0.01, z: D - 2 * step, face: true },
        { u: B, z: D - 2 * step, face: true },
      ];
    }
  }
}

/** Splits long face segments so the texture has vertices to move. */
function densify(pts: PP[], step: number): PP[] {
  const out: PP[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (a.face && b.face) {
      const len = Math.hypot(b.u - a.u, b.z - a.z);
      const n = Math.ceil(len / step);
      for (let k = 1; k < n; k++) out.push({ u: a.u + ((b.u - a.u) * k) / n, z: a.z + ((b.z - a.z) * k) / n, face: true });
    }
    out.push(b);
  }
  return out;
}

/* ── Rings ────────────────────────────────────────────────────────────── */

type Layout = { nx: number; ny: number; m: number };

/** Rounded rectangle sampled with a fixed layout: every ring has the same
 *  point count, so ring i and ring i+1 stitch index for index. */
function ring(hw: number, hd: number, rad: number, L: Layout): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const sx = hw - rad, sy = hd - rad;
  const arc = (cx: number, cy: number, a0: number) => {
    for (let k = 0; k <= L.m; k++) {
      const a = a0 + (k / L.m) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + rad * Math.cos(a), cy + rad * Math.sin(a)));
    }
  };
  const side = (ax: number, ay: number, bx: number, by: number, n: number) => {
    for (let k = 1; k < n; k++) pts.push(new THREE.Vector2(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n));
  };
  arc(sx, sy, 0);
  side(sx, hd, -sx, hd, L.nx);
  arc(-sx, sy, Math.PI / 2);
  side(-hw, sy, -hw, -sy, L.ny);
  arc(-sx, -sy, Math.PI);
  side(-sx, -hd, sx, -hd, L.nx);
  arc(sx, -sy, (3 * Math.PI) / 2);
  side(hw, -sy, hw, sy, L.ny);
  return pts;
}

/* ── Nameplate ────────────────────────────────────────────────────────── */

/** Usable band of the bottom rail for letters: [inset from outer edge, width]. */
function labelBand(o: FrameOptions): [number, number] {
  const B = o.border, D = o.depth;
  switch (o.profile) {
    case "stepped":
      return [0, B * 0.5]; // the raised outer step
    case "cove":
      return [0, B * 0.35]; // the flat outer band, before the sweep down
    case "bevel":
    case "scoop":
    case "ogee":
      return [0, B * 0.3]; // the flat outer band
    case "bead": {
      const r = Math.min(B * 0.16, D * 0.2, 2.5);
      return [0, B - 2 * r]; // the flat face, short of the bead
    }
    case "tiered":
      return [0, B / 3]; // the top step
    case "chamfer": {
      const c = Math.min(B * 0.3, D * 0.3, 4);
      return [c, B - c];
    }
    case "rounded": {
      const R = Math.min(B * 0.45, D * 0.45, 6);
      return [R, B - R];
    }
    default:
      return [0, B];
  }
}

/** Largest letter height that fits the rail. */
export const maxLabelSize = (o: FrameOptions) => Math.max(2, labelBand(o)[1] * 0.75);
/** Letter height used when the user hasn't picked one. */
export const autoLabelSize = (o: FrameOptions) => Math.max(2, labelBand(o)[1] * 0.42);

/* ── Build ────────────────────────────────────────────────────────────── */

export type FrameBuild = {
  geometry: THREE.BufferGeometry;
  /** Each text's letters as a separate solid, printed in its own colour. */
  texts: { id: string; color: string; geometry: THREE.BufferGeometry }[];
  /** Half width / depth of the frame, mm: texts are placed as fractions of it. */
  half: [number, number];
  size: FrameSize;
};

/**
 * @param outline The model's outline (any scale; x right, y up as seen from the
 *   front). A frame for a round, heart, star… model follows it; a rectangle, or
 *   no outline, gives the classic rectangular frame.
 */
export async function buildFrame(tile: { w: number; d: number }, o: FrameOptions, outline?: Pt[] | null): Promise<FrameBuild> {
  let size = frameSize(tile, o);
  const hw = size.w / 2, hd = size.d / 2;
  const B = o.border;
  const r = Math.min(Math.max(0, o.radius), B);
  const detailed = o.texture !== "smooth";
  const step = detailed ? 0.4 : 2;

  // Shaped frame: rings are offsets of the model's outline (lib/frameShape.ts).
  let S: ShapedRings | null = null;
  if (outline && outline.length >= 3 && !isBoxOutline(outline)) {
    const opening = offsetOutline(fitOutline(outline, tile.w, tile.d), o.clearance);
    S = opening ? shapedRings(opening, B, step) : null;
  }

  // Cross-section, as one closed loop for an open back, or open with two caps
  // (pocket floor, back panel) for a solid back.
  const front = frontProfile(o);
  const rimZ = front[front.length - 1].z;
  const T = o.backThickness;
  let loop: PP[];
  const solid = o.back === "solid";
  if (solid) {
    loop = [{ u: B, z: T }, { u: B, z: rimZ }, ...front.slice().reverse()];
  } else {
    let lip = Math.min(o.lip, Math.min(size.opening.w, size.opening.d) / 2 - 5);
    // A shaped opening narrows faster (star points): shrink the ledge until it stays one piece.
    while (S && lip > 2 && !S.ring(B + lip)) lip /= 2;
    if (S && !S.ring(B + lip)) S = null;
    loop = [...front, { u: B, z: T }, { u: B + lip, z: T }, { u: B + lip, z: 0 }];
  }
  // A repeated point would make a zero-width strip of slivers.
  loop = densify(loop, step).filter((p, i, a) => i === 0 || Math.hypot(p.u - a[i - 1].u, p.z - a[i - 1].z) > 1e-6);
  // Face arc length from each end, for fading the texture out at the edges.
  const faceIdx = loop.map((p, i) => (p.face ? i : -1)).filter((i) => i >= 0);
  const faceDist = new Map<number, number>();
  {
    let acc = 0;
    const along: number[] = [];
    for (let k = 0; k < faceIdx.length; k++) {
      if (k) acc += Math.hypot(loop[faceIdx[k]].u - loop[faceIdx[k - 1]].u, loop[faceIdx[k]].z - loop[faceIdx[k - 1]].z);
      along.push(acc);
    }
    faceIdx.forEach((i, k) => faceDist.set(i, Math.min(along[k], acc - along[k])));
  }

  const L: Layout = {
    nx: Math.max(1, Math.ceil((2 * (hw - r)) / step)),
    ny: Math.max(1, Math.ceil((2 * (hd - r)) / step)),
    m: Math.max(r > 0 ? 12 : 1, Math.ceil(((Math.PI / 2) * r) / step)),
  };

  // Letters sit on the flat band of the rail nearest where the user put them
  // (on a shaped frame, turned to follow its outline).
  const [bandU, bandW] = labelBand(o);
  for (const f of new Set(o.texts.filter((t) => t.text.trim()).map((t) => t.font))) await ensureFont(f as LabelFont);
  const fontOf = (font: string, px: number) => fontCss((font in LABEL_FONTS ? font : "sans") as LabelFont, px);
  const capOf = (t: FrameText) => Math.min(t.size > 0 ? t.size : autoLabelSize(o), maxLabelSize(o));
  const plates = S
    ? layoutTexts(o.texts, S.ring(bandU)!, S.ring(bandU + bandW)!, [hw, hd], capOf, fontOf)
    : layoutTexts(
        o.texts,
        ring(hw - bandU, hd - bandU, Math.max(0, r - bandU), L),
        ring(hw - bandU - bandW, hd - bandU - bandW, Math.max(0, r - bandU - bandW), L),
        [hw, hd],
        capOf,
        fontOf
      );
  // The user's own pattern; a missing or unreadable one leaves the face smooth.
  const custom = o.texture === "custom" && o.pattern ? await loadPattern(o.pattern).catch(() => null) : null;
  const amp = o.texture === "smooth" || (o.texture === "custom" && !custom) ? 0 : Math.max(0, o.textureDepth);

  const pos: number[] = [];
  const rings: number[][] = [];
  const vert = (x: number, y: number, z: number) => {
    pos.push(x, y, z);
    return pos.length / 3 - 1;
  };

  loop.forEach((p, li) => {
    const pts = S ? S.ring(p.u)! : ring(hw - p.u, hd - p.u, Math.max(0, r - p.u), L);
    const fade = p.face ? smooth(0, 1.2, faceDist.get(li) ?? 0) : 0;
    const idx: number[] = [];
    let last: THREE.Vector2 | null = null;
    for (let k = 0; k < pts.length; k++) {
      const q = pts[k];
      // Square corners collapse a corner's samples onto one point: share it,
      // so no zero-area triangles reach the slicer.
      if (last && last.distanceToSquared(q) < 1e-12) {
        idx.push(idx[idx.length - 1]);
        continue;
      }
      last = q;
      let z = p.z;
      if (p.face && fade > 0) {
        let along: number, across: number;
        if (S) {
          // Around a shaped rail: distance along the edge, and inset from it.
          along = S.angles[k] * S.radius;
          across = p.u;
        } else {
          const dx = hw - Math.abs(q.x), dy = hd - Math.abs(q.y);
          const onRail = dy < dx; // top/bottom rail vs left/right stile (mitred)
          along = onRail ? q.x : q.y;
          across = onRail ? dy : dx;
        }
        let a = amp;
        // A smooth band under the letters keeps them readable on any texture.
        if (plates.length) a *= plateFade(plates, q.x, q.y);
        if (a > 0) z -= a * (1 - textureHeight(o.texture, q.x, q.y, along, across, o.textureScale, custom)) * fade;

      }
      idx.push(vert(q.x, q.y, z));
    }
    // The first and last samples may also coincide.
    if (pts[0].distanceToSquared(pts[pts.length - 1]) < 1e-12) idx[idx.length - 1] = idx[0];
    rings.push(idx);
  });

  const index: number[] = [];
  const tri = (a: number, b: number, c: number) => {
    if (a !== b && b !== c && a !== c) index.push(a, b, c);
  };
  const N = rings[0].length;
  // Rings run counter-clockwise; walking the open-back profile outward-first
  // gives outward normals, the solid-back profile runs the other way.
  const strip = (A: number[], Bn: number[]) => {
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N;
      if (solid) {
        tri(A[j], Bn[j1], A[j1]);
        tri(A[j], Bn[j], Bn[j1]);
      } else {
        tri(A[j], A[j1], Bn[j1]);
        tri(A[j], Bn[j1], Bn[j]);
      }
    }
  };
  for (let i = 0; i + 1 < rings.length; i++) strip(rings[i], rings[i + 1]);

  /** Flat face at a ring-loop's height: outer loop minus holes, facing up or down. */
  const cap = (outer: number[], holes: number[][], up: boolean) => {
    const clean = (l: number[]) => l.filter((v, i) => v !== l[(i + l.length - 1) % l.length]);
    const loops = [clean(outer), ...holes.map(clean)];
    const v2 = (i: number) => new THREE.Vector2(pos[i * 3], pos[i * 3 + 1]);
    const flat = loops.flat();
    const faces = THREE.ShapeUtils.triangulateShape(loops[0].map(v2), loops.slice(1).map((l) => l.map(v2)));
    for (const [a, b, c] of faces) {
      const A = flat[a], Bv = flat[b], C = flat[c];
      const cross =
        (pos[Bv * 3] - pos[A * 3]) * (pos[C * 3 + 1] - pos[A * 3 + 1]) -
        (pos[Bv * 3 + 1] - pos[A * 3 + 1]) * (pos[C * 3] - pos[A * 3]);
      if (cross > 0 === up) tri(A, Bv, C);
      else tri(A, C, Bv);
    }
  };

  const backRing = solid ? rings[rings.length - 1] : rings[0];
  const backHoles: number[][] = solid ? [] : [rings[rings.length - 1]];
  let hanger = o.hanger && B >= MIN_HANGER_BORDER && o.depth >= 10;
  let hangX = 0, hangY = hd - B / 2;
  if (hanger && S) {
    // Top of a shaped rail, straight up from the centre — if the keyhole's
    // pocket fits there (a star's thin point may not have room).
    const out0 = S.ring(0)!, inB = S.ring(B)!;
    hangX = S.centre[0];
    hangY = (out0[S.up].y + inB[S.up].y) / 2;
    for (const [x, y] of [[-5.25, -7], [5.25, -7], [5.25, 7], [-5.25, 7], [0, -7], [0, 7], [-5.25, 0], [5.25, 0]]) {
      const px = hangX + x, py = hangY + y;
      if (!pointInPoly(px, py, out0) || pointInPoly(px, py, inB)) hanger = false;
    }
  }
  if (hanger) backHoles.push(keyhole(hangX, hangY, o, vert, tri));
  cap(backRing, backHoles, false);
  if (solid) cap(rings[0], [], true); // pocket floor

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  if (signedVolume(g) < 0) flip(g);
  g.computeVertexNormals();

  // Face height under the letters, from the profile (the texture is smoothed
  // away under them), by the inset from the outer edge.
  const faceZ = (u: number) => {
    let z = -Infinity;
    for (let i = 1; i < front.length; i++) {
      const a = front[i - 1], b = front[i];
      if (u < Math.min(a.u, b.u) - 1e-6 || u > Math.max(a.u, b.u) + 1e-6) continue;
      z = Math.max(z, b.u === a.u ? Math.max(a.z, b.z) : a.z + ((b.z - a.z) * (u - a.u)) / (b.u - a.u));
    }
    return z;
  };
  const out0 = S ? S.ring(0)! : null;
  const insetAt = (x: number, y: number) =>
    out0 ? distToPoly(x, y, out0) : Math.min(hw - Math.abs(x), hd - Math.abs(y));
  const texts = extrudePlates(plates, (x, y) => faceZ(Math.max(0, Math.min(B, insetAt(x, y)))), LABEL_RAISE);
  if (S) size = shapedSize(S, loop[loop.length - 1].u, o, B);
  else if (o.back === "open") size = { ...size, window: { w: size.opening.w - o.lip * 2, d: size.opening.d - o.lip * 2 } };
  return { geometry: g, texts, size, half: [hw, hd] };

  /**
   * Keyhole hanger in the back of the top rail: a round entry for a screw
   * head, a narrow slot the shank slides up into, and a pocket behind for the
   * head. Hung up, the frame drops so the screw rests at the top of the slot.
   * Builds the walls, pocket floor and ceiling; returns the outline at z = 0
   * for the back face to leave open.
   */
  function keyhole(
    cx: number,
    railY: number,
    opt: FrameOptions,
    vtx: (x: number, y: number, z: number) => number,
    t: (a: number, b: number, c: number) => void
  ): number[] {
    const lipZ = 2; // material in front of the screw head
    const topZ = lipZ + Math.min(4, opt.depth - lipZ - 4);
    const R = 3.8, w = 1.8; // entry radius, slot half-width
    const yc = railY - 1.8, ys = railY + 3.8; // entry centre, slot top
    const h = Math.sqrt(R * R - w * w);
    const alpha = Math.atan2(h, w);
    const outline: [number, number][] = [];
    // Entry circle, the long way round from the slot's right side to its left.
    for (let k = 0; k <= 40; k++) {
      const a = alpha - (k / 40) * (Math.PI + 2 * alpha);
      outline.push([cx + R * Math.cos(a), yc + R * Math.sin(a)]);
    }
    // Up the slot and round its top.
    for (let k = 0; k <= 12; k++) {
      const a = Math.PI - (k / 12) * Math.PI;
      outline.push([cx + w * Math.cos(a), ys + w * Math.sin(a)]);
    }
    const pocket: [number, number][] = [
      [cx - 4.25, railY - 6],
      [cx + 4.25, railY - 6],
      [cx + 4.25, railY + 6],
      [cx - 4.25, railY + 6],
    ];
    const ccw = (l: [number, number][]) => {
      let a = 0;
      for (let i = 0; i < l.length; i++) {
        const [x1, y1] = l[i], [x2, y2] = l[(i + 1) % l.length];
        a += x1 * y2 - x2 * y1;
      }
      return a > 0 ? l : l.slice().reverse();
    };
    const K = ccw(outline), P = ccw(pocket);
    const K0 = K.map(([x, y]) => vtx(x, y, 0));
    const K1 = K.map(([x, y]) => vtx(x, y, lipZ));
    const P1 = P.map(([x, y]) => vtx(x, y, lipZ));
    const P2 = P.map(([x, y]) => vtx(x, y, topZ));
    // Walls face into the cut-out (left of each counter-clockwise edge).
    const walls = (lo: number[], hi: number[]) => {
      for (let j = 0; j < lo.length; j++) {
        const j1 = (j + 1) % lo.length;
        t(lo[j], hi[j], hi[j1]);
        t(lo[j], hi[j1], lo[j1]);
      }
    };
    walls(K0, K1);
    walls(P1, P2);
    cap(P1, [K1], true); // ledge the screw head hooks behind
    cap(P2, [], false); // pocket ceiling
    return K0;
  }
}

/** Outer size, opening and ledge window of a shaped frame, from its rings. */
function shapedSize(S: ShapedRings, innerU: number, o: FrameOptions, B: number): FrameSize {
  const box = (l: THREE.Vector2[]) => {
    const b = new THREE.Box2().setFromPoints(l);
    return { w: b.max.x - b.min.x, d: b.max.y - b.min.y };
  };
  const outer = box(S.ring(0)!);
  const opening = box(S.ring(B)!);
  let window: FrameSize["window"];
  if (o.back === "open") {
    // Largest rectangle (opening's proportions) centred on the frame, inside the ledge.
    const ledge = S.ring(innerU)!;
    const cx = 0, cy = 0;
    const fits = (f: number) => {
      const w = opening.w * f, d = opening.d * f;
      for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        for (const [x, y] of [
          [cx - w / 2 + w * t, cy - d / 2],
          [cx - w / 2 + w * t, cy + d / 2],
          [cx - w / 2, cy - d / 2 + d * t],
          [cx + w / 2, cy - d / 2 + d * t],
        ]) {
          if (!pointInPoly(x, y, ledge)) return false;
        }
      }
      return true;
    };
    let lo = 0, hi = 1;
    for (let k = 0; k < 14; k++) {
      const m = (lo + hi) / 2;
      if (fits(m)) lo = m;
      else hi = m;
    }
    window = { w: opening.w * lo, d: opening.d * lo };
  }
  return { w: outer.w, d: outer.d, h: o.depth, opening, window, shaped: true };
}

function signedVolume(g: THREE.BufferGeometry) {
  const p = g.getAttribute("position");
  const idx = g.index!.array;
  let v = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    v +=
      p.getX(a) * (p.getY(b) * p.getZ(c) - p.getZ(b) * p.getY(c)) -
      p.getY(a) * (p.getX(b) * p.getZ(c) - p.getZ(b) * p.getX(c)) +
      p.getZ(a) * (p.getX(b) * p.getY(c) - p.getY(b) * p.getX(c));
  }
  return v / 6;
}

function flip(g: THREE.BufferGeometry) {
  const idx = g.index!.array as Uint32Array | Uint16Array;
  for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  g.index!.needsUpdate = true;
}

/** STL bytes of a frame (and its letters), ready for a slicer. STL has no
 *  colours, so the letters print in the frame's filament. */
export async function frameSTL(parts: THREE.BufferGeometry[]): Promise<Blob> {
  const { STLExporter } = await import("three/examples/jsm/exporters/STLExporter.js");
  const group = new THREE.Group();
  for (const g of parts) group.add(new THREE.Mesh(g));
  const data = new STLExporter().parse(group, { binary: true }) as DataView;
  return new Blob([data.buffer as ArrayBuffer], { type: "model/stl" });
}
