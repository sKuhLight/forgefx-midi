/**
 * FM9 — editor-name joins onto DEVICE-CACHE slots (tier B: resolved id, NOT
 * hardware-verified).
 *
 * The FM9 catalog's device tables come from the `effectDefinitions_12_76p0`
 * cache. Unlike the Axe-Fx III (whose editor-touched families are 100 % named at
 * fw 32.6), that cache **already carries the numbered record** at each address
 * below — it simply has no name for it, because `params.ts` was generated from
 * a name table that predates the editor's 12.00 pages. The FM9-Edit v1.03.22
 * editor supplies the NAME, LABEL, WIDGET and FIRMWARE GATE; the association is
 * by **exclusive position** (exactly N unnamed cache slots ↔ N editor names, in
 * editor order):
 *
 * | family | cache stride / records | named rows | unnamed pids | editor gate |
 * |---|---:|---:|---|---|
 * | CHORUS | 32 / 32 | 0..28 | **29, 30, 31** | `version_gtet="12,00"` |
 * | MIXER | 23 / 23 | 0..16 | **17..22** | `version_gtet="12,00"` |
 * | DELAY | 91 / 91 | max 89 | **90** | `version_gtet="12,00"` |
 * | FUZZ | 44 / 44 | 0..42 | **43** | `version_gtet="12,00"` |
 *
 * The 11 joins therefore live in `FM9_PARAMS` (`params.ts`) as ordinary rows —
 * `Param.paramId` is a real wire id there — and this module is the in-repo
 * evidence registry for them. Every join is
 * `evidenceClass: 'device-cache-resolved'` and `hardwareVerified: false`: the
 * link is a device-cache position match, never a physical round-trip.
 *
 * Two traps this table pins:
 * - **`DELAY_DRYDIFFUSE` is 90, not 88.** On the III it is 88, but FM9 pid 88 is
 *   `DELAY_HOLDFDBK` and 89 is `DELAY_SVFTYPE`; a blind copy of the III id would
 *   overwrite Hold Feedback. FM9 slot 90 is the only unnamed float row left in
 *   the family (0..100, tc 0x531), immediately after `SVFTYPE` — the same
 *   relative position the III's DRYDIFFUSE holds.
 * - **DELAY pids 8 and 9 stay unnamed.** They are legacy 0..1 bool slots; the
 *   editor's 12.00 page adds no name for them.
 *
 * Test: `test/catalog/editor-supplementary.test.ts` (row ↔ registry agreement,
 * `DELAY_DRYDIFFUSE !== 88`, provenance tag present).
 */
import type { Unit } from '../types.js';

/**
 * Evidence class of a tier-B join. Deliberately narrower than the tier-C
 * `'editor-derived'`: the wire slot is device-cache evidence, the name is
 * editor evidence.
 */
export type EditorJoinEvidenceClass = 'device-cache-resolved';

/** One tier-B join: an editor name bound to an unnamed device-cache slot. */
export interface EditorJoinedParam {
  /** Effect family symbol, matching the `Param.family` of the catalog row. */
  readonly family: string;
  /** Wire parameter id — the device-cache slot the join resolves to. */
  readonly paramId: number;
  /** Editor symbolic id, which is also the catalog row's `name`. */
  readonly name: string;
  /** Verbatim editor caption carried onto the row as `displayLabel`. */
  readonly displayLabel: string;
  /** `Param.unit` the catalog row declares (no display bounds: the range table is the authority). */
  readonly unit: Unit;
  /** Editor widget `@type`, verbatim. */
  readonly editorWidget: string;
  /** Editor firmware gate, verbatim (`version_gtet`). */
  readonly firmwareGate: { readonly gtet: string };
  /** Tier-B marker. */
  readonly evidenceClass: EditorJoinEvidenceClass;
  /** Tier B is never hardware-verified; false is part of the contract. */
  readonly hardwareVerified: false;
  /** The exact unnamed cache record that makes the slot real. */
  readonly cacheSlot: string;
  /** Anything a consumer must not infer from the join. */
  readonly note: string;
  /** The editor asset + build the name was read from. */
  readonly source: string;
}

const SRC = 'FM9-Edit v1.03.22 (__block_layout.xml, firmware gate version_gtet="12,00")';
const GATE_12 = { gtet: '12,00' } as const;

/**
 * The 11 tier-B joins added to `FM9_PARAMS`: 3 CHORUS, 6 MIXER, 1 DELAY, 1 FUZZ.
 * Order matches the catalog rows (family, then paramId).
 */
