/**
 * Axe-Fx III — editor-derived SUPPLEMENTARY metadata (tier C: no wire id).
 *
 * Everything in this module is read from **Axe-Edit III v1.15.04**
 * (`__block_layout.xml`) and has **no device-cache record** in the fw 32.6
 * `effectDefinitions_10_32p6` cache the shipped catalog is built from:
 *
 * - `FILTER` has 37 records (0..36), `PITCH` 114 (0..113), `PHASER` 35
 *   (0..34), `MIXER` 23 (0..22) and `GLOBAL` 265 — every one of those
 *   addresses is named in `PARAMS`, so there is **no free slot** to place the
 *   editor's new controls in. `GLOBAL`'s 17 unnamed rows are CC-assignment
 *   lists and list rows, none of them a scalar output level.
 * - The editor's own gates say why: the controls are post-32.6 features
 *   (`version_gtet="33,0"` / `"33,01"` / `"33,02"`, and the Moog-ladder
 *   `FILTER_TYPE` page whose selector value 18 does not exist at 32.6, where
 *   `FILTER_TYPE` has 18 ordinals 0..17).
 *
 * Consequently **no entry here may carry a wire `paramId`**, and none is added
 * to `PARAMS` / `PARAMS_BY_FAMILY` / `PARAM_BY_KEY` / `FAMILIES`. The block
 * decoder derives its body offset from `paramId`, so a guessed id would read or
 * write an arbitrary wire word rather than fail loudly.
 *
 * `NAMPLAYER` is a **layout** family key only: it is deliberately not an
 * `AXE3_EFFECT_IDS` family and gets no effect id (the editor's
 * `ID_NAMPLAYER1` / `ID_NAMPLAYER2` are effect *tokens*, not numbers).
 *
 * Machine-readable copy of the catalog export: `editor_supplementary` in
 * `catalog/axe-fx-iii.json`. Pinned by `test/catalog/editor-supplementary.test.ts`.
 */
import type {
  EditorSupplementaryEntry,
  SupplementaryUnresolvedWire,
} from '../../editorSupplementary.js';

/** Why no wire address can be cited for a III tier-C control (shared reason). */
const WIRE_UNRESOLVED: SupplementaryUnresolvedWire = {
  state: 'unresolved',
  reason:
    'No effectDefinitions record at any address: at fw 32.6 every editor-touched family is ' +
    'fully named (FILTER 0..36, PITCH 0..113, PHASER 0..34, MIXER 0..22, GLOBAL 0..264) and the ' +
    'control is a post-32.6 feature gated by the editor, so there is no slot to cite and no id ' +
    'may be invented.',
};

const SRC_NAM =
  'Axe-Edit III v1.15.04 (__block_layout.xml, EditorControls name="NAMPlayer")';
const SRC_FILTER =
  'Axe-Edit III v1.15.04 (__block_layout.xml, EditorControls name="Filter", page keyed FILTER_TYPE value="18")';
const SRC_PITCH =
  'Axe-Edit III v1.15.04 (__block_layout.xml, EditorControls name="Pitch", Formant page, version_gtet="33,0")';
const SRC_PHASER =
  'Axe-Edit III v1.15.04 (__block_layout.xml, EditorControls name="Phaser", Lamp Drive page, version_gtet="33,02")';
const SRC_GLOBAL =
  'Axe-Edit III v1.15.04 (__block_layout.xml, Global page 1 "Audio", version_gtet="33,01")';

const NOTE_NAM =
  'NAM Player control. The editor ships 2 instances (ID_NAMPLAYER1/2 tokens, "NAM1/NAM2" ' +
  'leveling captions); the XML contains no numeric effect id and the 32.6 cache has no NAM ' +
  'section, so neither an effect id nor a paramId can be cited.';
const NOTE_FILTER =
  'Moog-ladder control on the FILTER_TYPE=18 page. FILTER_TYPE has 18 ordinals (0..17) at ' +
  'fw 32.6 and the FILTER table is 37/37 named, so the page and its controls are post-32.6 ' +
  'with no slot to address.';
const NOTE_PITCH =
  'Formant-correction control gated version_gtet="33,0". PITCH is 114/114 named at fw 32.6.';
const NOTE_PHASER =
  'Lamp Drive Res, gated version_gtet="33,02" on the PHASER_MODE=1 page. PHASER is 35/35 ' +
  'named at fw 32.6.';
const NOTE_GLOBAL =
  'Global audio setting gated version_gtet="33,01". GLOBAL is fully named at fw 32.6; its 17 ' +
  'unnamed rows are CC-assignment / list rows, not a scalar output level.';

/** Tier-C marker shared by every entry (the container is editor-derived only). */
const TIER_C = {
  evidenceClass: 'editor-derived',
  wirePid: null,
  wire: WIRE_UNRESOLVED,
} as const;

