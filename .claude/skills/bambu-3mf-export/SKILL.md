---
name: bambu-3mf-export
description: How to write a .3mf that Bambu Studio opens as a real project (multiple plates, one filament per colour, AMS-ready, sliceable) instead of bare one-colour geometry. Use whenever creating, changing or debugging 3MF export for Bambu Lab printers (A1, A1 mini, P1S, X1C, H2D), or when a user says an exported file "opens in one colour", "lost its plates", "won't slice" or "is the wrong size".
---

# Exporting .3mf for Bambu Lab printers

A plain 3MF (core spec only) opens in Bambu Studio, but as **bare geometry: one plate, one colour, default printer**. To get plates, per-part filaments and a file that slices straight away, the archive must look like a project Bambu Studio itself saved. Every rule below exists because breaking it silently downgrades the import.

In this repo the working implementation is `lib/3mfExporter.ts` (geometry + XML) and `lib/bambuProject.ts` (printer settings), with printer profiles in `public/bambu/<printer>.json`. Read those before changing anything, and keep them the source of truth.

---

## 1. Archive layout

A ZIP (deflate is fine) with exactly these entries:

```
[Content_Types].xml
_rels/.rels
3D/3dmodel.model
Metadata/model_settings.config
Metadata/project_settings.config
```

- `[Content_Types].xml` declares `rels` → `application/vnd.openxmlformats-package.relationships+xml` and `model` → `application/vnd.ms-package.3dmanufacturing-3dmodel+xml`.
- `_rels/.rels` has one relationship: `Target="/3D/3dmodel.model"`, `Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"`.
- Do **not** split meshes into `3D/Objects/*.model` sub-files unless you also write the matching `3D/_rels/3dmodel.model.rels`; inline meshes in the one model file are simpler and Bambu reads them fine.
- Thumbnails (`Metadata/plate_1.png`) are optional. Leave them out rather than ship a wrong one.

## 2. `3D/3dmodel.model`

```xml
<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US"
       xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
       xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">
 <metadata name="Application">BambuStudio-02.08.02.60</metadata>
 <metadata name="BambuStudio:3mfVersion">1</metadata>
 <metadata name="Title">…</metadata>
 <resources>
  <!-- one mesh object per PART -->
  <object id="1" type="model"><mesh><vertices>…</vertices><triangles>…</triangles></mesh></object>
  <object id="2" type="model"><mesh>…</mesh></object>
  <!-- one assembly object per PLATE, made of its parts -->
  <object id="3" type="model">
   <components>
    <component objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
    <component objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
   </components>
  </object>
 </resources>
 <build>
  <item objectid="3" transform="1 0 0 0 1 0 0 0 1 X Y Z" printable="1"/>
 </build>
</model>
```

Rules:

- **`Application` must start with `BambuStudio-`.** This is the switch. Without it Bambu ignores `model_settings.config` and you get one plate in one colour.
- `unit="millimeter"`. All coordinates are mm, Z up.
- **Parts are separate mesh objects; a plate's printable object is a `<components>` object** referencing them. Never merge colours into one mesh: a mesh can only have one filament.
- Store each part's vertices **relative to the object's origin** (XY centre of its bounding box, min Z), and put that origin in the `<build><item>` transform. Bambu positions the object by this transform; vertices in absolute bed coordinates with an identity transform end up misplaced or "floating".
- 3MF transforms are 12 numbers, row-major 3×4 with translation last: `m00 m01 m02 m10 m11 m12 m20 m21 m22 tx ty tz`.
- Object ids are unique across the whole file, positive integers. Write vertex coordinates with fixed precision (`toFixed(4)`); never emit `NaN`/`Infinity`.
- XML-escape every name you write (`& " < >`).

## 3. `Metadata/model_settings.config`

This is where plates and filament assignment live. One `<object>` per assembly object, one `<plate>` per plate, one `<assemble_item>` per build item:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<config>
  <object id="3">
    <metadata key="name" value="Model"/>
    <metadata key="extruder" value="1"/>
    <part id="1" subtype="normal_part">
      <metadata key="name" value="Buildings"/>
      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>
      <metadata key="extruder" value="1"/>
      <mesh_stat face_count="1234" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>
    </part>
    <part id="2" subtype="normal_part">… <metadata key="extruder" value="2"/> …</part>
  </object>
  <plate>
    <metadata key="plater_id" value="1"/>
    <metadata key="plater_name" value="Model"/>
    <metadata key="locked" value="false"/>
    <model_instance>
      <metadata key="object_id" value="3"/>
      <metadata key="instance_id" value="0"/>
      <metadata key="identify_id" value="1000"/>
    </model_instance>
  </plate>
  <assemble>
   <assemble_item object_id="3" instance_id="0" transform="1 0 0 0 1 0 0 0 1 X Y Z" offset="0 0 0"/>
  </assemble>
