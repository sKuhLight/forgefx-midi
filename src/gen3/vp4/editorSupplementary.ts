/**
 * VP4 — editor-derived SUPPLEMENTARY metadata (tier C: no wire id).
 *
 * Read from **VP4-Edit v1.01.12 (build Aug 20 2026)** (`vp4_layout_full.json`:
 * `block_variants`, `param_types`), whose release notes state firmware 4.04.
 *
 * Two kinds of data, both display-only:
 *
 * 1. `VP4_EDITOR_SUPPLEMENTARY` — editor controls with no `VP4_PARAMS` row.
 *    Today exactly one: `GLOBAL_HOMEPAGE_STYLE` ("Home Page Style"). It is the
 *    only non-quarantined editor control outside the catalog surface (the other
 *    106 editor ids with no catalogue row belong to the quarantined PLEX /
 *    IRPLAYER families). `VP4_PARAMS`' `paramId` is a wire field with no
 *    "unknown" sentinel, so a placeholder would silently address a real
 *    register — the control stays here.
 * 2. `VP4_EDITOR_TYPE_TABLES` — the nine blocks whose editor *does* carry
 *    value-tagged `EffectVariant` rows (152 rows, 149 value-tagged). These are
 *    **UI grouping labels only**. They must never be merged into
 *    `VP4_DEVICE_TRUE_ENUM_FALLBACKS` / `enum_fallbacks`: those are consumed as
 *    wire-ordinal → name vocabularies (set-by-name sends `float32(ordinal)`),
 *    while the editor's `value` attribute is the editor's own type index and
 *    the binding to the wire ordinal is unverified (VP4 discrete SET is
 *    undecoded).
 *
 * Nothing here is a calibration: the editor declares no knob min/max/def/step
 * (0 of 1,267 params), so wire → display stays `unverified`.
 *
 * Machine-readable copy: `editor_supplementary` in `catalog/vp4.json`. Pinned by
 * `test/catalog/editor-supplementary.test.ts`.
 */
import type {
  EditorSupplementaryEntry,
  EditorSupplementaryTypeTable,
  SupplementaryUnresolvedWire,
} from '../../editorSupplementary.js';

/** Why no VP4 wire address can be cited (shared reason). */
const WIRE_UNRESOLVED: SupplementaryUnresolvedWire = {
  state: 'unresolved',
  reason:
    'No VP4_PARAMS row exists for this editor id and the editor declares no paramId; the ' +
    'surface has no "unknown" sentinel, so a placeholder would address a real register.',
};

const SRC = 'VP4-Edit v1.01.12 (build Aug 20 2026, vp4_layout_full.json)';

const NOTE_TYPE_TABLE =
  'Display-only UI grouping from the editor EffectVariant rows. editorValue is the editor\'s ' +
  'type index (often a comma list), NOT a wire ordinal: the editor→wire binding is unverified ' +
  'and VP4 discrete SET is undecoded. Never merge into enum_overrides / enum_fallbacks.';

/** Tier-C marker shared by every entry. */
const TIER_C = {
  evidenceClass: 'editor-derived',
  wirePid: null,
  wire: WIRE_UNRESOLVED,
} as const;

/** The single editor control outside the VP4 catalogue surface. */
export const VP4_EDITOR_SUPPLEMENTARY: readonly EditorSupplementaryEntry[] = [
  {
    editorId: 'GLOBAL_HOMEPAGE_STYLE',
    label: 'Home Page Style',
    family: 'GLOBAL',
    kind: 'param',
    widgetKind: 'dropdown1',
    source: SRC,
    note:
      'Setup control (Global settings). The only non-quarantined editor id with no catalogue ' +
      'row; stays supplementary so no wire register is addressed by accident.',
    ...TIER_C,
  },
];

/**
 * The nine editor effect-type tables (152 rows, 149 value-tagged), verbatim and
 * in editor order. Duplicate rows are preserved: the editor emits the table once
 * per page variant, and `editorRows` records that raw count.
 */
