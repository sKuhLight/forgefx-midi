/**
 * AM4 — editor-derived SUPPLEMENTARY metadata (tier C: no wire id).
 *
 * Read from **AM4-Edit v1.00.09 (build Sep 8 2026)** (`am4_layout_labels.tsv`),
 * i.e. the newer build than the one this package's generated
 * `editorControlLabels.ts` was produced from (Mar 20 2026).
 *
 * AM4 does not use a gen-3 `paramId`: a parameter is addressed as
 * `(pidLow = block type, pidHigh = parameter index)` in the five-field action
 * header. The editor asset gives **no `pidHigh`** and no `effectDefinitions`
 * cache record is in hand for these controls, so none may receive a wire id —
 * the numeric neighbourhood of a family (e.g. `chorus` pidHigh 31) is NOT
 * evidence for the next index.
 *
 * The two honest recovery routes stay open and are recorded here so nobody
 * invents an id instead: (R1) the hardware-verified AM4 definition walk
 * (`action 0x0D`, `pidHigh 0x07DC` / `0x07EB`) on a unit running the newer
 * parameter set, and (R2) the newer AM4-Edit `effectDefinitions_15_<fw>.cache`.
 *
 * 18 entries: **7 controls** (5 of which already ship as `paramId: null` layout
 * controls) and **11 label refinements** of existing controls. Machine-readable
 * copy: `editor_supplementary` in `catalog/am4.json`. Pinned by
 * `test/catalog/editor-supplementary.test.ts`.
 */
import type {
  EditorSupplementaryEntry,
  SupplementaryUnresolvedWire,
} from '../editorSupplementary.js';

/** Why no AM4 wire address can be cited (shared reason). */
const WIRE_UNRESOLVED: SupplementaryUnresolvedWire = {
  state: 'unresolved',
  reason:
    'AM4 addressing is (pidLow = block type, pidHigh = parameter index) and this control has no ' +
    'editor pidHigh or AM4-Edit cache record; the numeric neighbourhood of the family is not ' +
    'evidence, so no wire id may be written.',
};

const SRC_SEP = 'AM4-Edit v1.00.09 (build Sep  8 2026, am4_layout_labels.tsv)';
const SRC_SEP_LABELS =
  'AM4-Edit v1.00.09 (build Sep  8 2026, am4_layout_labels.tsv) vs the Mar 2026 editorControlLabels.ts in this package';

const NOTE_NO_WIRE =
  'Editor-only control. The only recovery routes are the hardware definition walk (action 0x0D, ' +
  'pidHigh 0x07DC/0x07EB) or a newer AM4-Edit effectDefinitions cache; until either lands this ' +
  'stays supplementary with no paramId.';
const NOTE_LAYOUT_ONLY =
  'Already ships as a layout control with paramId null (src/am4/editorLayouts.generated.ts) but ' +
  'has no wire catalogue row in KNOWN_PARAMS.';
const NOTE_DYNACAB =
  'The wire catalogue already carries this label (src/am4/params.ts displayLabel Cab/Mic); ' +
  'landing it in the generated label table is an editorControlLabels regeneration, not a ' +
  'params.ts edit.';

/** Tier-C marker shared by every entry. */
const TIER_C = {
  evidenceClass: 'editor-derived',
  wirePid: null,
  wire: WIRE_UNRESOLVED,
} as const;

const FS_GATE = { gtet: '2,01' } as const;