</config>
```

- `part id` = the mesh object's id from the model file; `object id` = the assembly object's id.
- `extruder` is the **1-based filament slot**. Assign one slot per distinct colour (upper-cased hex), numbered in order of first use, and use the same numbering everywhere (here and `filament_colour`).
- `matrix` here is the 4×4 **identity** (16 numbers), because part placement is already baked into the mesh.
- `face_count` must equal the part's real triangle count.
- `identify_id` must be unique per instance (1000 + plate index works).
- The `assemble_item` transform matches the build item transform.

## 4. `Metadata/project_settings.config`

A JSON object with Bambu Studio's **complete** flattened preset (printer + process + filament), a few hundred keys. Bambu treats the file as a project only when this is complete, and refuses to slice when array lengths don't match the filament count.

- **Never hand-write this from scratch.** Start from a config Bambu Studio itself saved for the target printer (in this repo, `public/bambu/<printer>.json`: `{ config, perFilament }`, made from "<printer> 0.4 nozzle", "0.20mm Standard", "Bambu PLA Basic" with one filament). To support a new printer, save a one-filament project from Bambu Studio with those presets, extract its `project_settings.config`, and add it the same way.
- `printer_model`, `printer_settings_id` and `printable_area` must match the printer, or Bambu asks to switch printers and may reset plates.
- For **N filaments** (N = number of distinct colours, minimum 1):
  - every key listed in `perFilament` is repeated N times (concatenate the one-filament array N times);
  - `filament_colour` = the N hex colours in slot order;
  - `filament_self_index` = `["1", …, "N"]`;
  - `different_settings_to_system` and `inherits_group` have N + 2 empty strings;
  - `flush_volumes_matrix` = N×N per nozzle (`nozzle_diameter.length` nozzles; 2 on H2D), `"0"` on the diagonal, a purge volume (e.g. `"280"`) elsewhere;
  - `flush_volumes_vector` = 2N entries.
  A mismatch here is the usual cause of "slicing failed" on multi-colour plates.
- **Prime tower**: multi-colour plates get one. `wipe_tower_x` / `wipe_tower_y` are arrays **with one entry per plate**, in that plate's local coordinates. Put the tower where it cannot hit the model (inside an open frame window, or in the wider side margin), never Bambu's default corner when the model fills the bed. If you shrink `prime_tower_width` below the profile default, set `prime_tower_rib_wall` to `"0"`.
- Respect `bed_exclude_area` (e.g. the X1C calibration corner): keep models and towers out of it.

## 5. Plates and positions

- Bed size comes from the profile's `printable_area` (A1/P1S/X1C 256×256, A1 mini 180×180, H2D larger). Don't hard-code 256.
- Plate *n* has its own origin in Bambu's plate grid: columns = ⌈√plateCount⌉, spacing = **1.2 × bed size**; X grows right, Y grows *down* (negative):
  `origin = [(i % cols) * bedX * 1.2, -floor(i / cols) * bedY * 1.2]`.
  An object belongs to the plate whose square contains it, so place each plate's object at `origin + (bedX/2, bedY/2)`.
- One printable object per plate keeps assignment unambiguous. Put pieces that must print separately (a frame, a stand) on their own plates.
- Every object must sit on the bed: min Z = 0 exactly, fully inside `printable_area`.

## 6. Geometry rules (before writing any XML)

- **Units**: convert scene units to mm with the project's real factor (here `1 / MM`, 1 unit = 50 mm). Do not rescale to "fit"; size is the product.
- **Axes**: Three.js is Y-up, printers are Z-up: `(x, y, z) → (x, -z, y)`. Apply each mesh's `matrixWorld` first.
- **Mirrored transforms**: if `matrixWorld.determinant() < 0`, swap two indices of every triangle, or the part comes out inside-out.
- **Manifold**: weld duplicate vertices (spatial hash, ~1e-3 mm), drop degenerate/zero-area and duplicate triangles, drop unreferenced vertices.
- **Winding**: triangles counter-clockwise seen from outside. Check the signed volume; if it's negative, flip every triangle.
- **Hidden things stay out**: skip invisible objects *and their whole subtree*. `Object3D.traverse()` does not prune, so walk children manually and stop at `visible === false`. Skip helper/boolean meshes too.
- Group meshes by (layer name + colour) and merge each group into one part, so the user sees "Roads", "Buildings", not 4,000 parts.
- Each part should be a closed solid on its own. Bambu's "fix model" on import is a sign something above was skipped.

## 7. Verify before calling it done

1. **Structure**: `unzip -l out.3mf` shows the five entries; `unzip -p out.3mf 3D/3dmodel.model | xmllint --noout -` and the same for `Metadata/model_settings.config` pass; `unzip -p out.3mf Metadata/project_settings.config | python3 -m json.tool > /dev/null` passes.
2. **Consistency** (write a quick script): every `part id` is a mesh object; every plate's `object_id` is a build item; every `extruder` ≤ N; `filament_colour.length` = N; `flush_volumes_matrix.length` = nozzles × N²; every `perFilament` key has length (1-filament length) × N; `wipe_tower_x.length` = plate count.
3. **Bounds**: per plate, min Z = 0 and XY inside the bed after applying the build transform and plate origin.
4. **In Bambu Studio** (ask the user if you can't run it): opens **without** the "not from Bambu Studio / load geometry only" prompt and without asking to change printer; plate count and names are right; each part shows its own filament colour; size in the object list matches the intended mm; **Slice all** succeeds with no errors about flush volumes, overlapping prime tower or objects outside the bed.

Report which of these you actually ran. Don't claim it slices if you only checked the XML.

## Common failures → cause

| Symptom | Cause |
|---|---|
| Opens in one colour, one plate | `Application` isn't `BambuStudio-…`, or `model_settings.config` / `project_settings.config` missing or incomplete |
| "Geometry only" prompt | Same as above |
| Parts all on plate 1 / plates empty | Object placed outside its plate's grid square, or `plate` → `object_id` mismatch |
| Wrong size (50× off, 1000× off) | Unit conversion skipped or applied twice |
| Model lying on its side | Y-up → Z-up swap missing |
| Inside-out / "fix model" warnings | Negative determinant not handled, inconsistent winding, unwelded vertices |
| Multi-colour plate won't slice | Filament arrays, flush matrix or tower arrays don't match N filaments / plate count |
| Prime tower collides with model | Tower left at profile default position |
| Hidden layers got exported | Used `traverse()` instead of a pruning walk |
