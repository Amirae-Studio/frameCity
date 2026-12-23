/**
 * OBJ writer: one named object per part, millimetres, Z up (same as our STL).
 *
 * Colours are written per vertex ("v x y z r g b") rather than in a separate
 * .mtl, so the download stays a single file. Parts never share vertices, so
 * each one keeps a solid colour. Apps without vertex-colour support ignore the
 * extra numbers.
 */

import type { MeshEntry } from "./3mfExporter";

const LINES_PER_CHUNK = 50_000;

/** "#RRGGBB" → "r g b" in 0–1 sRGB. */
function rgb(hex: string): string {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => (c / 255).toFixed(4)).join(" ");
}

export function exportToOBJ(parts: MeshEntry[]): Blob {
  if (parts.length === 0) throw new Error("No visible meshes found to export.");

  // Handed to the Blob in chunks: a detailed city can outgrow one JS string.
  const chunks: string[] = [];
  let lines: string[] = ["# FrameCity - units: millimetres, Z up"];
  const push = (line: string) => {
    lines.push(line);
    if (lines.length >= LINES_PER_CHUNK) flush();
  };
  const flush = () => {
    if (lines.length) chunks.push(lines.join("\n") + "\n");
    lines = [];
  };

  let base = 1; // OBJ indices start at 1 and run on across objects.
  for (const { geometry, color, name } of parts) {
    const pos = geometry.attributes.position;
    const index = geometry.index;
    const c = rgb(color);

    push(`o ${name.trim().replace(/\s+/g, "_") || "part"}`);
    for (let i = 0; i < pos.count; i++) {
      push(`v ${pos.getX(i).toFixed(4)} ${pos.getY(i).toFixed(4)} ${pos.getZ(i).toFixed(4)} ${c}`);
    }
    const at = (i: number) => base + (index ? index.getX(i) : i);
    const n = index ? index.count : pos.count;
    for (let i = 0; i + 2 < n; i += 3) push(`f ${at(i)} ${at(i + 1)} ${at(i + 2)}`);
    base += pos.count;
  }
  flush();

  return new Blob(chunks, { type: "model/obj" });
}