export const VP4_EDITOR_TYPE_TABLES: readonly EditorSupplementaryTypeTable[] = [
  // ── COMPRESSOR (46 rows, 46 value-tagged) ──
  {
    family: 'COMPRESSOR',
    editorLabel: 'COMPRESSOR',
    editorRows: 46,
    editorValuedRows: 46,
    evidenceClass: 'editor-derived',
    wirePid: null,
    source: SRC,
    note: NOTE_TYPE_TABLE,
    variants: [
      { label: 'Studio LT 2', editorValue: '0,9,10,11', firmwareGate: { lt: '2,00' } },
      { label: 'Pedal LT 2', editorValue: '1,2,7', firmwareGate: { lt: '2,00' } },
      { label: 'Dynamics LT 2', editorValue: '3', firmwareGate: { lt: '2,00' } },
      { label: 'Optical LT 2', editorValue: '4', firmwareGate: { lt: '2,00' } },
      { label: 'Tube LT 2', editorValue: '5', firmwareGate: { lt: '2,00' } },
      { label: 'Analog LT 2', editorValue: '6', firmwareGate: { lt: '2,00' } },
      { label: 'JFET LT 2', editorValue: '8', firmwareGate: { lt: '2,00' } },
      { label: 'Compander LT 2', editorValue: '12', firmwareGate: { lt: '2,00' } },
      { label: 'Optical Sustainer LT 2', editorValue: '13', firmwareGate: { lt: '2,00' } },
      { label: 'Analog Sustainer LT 2', editorValue: '14', firmwareGate: { lt: '2,00' } },
      { label: 'JFET Sustainer LT 2', editorValue: '15', firmwareGate: { lt: '2,00' } },
      { label: 'Analog', editorValue: '6,14', firmwareGate: { gtet: '2,00' } },
      { label: 'Studio FF', editorValue: '0,9,13', firmwareGate: { gtet: '2,00' } },
      { label: 'Studio FB', editorValue: '10,11', firmwareGate: { gtet: '2,00' } },
      { label: 'Pedal', editorValue: '2,7,17', firmwareGate: { gtet: '2,00' } },
      { label: 'Pedal1', editorValue: '1', firmwareGate: { gtet: '2,00' } },
      { label: 'Dynamics', editorValue: '3', firmwareGate: { gtet: '2,00' } },
      { label: 'JFET1', editorValue: '4,8', firmwareGate: { gtet: '2,00' } },
      { label: 'JFET2', editorValue: '15,16', firmwareGate: { gtet: '2,00' } },
      { label: 'Citrus Juicer', editorValue: '18', firmwareGate: { gtet: '2,00' } },
      { label: 'Tube', editorValue: '5', firmwareGate: { gtet: '2,00' } },
      { label: 'Compander', editorValue: '12', firmwareGate: { gtet: '2,00' } },
      { label: 'Studio LT 2', editorValue: '0,9,10,11', firmwareGate: { lt: '2,00' } },
      { label: 'Pedal LT 2', editorValue: '1,2,7', firmwareGate: { lt: '2,00' } },
      { label: 'Dynamics LT 2', editorValue: '3', firmwareGate: { lt: '2,00' } },
      { label: 'Optical LT 2', editorValue: '4', firmwareGate: { lt: '2,00' } },
      { label: 'Tube LT 2', editorValue: '5', firmwareGate: { lt: '2,00' } },
      { label: 'Analog LT 2', editorValue: '6', firmwareGate: { lt: '2,00' } },
      { label: 'JFET LT 2', editorValue: '8', firmwareGate: { lt: '2,00' } },
      { label: 'Compander LT 2', editorValue: '12', firmwareGate: { lt: '2,00' } },
      { label: 'Optical Sustainer LT 2', editorValue: '13', firmwareGate: { lt: '2,00' } },
      { label: 'Analog Sustainer LT 2', editorValue: '14', firmwareGate: { lt: '2,00' } },
      { label: 'JFET Sustainer LT 2', editorValue: '15', firmwareGate: { lt: '2,00' } },
      { label: 'Analog', editorValue: '6,14', firmwareGate: { gtet: '2,00' } },
      { label: 'Studio FF', editorValue: '0,9,13', firmwareGate: { gtet: '2,00' } },
      { label: 'Studio FB', editorValue: '10,11', firmwareGate: { gtet: '2,00' } },
      { label: 'Pedal', editorValue: '2,7,17', firmwareGate: { gtet: '2,00' } },
      { label: 'Pedal1', editorValue: '1', firmwareGate: { gtet: '2,00' } },
      { label: 'Dynamics LT 4', editorValue: '3', firmwareGate: { lt: '4,00' } },
      { label: 'Dynamics GTET 4', editorValue: '3', firmwareGate: { gtet: '4,00' } },
      { label: 'JFET1', editorValue: '4,8', firmwareGate: { gtet: '2,00' } },
      { label: 'JFET2', editorValue: '15', firmwareGate: { gtet: '2,00' } },
      { label: 'Rockguy', editorValue: '16', firmwareGate: { gtet: '2,00' } },
      { label: 'Tube', editorValue: '5', firmwareGate: { gtet: '2,00' } },
      { label: 'Compander', editorValue: '12', firmwareGate: { gtet: '2,00' } },
      { label: 'Citrus Juicer', editorValue: '18', firmwareGate: { gtet: '2,00' } },
    ],
  },
  // ── GRAPHIC EQ (13 rows, 13 value-tagged) ──
  {
    family: 'GRAPHIC EQ',
    editorLabel: 'GRAPHIC EQ',
    editorRows: 13,
    editorValuedRows: 13,
    evidenceClass: 'editor-derived',
    wirePid: null,
    source: SRC,
    note: NOTE_TYPE_TABLE,
    variants: [
      { label: '10 Band', editorValue: '0,4' },
      { label: '8 Band', editorValue: '1,5' },
      { label: '7 Band', editorValue: '2,6' },
      { label: 'Boss GE-7 Band', editorValue: '16' },
      { label: 'Boss GE-7B Band', editorValue: '17' },
      { label: '5 Band Active', editorValue: '3,7' },
      { label: '5 Band Passive', editorValue: '8' },
      { label: '5 Band Mark', editorValue: '14' },
      { label: '4 Band', editorValue: '9' },
      { label: '3 Band', editorValue: '10,11' },
      { label: '10 Band 2/3 Oct', editorValue: '12,13' },
      { label: '4 Band JMPRE-1', editorValue: '15' },
      { label: 'Config', editorValue: '1' },
    ],
  },
  // ── MULTIDELAY (24 rows, 24 value-tagged) ──
  {
    family: 'MULTIDELAY',
    editorLabel: 'MULTIDELAY',
    editorRows: 24,
    editorValuedRows: 24,
    evidenceClass: 'editor-derived',
    wirePid: null,
    source: SRC,
    note: NOTE_TYPE_TABLE,
    variants: [
      { label: 'A1', editorValue: '15' },
      { label: 'A2', editorValue: '13,16' },
      { label: 'B', editorValue: '19,20,21' },
      { label: 'C1', editorValue: '0,8,17,18,31' },
      { label: 'C2', editorValue: '4,6,7,24,28,30' },
      { label: 'D', editorValue: '1,25,26,29' },
      { label: 'E', editorValue: '11' },
      { label: 'F', editorValue: '12' },
      { label: 'G', editorValue: '3,14,32,34' },
      { label: 'H', editorValue: '2,23,27' },
      { label: 'H2', editorValue: '37' },
      { label: 'K', editorValue: '5' },
      { label: 'L', editorValue: '22' },
      { label: 'J', editorValue: '10' },
      { label: 'M', editorValue: '9' },
      { label: 'O', editorValue: '33' },
      { label: 'P', editorValue: '36' },
      { label: 'Q', editorValue: '35' },
      { label: 'Quad-Tap Delay', editorValue: '0' },
      { label: 'Quad Parallel Delay', editorValue: '1' },
      { label: 'Quad Series Delay', editorValue: '2' },
      { label: 'Diffusor', editorValue: '3' },
      { label: 'Quad Tape Delay', editorValue: '4' },
      { label: 'Quad-Tap Band Delay', editorValue: '5' },
    ],
  },
  // ── PLEXDELAY (18 rows, 17 value-tagged) ──
  {
    family: 'PLEXDELAY',
    editorLabel: 'PLEXDELAY',
    editorRows: 18,
    editorValuedRows: 17,
    evidenceClass: 'editor-derived',
    wirePid: null,
    source: SRC,
    note: NOTE_TYPE_TABLE,
    variants: [
      { label: 'Ambient Depths', editorValue: '23' },
      { label: 'Harps', editorValue: '32,33' },
      { label: 'Delay Swell', editorValue: '28' },
      { label: 'Cytherians', editorValue: '21,22' },
      { label: 'Demi Semi Delay', editorValue: '9,29' },
      { label: 'Gnome', editorValue: '31' },
      { label: 'Shimmer', editorValue: '6,7,8,10,11,12,14,16,17,20,24,25,26,27,34,38,40,41' },
      { label: 'Echo', editorValue: '0,5,15,30,35,36,37,39' },
      { label: 'Sweeps', editorValue: '18,44' },
      { label: 'Critters', editorValue: '13,43' },
      { label: 'Plex Verb', editorValue: '3,19' },
      { label: 'Shimmer Verb', editorValue: '4' },
      { label: 'Default', editorValue: '' },
      { label: 'Shimmer Verb', editorValue: '4' },
      { label: 'Plex Verb', editorValue: '3' },
      { label: 'Plex Shift', editorValue: '2' },
      { label: 'Plex Detune', editorValue: '1' },
      { label: 'Plex Delay', editorValue: '0' },
    ],
  },
  // ── PITCH (36 rows, 36 value-tagged) ──
  {
    family: 'PITCH',
    editorLabel: 'PITCH',
    editorRows: 36,
    editorValuedRows: 36,
    evidenceClass: 'editor-derived',
    wirePid: null,
    source: SRC,
    note: NOTE_TYPE_TABLE,
    variants: [
      { label: 'Dual Detune', editorValue: '0' },
      { label: 'Quad Detune', editorValue: '1' },
      { label: 'Dual Chromatic', editorValue: '2' },
      { label: 'Quad Chromatic', editorValue: '3' },
      { label: 'Dual Diatonic', editorValue: '4' },
      { label: 'Quad Diatonic', editorValue: '5' },
      { label: 'Classic Whammy', editorValue: '6' },
      { label: 'Octave Divider', editorValue: '7' },
      { label: 'Crystal Echoes', editorValue: '8' },
      { label: 'Advanced Whammy', editorValue: '9' },
      { label: 'Arpeggiator', editorValue: '10' },
      { label: 'Custom Shifter', editorValue: '11' },
      { label: 'Virtual Capo', editorValue: '12' },
      { label: 'Crystal Shimmer', editorValue: '13' },
      { label: 'Fixed Shift', editorValue: '14' },
      { label: 'Intelligent Shift', editorValue: '15' },
      { label: 'Octave Poly Gen', editorValue: '16' },
      { label: 'Octave Poly Gen 2', editorValue: '17' },
      { label: 'Dual Detune', editorValue: '0' },
      { label: 'Quad Detune', editorValue: '1' },
      { label: 'Dual Shift', editorValue: '2' },
      { label: 'Quad Shift', editorValue: '3' },
      { label: 'Dual Harmony', editorValue: '4' },
      { label: 'Quad Harmony', editorValue: '5' },
      { label: 'Classic Whammy', editorValue: '6' },
      { label: 'Octave Divider', editorValue: '7' },
      { label: 'Crystal Echoes', editorValue: '8' },
      { label: 'Advanced Whammy', editorValue: '9' },
      { label: 'Arpeggiator', editorValue: '10' },
      { label: 'Custom Shifter', editorValue: '11' },
      { label: 'Virtual Capo', editorValue: '12' },
      { label: 'Crystal Shimmer', editorValue: '13' },
      { label: 'Fixed Shift', editorValue: '14' },
      { label: 'Intelligent Shift', editorValue: '15' },
      { label: 'Octave Poly Gen', editorValue: '16' },
      { label: 'Octave Poly Gen2', editorValue: '17' },
    ],
  },
  // ── ENHANCER (6 rows, 6 value-tagged) ──
  {
    family: 'ENHANCER',
    editorLabel: 'ENHANCER',
    editorRows: 6,
    editorValuedRows: 6,
    evidenceClass: 'editor-derived',
    wirePid: null,
    source: SRC,
    note: NOTE_TYPE_TABLE,
    variants: [
      { label: 'Modern', editorValue: '0' },
      { label: 'Classic', editorValue: '1' },
      { label: 'Stereoizer', editorValue: '2' },
      { label: 'Modern', editorValue: '0' },
      { label: 'Classic', editorValue: '1' },
      { label: 'Stereoizer', editorValue: '2' },
    ],
  },
  // ── RESONATOR (3 rows, 2 value-tagged) ──
  {
    family: 'RESONATOR',
    editorLabel: 'RESONATOR',
    editorRows: 3,
    editorValuedRows: 2,
    evidenceClass: 'editor-derived',
    wirePid: null,
    source: SRC,
    note: NOTE_TYPE_TABLE,
    variants: [
      { label: 'Manual', editorValue: '0' },
      { label: 'Chordal', editorValue: '1' },
      { label: 'Resonator', editorValue: '' },
    ],
  },
  // ── VOLUME/PAN (4 rows, 4 value-tagged) ──
  {
    family: 'VOLUME/PAN',
    editorLabel: 'VOLUME/PAN',
    editorRows: 4,
    editorValuedRows: 4,
    evidenceClass: 'editor-derived',
    wirePid: null,
    source: SRC,
    note: NOTE_TYPE_TABLE,
    variants: [
      { label: 'Volume', editorValue: '0' },
      { label: 'Auto-Swell', editorValue: '1' },
      { label: 'Volume', editorValue: '0' },
      { label: 'Auto-Swell', editorValue: '1' },
    ],
  },
  // ── OUTPUT (2 rows, 1 value-tagged) ──
  {
    family: 'OUTPUT',
    editorLabel: 'OUTPUT',
    editorRows: 2,
    editorValuedRows: 1,
    evidenceClass: 'editor-derived',
    wirePid: null,
    source: SRC,
    note: NOTE_TYPE_TABLE,
    variants: [
      { label: 'Output', editorValue: '0' },
      { label: 'Output', editorValue: '' },
    ],
  },
];

/** Editor table rows for one block, by family key (display only). */
export function vp4EditorTypeTable(family: string): EditorSupplementaryTypeTable | undefined {
  return VP4_EDITOR_TYPE_TABLES.find((t) => t.family === family);
}