export const AM4_EDITOR_SUPPLEMENTARY: readonly EditorSupplementaryEntry[] = [
  // ── 7 controls the wire catalogue does not have ────────────────────────────
  { editorId: 'CHORUS_BASS', label: 'Low', family: 'CHORUS', kind: 'param', widgetKind: 'knob / sliderExpert', source: SRC_SEP, note: `${NOTE_LAYOUT_ONLY} ${NOTE_NO_WIRE}`, ...TIER_C },
  { editorId: 'CHORUS_TREBLE', label: 'High', family: 'CHORUS', kind: 'param', widgetKind: 'knob / sliderExpert', source: SRC_SEP, note: `${NOTE_LAYOUT_ONLY} The EQ caption belongs to one chorus variant; keep one canonical label ('High'). ${NOTE_NO_WIRE}`, ...TIER_C },
  { editorId: 'CHORUS_DELAYRANGE', label: 'Delay Range', family: 'CHORUS', kind: 'param', widgetKind: 'sliderExpert', source: SRC_SEP, note: `Absent from the repo's editor data and the wire catalogue. ${NOTE_NO_WIRE}`, ...TIER_C },
  { editorId: 'GLOBAL_HOMEPAGE_STYLE', label: 'Home Page Style', family: 'GLOBAL', kind: 'param', widgetKind: 'dropdown1', source: SRC_SEP, note: `Absent from the repo's editor data and the wire catalogue. ${NOTE_NO_WIRE}`, ...TIER_C },
  { editorId: 'GLOBAL_FS_1_2', label: 'Tap 1+2', family: 'GLOBAL', kind: 'param', widgetKind: 'dropdown1p5', firmwareGate: FS_GATE, source: SRC_SEP, note: `${NOTE_LAYOUT_ONLY} ${NOTE_NO_WIRE}`, ...TIER_C },
  { editorId: 'GLOBAL_FS_2_3', label: 'Tap 2+3', family: 'GLOBAL', kind: 'param', widgetKind: 'dropdown1p5', firmwareGate: FS_GATE, source: SRC_SEP, note: `${NOTE_LAYOUT_ONLY} ${NOTE_NO_WIRE}`, ...TIER_C },
  { editorId: 'GLOBAL_FS_3_4', label: 'Tap 3+4', family: 'GLOBAL', kind: 'param', widgetKind: 'dropdown1p5', firmwareGate: FS_GATE, source: SRC_SEP, note: `${NOTE_LAYOUT_ONLY} ${NOTE_NO_WIRE}`, ...TIER_C },

  // ── 11 label refinements of existing controls (label-only) ─────────────────
  { editorId: 'CHORUS_MODE', label: 'Dimension Mode', family: 'CHORUS', kind: 'label-refinement', source: SRC_SEP_LABELS, note: 'Sep build caption replaces "Mode" (editorControlLabels.ts). Label only: no wire id, unit or range changes.', ...TIER_C },
  { editorId: 'CHORUS_LFOPHASE', label: 'LFO Phase', family: 'CHORUS', kind: 'label-refinement', source: SRC_SEP_LABELS, note: 'Sep build caption replaces "Mod Phase". Label only.', ...TIER_C },
  { editorId: 'CHORUS_RATE2', label: 'LFO 2 Rate', family: 'CHORUS', kind: 'label-refinement', source: SRC_SEP_LABELS, note: 'Sep build caption replaces "Rate Right". Label only.', ...TIER_C },
  { editorId: 'CHORUS_WIDTH', label: 'Width', family: 'CHORUS', kind: 'label-refinement', source: SRC_SEP_LABELS, note: 'Sep build caption replaces "Right\\nTime Ratio" (the Mar build embedded a line break). Label only.', ...TIER_C },
  { editorId: 'COMP_ATTACK', label: 'Attack Time', family: 'COMP', kind: 'label-refinement', source: SRC_SEP_LABELS, note: 'Sep build caption replaces "Attack". Label only.', ...TIER_C },
  { editorId: 'DISTORT_BYPASS', label: 'Amp Section', family: 'DISTORT', kind: 'label-refinement', source: SRC_SEP_LABELS, note: 'Sep build supplies a semantic caption where the Mar build was empty. This is not the block bypass: keep BLOCK_BYPASS = "Bypass".', ...TIER_C },
  { editorId: 'CABINET_ZOOM', label: 'ZOOM', family: 'CABINET', kind: 'label-refinement', source: SRC_SEP_LABELS, note: 'Sep build supplies a caption where the Mar build was empty (first-XML-hit artefact). Label only.', ...TIER_C },
  { editorId: 'CABINET_DYNACAB_TYPE1', label: 'Cab', family: 'CABINET', kind: 'label-refinement', source: SRC_SEP_LABELS, note: NOTE_DYNACAB, ...TIER_C },
  { editorId: 'CABINET_DYNACAB_TYPE2', label: 'Cab', family: 'CABINET', kind: 'label-refinement', source: SRC_SEP_LABELS, note: NOTE_DYNACAB, ...TIER_C },
  { editorId: 'CABINET_DYNACAB_MIC1', label: 'Mic', family: 'CABINET', kind: 'label-refinement', source: SRC_SEP_LABELS, note: NOTE_DYNACAB, ...TIER_C },
  { editorId: 'CABINET_DYNACAB_MIC2', label: 'Mic', family: 'CABINET', kind: 'label-refinement', source: SRC_SEP_LABELS, note: NOTE_DYNACAB, ...TIER_C },
];
