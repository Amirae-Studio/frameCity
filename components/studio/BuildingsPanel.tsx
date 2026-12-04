"use client";

import { Move, MousePointerClick, RotateCcw, Trash2 } from "lucide-react";
import { FILAMENT_LINES, BUILDING_EDIT_DEFAULT, type BuildingEdit, type BuildingEdits } from "@/lib/studio";
import Scrubber from "../ui/Scrubber";
import SegmentedToggle from "../ui/Switch";
import { Step } from "../ui/Step";

/** PLA Basic, the line most people own — one compact row of swatches. */
const SWATCHES = Object.entries(FILAMENT_LINES[0].colors).slice(0, 14);

/**
 * "Edit buildings": pick buildings in the 3D view and change their size,
 * colour and place. The view does the picking and dragging (StudioScene);
 * this panel holds the switches and sliders for whatever is selected.
 */
export function BuildingsPanel({
  editing,
  onEditing,
  selected,
  edits,
  onPatch,
  onClearSelection,
  onResetSelected,
  onResetAll,
  onRemove,
  onRestoreRemoved,
}: {
  editing: boolean;
  onEditing: (on: boolean) => void;
  selected: string[];
  edits: BuildingEdits;
  /** Applies to every selected building. */
  onPatch: (patch: Partial<BuildingEdit>) => void;
  onClearSelection: () => void;
  onResetSelected: () => void;
  onResetAll: () => void;
  /** Takes the selected buildings out of the model. */
  onRemove: () => void;
  /** Brings every removed building back. */
  onRestoreRemoved: () => void;
}) {
  const first = selected.length ? { ...BUILDING_EDIT_DEFAULT, ...edits[selected[0]] } : BUILDING_EDIT_DEFAULT;
  const editedCount = Object.keys(edits).length;
  const none = selected.length === 0;
  const selectedEdited = selected.some((id) => edits[id]);
  const removedCount = Object.values(edits).filter((e) => e.removed).length;

  return (
    <div className="flex flex-col gap-5">
      <Step n={1} title="Pick buildings" hint={editing ? `${selected.length} selected` : undefined}>
        <SegmentedToggle label="Select in the view" checked={editing} onCheckedChange={onEditing} />
        {editing ? (
          <div className="flex flex-col gap-1.5 rounded-xl border border-cream/[0.12] bg-cream/[0.03] p-3 text-[11.5px] leading-snug text-cream/65">
            <span className="flex items-center gap-2">
              <MousePointerClick size={13} className="shrink-0 text-[var(--accent)]" />
              Click a building to select it
            </span>
            <span className="flex items-center gap-2">
              <kbd className="shrink-0 rounded border border-cream/20 px-1 font-mono text-[9.5px] text-cream/70">Shift</kbd>
              Shift-click to pick more than one
            </span>
            <span className="flex items-center gap-2">
              <Move size={13} className="shrink-0 text-[var(--accent)]" />
              Drag a selected building to move it
            </span>
          </div>
        ) : (
          <p className="m-0 text-[11.5px] leading-snug text-cream/50">
            Turn this on, then click buildings in the 3D view. Changes stay put and go into your download.
          </p>
        )}
        {editing && !none && (
          <button
            type="button"
            onClick={onClearSelection}
            className="self-start text-[11.5px] text-cream/55 underline underline-offset-2 hover:text-cream"
          >
            Clear selection
          </button>
        )}
      </Step>

      <div className={`flex flex-col gap-5 transition-opacity ${editing && !none ? "" : "pointer-events-none opacity-40"}`} aria-disabled={!editing || none}>
        <Step n={2} title="Size">
          <Scrubber label="Size (%)" value={first.size} min={40} max={250} step={1} decimals={0} onValueChange={(v) => onPatch({ size: v })} />
          <Scrubber label="Height (%)" value={first.height} min={30} max={400} step={1} decimals={0} onValueChange={(v) => onPatch({ height: v })} />
        </Step>

        <Step n={3} title="Colour" hint="adds a filament">
          <div className="grid grid-cols-8 gap-1.5">
            <button
              type="button"
              title="Same as its layer"
              onClick={() => onPatch({ color: null })}
              className={`relative h-7 rounded-[8px] border border-dashed border-cream/30 text-[9px] font-bold text-cream/60 transition-transform hover:scale-105 ${
                first.color === null ? "ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--color-panel)]" : ""
              }`}
            >
              Auto
            </button>
            {SWATCHES.map(([name, hex]) => (
              <button
                key={name}
                type="button"
                title={name}
                onClick={() => onPatch({ color: hex })}
                className={`h-7 rounded-[8px] border border-black/15 transition-transform hover:scale-110 ${
                  first.color?.toLowerCase() === hex.toLowerCase()
                    ? "ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--color-panel)]"
                    : ""
                }`}
                style={{ background: hex }}
              />
            ))}
          </div>
        </Step>

        <Step n={4} title="Place">
          <p className="m-0 text-[11.5px] leading-snug text-cream/55">
            Drag a selected building in the view. It follows the ground wherever you drop it.
          </p>
          <button
            type="button"
            onClick={() => onPatch({ dx: 0, dz: 0 })}
            disabled={first.dx === 0 && first.dz === 0}
            className="self-start rounded-full border border-cream/20 px-3 py-1.5 text-[11.5px] text-cream/70 transition-colors hover:border-cream/40 hover:text-cream disabled:opacity-40"
          >
            Back to original spot
          </button>
        </Step>

        <Step n={5} title="Remove" hint={<kbd className="rounded border border-cream/20 px-1 font-mono text-[9.5px]">Delete</kbd>}>
          <button
            type="button"
            onClick={onRemove}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[#d9534f]/50 py-2 text-[12.5px] font-medium text-[#d9534f] transition-colors hover:bg-[#d9534f]/10"
          >
            <Trash2 size={13} />
            Remove {selected.length > 1 ? `${selected.length} buildings` : "building"}
          </button>
          <p className="m-0 text-[11px] leading-snug text-cream/45">Left out of the view and the download. You can bring it back below.</p>
        </Step>
      </div>

      {removedCount > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-cream/[0.12] bg-cream/[0.03] px-3 py-2 text-[11.5px] text-cream/65">
          <span>
            {removedCount} building{removedCount > 1 ? "s" : ""} removed
          </span>
          <button type="button" onClick={onRestoreRemoved} className="font-medium text-[var(--accent-text)] underline underline-offset-2">
            Bring back
          </button>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-cream/[0.09] pt-3.5">
        <button
          type="button"
          onClick={onResetSelected}
          disabled={!selectedEdited}
          className="flex items-center gap-1.5 rounded-full border border-cream/20 px-3 py-1.5 text-[11.5px] text-cream/70 transition-colors hover:border-cream/40 hover:text-cream disabled:opacity-40"
        >
          <RotateCcw size={12} />
          Reset selected
        </button>
        <button
          type="button"
          onClick={onResetAll}
          disabled={editedCount === 0}
          className="ml-auto text-[11.5px] text-cream/55 underline underline-offset-2 hover:text-cream disabled:no-underline disabled:opacity-40"
        >
          Reset all{editedCount ? ` (${editedCount})` : ""}
        </button>
      </div>
    </div>
  );
}

