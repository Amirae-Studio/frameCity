"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, Move, Plus, Trash2 } from "lucide-react";
import Scrubber from "../ui/Scrubber";
import { newFrameText, RAIL_SPOTS, type FrameText, type RailName } from "@/lib/frameText";

export type FontChoice = { key: string; label: string; family?: string; weight?: number };

/**
 * Any number of texts on the frame: each with its own words, font, size and
 * colour. Where it sits is picked here (top / bottom / left / right rail) or
 * by dragging it on the frame in the 3D view.
 */
export function FrameTextsEditor({
  texts,
  onChange,
  fonts,
  defaultText,
  defaultColor,
  defaultFont,
  autoSize,
  maxSize,
  frameColor,
  swatches,
}: {
  texts: FrameText[];
  onChange: (texts: FrameText[]) => void;
  fonts: FontChoice[];
  defaultText: string;
  defaultColor: string;
  defaultFont: string;
  /** Letter height used for "auto" (size 0), mm. */
  autoSize: number;
  maxSize: number;
  frameColor: string;
  swatches: (value: string, onPick: (hex: string) => void) => ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(texts[texts.length - 1]?.id ?? null);
  const patch = (id: string, p: Partial<FrameText>) => onChange(texts.map((t) => (t.id === id ? { ...t, ...p } : t)));

  const add = () => {
    const t = newFrameText(texts, {
      text: texts.length === 0 ? defaultText || "Your text" : "Your text",
      color: defaultColor,
      font: defaultFont,
    });
    onChange([...texts, t]);
    setOpen(t.id);
  };

  const fontOf = (key: string) => fonts.find((f) => f.key === key) ?? fonts[0];

  return (
    <div className="flex flex-col gap-2">
      {texts.map((t, i) => {
        const isOpen = open === t.id;
        const f = fontOf(t.font);
        const size = Math.round((t.size > 0 ? Math.min(t.size, maxSize) : autoSize) * 2) / 2;
        const rail = (Object.keys(RAIL_SPOTS) as RailName[]).find(
          (r) => RAIL_SPOTS[r][0] === t.u && RAIL_SPOTS[r][1] === t.v
        );
        return (
          <div key={t.id} className="rounded-xl border border-cream/[0.12] bg-cream/[0.02]">
            <div className="flex items-center gap-2 px-2.5 py-2">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : t.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                aria-expanded={isOpen}
              >
                <span className="font-mono text-[10px] text-cream/40">{i + 1}</span>
                <span
                  className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/25"
                  style={{ background: t.color }}
                  aria-hidden
                />
                <span
                  className="truncate text-[13px]"
                  style={{ fontFamily: f.family, fontWeight: f.weight }}
                >
                  {t.text.trim() || "Empty text"}
                </span>
                <ChevronDown size={14} className={`ml-auto shrink-0 text-cream/40 transition-transform ${isOpen ? "rotate-180" : ""}`} />
              </button>
              <button
                type="button"
                onClick={() => onChange(texts.filter((x) => x.id !== t.id))}
                title="Remove this text"
                className="shrink-0 rounded-md p-1 text-cream/40 hover:bg-cream/[0.06] hover:text-[#e07a5f]"
              >
                <Trash2 size={14} />
              </button>
            </div>

            {isOpen && (
              <div className="flex flex-col gap-3 border-t border-cream/[0.08] px-2.5 pb-3 pt-2.5">
                <input
                  value={t.text}
                  maxLength={40}
                  onChange={(e) => patch(t.id, { text: e.target.value })}
                  className="rounded-[10px] border border-cream/[0.14] bg-transparent px-3 py-2 text-[13px] text-cream outline-none focus:border-[var(--accent)]"
                  placeholder="Paris · 2026"
                />

                <div className="flex flex-col gap-1.5">
                  <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-cream/45">Place on</span>
                  <div className="grid grid-cols-4 gap-1">
                    {(Object.keys(RAIL_SPOTS) as RailName[]).map((r) => (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={rail === r}
                        onClick={() => patch(t.id, { u: RAIL_SPOTS[r][0], v: RAIL_SPOTS[r][1] })}
                        className={`rounded-lg border py-1.5 text-[11.5px] capitalize transition-colors ${
                          rail === r ? "seg-on border-transparent" : "border-cream/[0.12] text-cream/65 hover:text-cream"
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  <p className="m-0 flex items-center gap-1.5 text-[11px] leading-snug text-cream/45">
                    <Move size={12} className="shrink-0" />
                    Or drag the text on the frame in the 3D view.
                  </p>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-cream/45">Font</span>
                  <div className="grid grid-cols-3 gap-1">
                    {fonts.map((fc) => (
                      <button
                        key={fc.key}
                        type="button"
                        aria-pressed={t.font === fc.key}
                        onClick={() => patch(t.id, { font: fc.key })}
                        className={`truncate rounded-lg border px-1 py-1.5 text-[12px] transition-colors ${
                          t.font === fc.key ? "seg-on border-transparent" : "border-cream/[0.12] text-cream/65 hover:text-cream"
                        }`}
                        style={{ fontFamily: fc.family, fontWeight: fc.weight }}
                      >
                        {fc.label}
                      </button>
                    ))}
                  </div>
                </div>

                <Scrubber
                  label="Letter height (mm)"
                  value={size}
                  min={2}
                  max={Math.max(2.5, Math.floor(maxSize * 2) / 2)}
                  step={0.5}
                  decimals={1}
                  onValueChange={(v) => patch(t.id, { size: v })}
                />

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-cream/45">Colour</span>
                    <span className="font-mono text-[9.5px] text-cream/35">
                      {t.color.toLowerCase() === frameColor.toLowerCase()
                        ? "Same as frame — pick another to stand out"
                        : "Prints in its own colour"}
                    </span>
                  </div>
                  {swatches(t.color, (hex) => patch(t.id, { color: hex }))}
                </div>
              </div>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={add}
        disabled={texts.length >= 8}
        className="flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-cream/25 py-2.5 text-[12.5px] text-cream/75 transition-colors hover:border-cream/50 hover:text-cream disabled:opacity-40"
      >
        <Plus size={14} />
        {texts.length ? "Add another text" : "Add text"}
      </button>
    </div>
  );
}