export const FM9_EDITOR_TIER_B_JOINS: readonly EditorJoinedParam[] = [
  {
    family: 'CHORUS',
    paramId: 29,
    name: 'CHORUS_DELAYRANGE',
    displayLabel: 'Delay Range',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'CHORUS pid 29 — unnamed cache row, float 1..40, scale 1000, typecode 0x432',
    note: 'No display bounds were copied from the editor; the device range row is the display authority.',
    source: SRC,
  },
  {
    family: 'CHORUS',
    paramId: 30,
    name: 'CHORUS_BASS',
    displayLabel: 'Low',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'CHORUS pid 30 — unnamed cache row, float 0..10, scale 10, typecode 0x32',
    note: 'Named row 30 of the three CHORUS slots the 12.00 editor page adds.',
    source: SRC,
  },
  {
    family: 'CHORUS',
    paramId: 31,
    name: 'CHORUS_TREBLE',
    displayLabel: 'High',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'CHORUS pid 31 — unnamed cache row, float 0..10, scale 10, typecode 0x32',
    note: 'The editor also captions this control "EQ" on the CHORUS_TYPE=20 page; one canonical label is kept ("High"), the divergence is context-only.',
    source: SRC,
  },
  {
    family: 'MIXER',
    paramId: 17,
    name: 'MIXER_DELAY1',
    displayLabel: 'Row 1 Delay',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'MIXER pid 17 — unnamed cache row, float 0..64, step 0.1, typecode 0x31',
    note: 'Editor prose states the mixer delay is measured in samples (1 sample ≈ 0.021 ms at 48 k); no display calibration is asserted here.',
    source: SRC,
  },
  {
    family: 'MIXER',
    paramId: 18,
    name: 'MIXER_DELAY2',
    displayLabel: 'Row 2 Delay',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'MIXER pid 18 — unnamed cache row, float 0..64, step 0.1, typecode 0x31',
    note: 'Six identical unnamed MIXER rows (17..22) ↔ six editor "Row N Delay" knobs, in order.',
    source: SRC,
  },
  {
    family: 'MIXER',
    paramId: 19,
    name: 'MIXER_DELAY3',
    displayLabel: 'Row 3 Delay',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'MIXER pid 19 — unnamed cache row, float 0..64, step 0.1, typecode 0x31',
    note: 'Six identical unnamed MIXER rows (17..22) ↔ six editor "Row N Delay" knobs, in order.',
    source: SRC,
  },
  {
    family: 'MIXER',
    paramId: 20,
    name: 'MIXER_DELAY4',
    displayLabel: 'Row 4 Delay',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'MIXER pid 20 — unnamed cache row, float 0..64, step 0.1, typecode 0x31',
    note: 'Six identical unnamed MIXER rows (17..22) ↔ six editor "Row N Delay" knobs, in order.',
    source: SRC,
  },
  {
    family: 'MIXER',
    paramId: 21,
    name: 'MIXER_DELAY5',
    displayLabel: 'Row 5 Delay',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'MIXER pid 21 — unnamed cache row, float 0..64, step 0.1, typecode 0x31',
    note: 'Six identical unnamed MIXER rows (17..22) ↔ six editor "Row N Delay" knobs, in order.',
    source: SRC,
  },
  {
    family: 'MIXER',
    paramId: 22,
    name: 'MIXER_DELAY6',
    displayLabel: 'Row 6 Delay',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'MIXER pid 22 — unnamed cache row, float 0..64, step 0.1, typecode 0x31',
    note: 'Last of the six unnamed MIXER rows; the family is 23/23 named after this join.',
    source: SRC,
  },
  {
    family: 'DELAY',
    paramId: 90,
    name: 'DELAY_DRYDIFFUSE',
    displayLabel: 'Dry Diffusion',
    unit: 'unverified',
    editorWidget: 'knob',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'DELAY pid 90 — unnamed cache row, float 0..100, scale 100, typecode 0x531 (last in the family)',
    note: 'NOT the III id 88: FM9 pid 88 is DELAY_HOLDFDBK and 89 is DELAY_SVFTYPE. 90 is the only unnamed float row left and sits after SVFTYPE, the same relative position as on the III.',
    source: SRC,
  },
  {
    family: 'FUZZ',
    paramId: 43,
    name: 'FUZZ_OVERSAMPLE',
    displayLabel: 'Oversampling',
    unit: 'enum',
    editorWidget: 'dropdown1mhz',
    firmwareGate: GATE_12,
    evidenceClass: 'device-cache-resolved',
    hardwareVerified: false,
    cacheSlot: 'FUZZ pid 43 — unnamed cache row, enum with 2 ordinals (FM9_ENUM_OVERRIDES already carries NORMAL/HIGH at this exact address)',
    note: 'The enum vocabulary at 43 is device-true and already shipped; this join only adds the name/label and the enum unit.',
    source: SRC,
  },
];

/** The 11 catalog names, for a cheap membership check. */
export const FM9_EDITOR_TIER_B_NAMES: readonly string[] = FM9_EDITOR_TIER_B_JOINS.map(
  (j) => j.name,
);

/** The tier-B join registry entry for a catalog name, if any. */
export function fm9EditorTierBJoin(name: string): EditorJoinedParam | undefined {
  return FM9_EDITOR_TIER_B_JOINS.find((j) => j.name === name);
}