const NAM_GATE = { gtet: '33,0', context: 'block (NAM1/NAM2 leveling page)' } as const;
const PITCH_GATE = { gtet: '33,0' } as const;
const PHASER_GATE = { gtet: '33,02' } as const;
const GLOBAL_GATE = { gtet: '33,01' } as const;
const FILTER_PAGE = { param: 'FILTER_TYPE', value: '18' } as const;

/**
 * The 36 III editor items with no wire id: 27 NAM Player controls, 5
 * Moog-ladder FILTER controls, 2 PITCH formant controls, 1 PHASER lamp-drive
 * control and 1 GLOBAL digital-output level.
 */
export const AXE3_EDITOR_SUPPLEMENTARY: readonly EditorSupplementaryEntry[] = [
  // ── NAMPLAYER (27) — post-fw-33 block, layout family only ──────────────────
  { editorId: 'NAMPLAYER_TYPE', label: 'Type', family: 'NAMPLAYER', kind: 'param', widgetKind: 'dropdownNamType', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_INGAIN', label: 'Input Gain', family: 'NAMPLAYER', kind: 'param', widgetKind: 'knob', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_BASS', label: 'Bass', family: 'NAMPLAYER', kind: 'param', widgetKind: 'knob', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_MID', label: 'Mid', family: 'NAMPLAYER', kind: 'param', widgetKind: 'knob', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_TREBLE', label: 'Treble', family: 'NAMPLAYER', kind: 'param', widgetKind: 'knob', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_BRIGHT', label: 'Bright', family: 'NAMPLAYER', kind: 'param', widgetKind: 'knob', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_BRIGHTCAP', label: 'Bright Cap', family: 'NAMPLAYER', kind: 'param', widgetKind: 'knob', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_TONETYPE', label: 'Tone Stack Type', family: 'NAMPLAYER', kind: 'param', widgetKind: 'dropdown1', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_TONELOC', label: 'Tone Stack Location', family: 'NAMPLAYER', kind: 'param', widgetKind: 'dropdown1', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_EQTYPE', label: 'Type', family: 'NAMPLAYER', kind: 'param', widgetKind: 'dropdown1p5Tight1Line', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_ZEROEQ', label: 'Zero All', family: 'NAMPLAYER', kind: 'param', widgetKind: 'btnRectangle', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_EQ1', label: '80', family: 'NAMPLAYER', kind: 'param', widgetKind: 'slider', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_EQ2', label: '160', family: 'NAMPLAYER', kind: 'param', widgetKind: 'slider', firmwareGate: NAM_GATE, source: SRC_NAM, note: `${NOTE_NAM} EQ-type 1 context caption: 240.`, ...TIER_C },
  { editorId: 'NAMPLAYER_EQ3', label: '320', family: 'NAMPLAYER', kind: 'param', widgetKind: 'slider', firmwareGate: NAM_GATE, source: SRC_NAM, note: `${NOTE_NAM} EQ-type 1 context caption: 750.`, ...TIER_C },
  { editorId: 'NAMPLAYER_EQ4', label: '640', family: 'NAMPLAYER', kind: 'param', widgetKind: 'slider', firmwareGate: NAM_GATE, source: SRC_NAM, note: `${NOTE_NAM} EQ-type 1 context caption: 2200.`, ...TIER_C },
  { editorId: 'NAMPLAYER_EQ5', label: '1250', family: 'NAMPLAYER', kind: 'param', widgetKind: 'slider', firmwareGate: NAM_GATE, source: SRC_NAM, note: `${NOTE_NAM} EQ-type 1 context caption: 6600.`, ...TIER_C },
  { editorId: 'NAMPLAYER_EQ6', label: '2500', family: 'NAMPLAYER', kind: 'param', widgetKind: 'slider', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_EQ7', label: '5000', family: 'NAMPLAYER', kind: 'param', widgetKind: 'slider', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_EQ8', label: '10K', family: 'NAMPLAYER', kind: 'param', widgetKind: 'slider', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_METADATA', label: 'Note', family: 'NAMPLAYER', kind: 'param', widgetKind: 'textNamNote / textNamMetadata', firmwareGate: NAM_GATE, source: SRC_NAM, note: `${NOTE_NAM} Info-page caption: Metadata.`, ...TIER_C },
  { editorId: 'NAMPLAYER_LEVEL', label: 'Level', family: 'NAMPLAYER', kind: 'param', widgetKind: 'knob', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_PAN', label: 'Balance', family: 'NAMPLAYER', kind: 'param', widgetKind: 'knob', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_INPUTSELECT', label: 'Input Mode', family: 'NAMPLAYER', kind: 'param', widgetKind: 'dropdown1Tight', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_BYPASSMODE', label: 'Bypass Mode', family: 'NAMPLAYER', kind: 'param', widgetKind: 'dropdown1Tight', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_BYPASS', label: 'Bypass', family: 'NAMPLAYER', kind: 'param', widgetKind: 'btnBypass', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_SCENEIGNORE', label: 'Scene Ignore', family: 'NAMPLAYER', kind: 'param', widgetKind: 'btnIgnoreScene', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },
  { editorId: 'NAMPLAYER_POLARITY', label: 'Phase Invert', family: 'NAMPLAYER', kind: 'param', widgetKind: 'toggle', firmwareGate: NAM_GATE, source: SRC_NAM, note: NOTE_NAM, ...TIER_C },

  // ── FILTER (5) — Moog-ladder page, FILTER_TYPE=18 ──────────────────────────
  { editorId: 'FILTER_MLFBASS', label: 'Bass Comp', family: 'FILTER', kind: 'param', widgetKind: 'knobCompact', contextGate: FILTER_PAGE, source: SRC_FILTER, note: NOTE_FILTER, ...TIER_C },
  { editorId: 'FILTER_MLFDRIVE', label: 'Drive', family: 'FILTER', kind: 'param', widgetKind: 'knobCompact', contextGate: FILTER_PAGE, source: SRC_FILTER, note: NOTE_FILTER, ...TIER_C },
  { editorId: 'FILTER_MLFMODE', label: 'Mode', family: 'FILTER', kind: 'param', widgetKind: 'dropdownCompact3', contextGate: FILTER_PAGE, source: SRC_FILTER, note: NOTE_FILTER, ...TIER_C },
  { editorId: 'FILTER_MLFORDER', label: 'Order', family: 'FILTER', kind: 'param', widgetKind: 'dropdownCompact3', contextGate: FILTER_PAGE, source: SRC_FILTER, note: NOTE_FILTER, ...TIER_C },
  { editorId: 'FILTER_MLFRES', label: 'Resonance', family: 'FILTER', kind: 'param', widgetKind: 'knobCompact', contextGate: FILTER_PAGE, source: SRC_FILTER, note: NOTE_FILTER, ...TIER_C },

  // ── PITCH (2) — formant correction, fw >= 33.0 ─────────────────────────────
  { editorId: 'PITCH_FORMANT', label: 'Formant Correction', family: 'PITCH', kind: 'param', widgetKind: 'toggle', firmwareGate: PITCH_GATE, source: SRC_PITCH, note: NOTE_PITCH, ...TIER_C },
  { editorId: 'PITCH_FORMANTSHIFT', label: 'Formant Shift', family: 'PITCH', kind: 'param', widgetKind: 'knob', firmwareGate: PITCH_GATE, source: SRC_PITCH, note: `${NOTE_PITCH} Bipolar knob.`, ...TIER_C },

  // ── PHASER (1) — lamp drive, fw >= 33.02 ───────────────────────────────────
  { editorId: 'PHASER_LAMPRE', label: 'Lamp Drive Res', family: 'PHASER', kind: 'param', widgetKind: 'knob', firmwareGate: PHASER_GATE, source: SRC_PHASER, note: NOTE_PHASER, ...TIER_C },

  // ── GLOBAL (1) — digital output level, fw >= 33.01 ─────────────────────────
  { editorId: 'GLOBAL_USB_GAIN', label: 'Digital Output Level', family: 'GLOBAL', kind: 'param', widgetKind: 'sliderThin2Line', firmwareGate: GLOBAL_GATE, source: SRC_GLOBAL, note: NOTE_GLOBAL, ...TIER_C },
];

/**
 * Block-level editor facts that are not parameters and therefore do not belong
 * in `AXE_FX_III_BLOCKS` here (that roster is hand-maintained and its
 * `instances`/`confidence` fields are pending their own reconciliation).
 *
 * Recorded as data so the evidence is not lost: the NAM Player exists in **2
 * instances** per the editor's `ID_NAMPLAYER1` / `ID_NAMPLAYER2` tokens and the
 * "NAM1 / NAM2" leveling captions. `effectId` stays `null` — the tokens are
 * not numbers.
 */
export const AXE3_EDITOR_BLOCK_METADATA: readonly {
  readonly familyKey: string;
  readonly displayName: string;
  readonly instances: number;
  readonly effectId: null;
  readonly evidenceClass: 'editor-derived';
  readonly source: string;
  readonly note: string;
}[] = [
  {
    familyKey: 'NAMPLAYER',
    displayName: 'NAM',
    instances: 2,
    effectId: null,
    evidenceClass: 'editor-derived',
    source: SRC_NAM,
    note:
      'NAM Player is a layout family only: no numeric effect id exists in the editor asset, so ' +
      'it is not in AXE3_EFFECT_IDS / AXE_FX_III_BLOCKS and AXE3_EFFECT_ID_TABLE gains no row.',
  },
];
