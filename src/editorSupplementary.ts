/**
 * Editor-derived SUPPLEMENTARY metadata — the container for tier-C facts.
 *
 * The vendor editors (`__block_layout.xml` and friends) are the only offline
 * source for some controls: post-firmware-baseline parameters that have **no
 * device-cache record** at any address the shipped catalog knows. Those items
 * must never be packed into a `Param` row, because `Param.paramId` is a
 * required number (`src/gen3/types.ts`) and the block decoder derives the wire
 * body offset *from* that number — a guessed id would read or write an
 * arbitrary word.
 *
 * Evidence tiers (kept distinct on purpose — do not collapse them):
 *
 * | tier | meaning | may carry a wire id? |
 * |---|---|---|
 * | A — hardware-verified | exercised on a physical unit, read back by name | yes |
 * | B — device-cache slot resolved | the device cache carries a numbered record at `(family, paramId)` with no name; the NAME comes from the editor, joined by exclusive position | yes, with an evidence tag (never presented as verified) |
 * | C — editor-derived supplementary | the editor is the only source; no cache record exists there | **no — never invent one** |
 *
 * This module defines the tier-C shape only. A tier-C entry has no `paramId`
 * field at all, carries `wirePid: null` as a literal type (so a resolved id
 * cannot be smuggled in here) and states why its wire address is unresolved.
 * Tier-B joins live in the device's `PARAMS` surface with their own provenance
 * registry (`src/gen3/fm9/editorJoins.ts` for the FM9).
 *
 * Nothing here is imported by the codec/decoder paths; it is display metadata
 * (labels, editor widget kinds, firmware gates, UI-only type tables). It is
 * browser-safe: pure types + literal data, no imports from `node:*`.
 */

/** The only evidence class a supplementary entry may declare (tier C). */
export type SupplementaryEvidenceClass = 'editor-derived';

/** Schema tag for the catalog's `editor_supplementary` section. */
export const EDITOR_SUPPLEMENTARY_SCHEMA = 'fractal-editor-supplementary/1';

/**
 * Wire-address evidence of a supplementary control.
 *
 * Tier C uses `unresolved` only. The `device-slot` variant documents the tier-B
 * shape for completeness but is deliberately excluded from
 * `EditorSupplementaryEntry` (see `tierBGoesToParams` below) — a control whose
 * slot IS known belongs in the device's `PARAMS`, with an evidence tag.
 */
export type SupplementaryWireState =
  | { readonly state: 'unresolved'; readonly reason: string }
  | { readonly state: 'device-slot'; readonly paramId: number; readonly evidence: string };

/** The unresolved (tier C) variant — the only one this container may hold. */
export type SupplementaryUnresolvedWire = Extract<
  SupplementaryWireState,
  { readonly state: 'unresolved' }
>;

/**
 * Editor firmware gate (`version_gtet` / `version_lt` in the XML), verbatim.
 *
 * `context` names what the gate is attached to when it is not the control
 * itself (a whole block, a mixer page, an `EffectVariant`), so the claim stays
 * falsifiable against the editor asset.
 */
export interface EditorSupplementaryFirmwareGate {
  /** `version_gtet` value, verbatim (e.g. `'33,0'`, `'12,00'`, `'2,01'`). */
  readonly gtet?: string;
  /** `version_lt` value, verbatim. */
  readonly lt?: string;
  /** What the gate is attached to when it is not the control element. */
  readonly context?: string;
}

/**
 * Non-firmware visibility gate: a control that only exists on one value of a
 * selector parameter (the editor keys such pages as `FILTER_TYPE value="18"`).
 * Repeating that selector value here is NOT a wire ordinal claim for the new
 * control — it only records which page the control is on.
 */
export interface EditorSupplementaryContextGate {
  /** Selector parameter that owns the page, verbatim editor id. */
  readonly param: string;
  /** Selector value that shows the page, verbatim from the XML. */
  readonly value: string;
}

/** Where a supplementary row came from in the editor. */
export type SupplementaryKind = 'param' | 'label-refinement';

/**
 * One tier-C supplementary control.
 *
 * There is **no `paramId` field** — that is the point of the container, and
 * `EditorSupplementaryEntryHasNoParamId` pins it at the type level.
 */
export interface EditorSupplementaryEntry {
  /** Editor symbolic id, verbatim (`parameterName`). */
  readonly editorId: string;
  /** Verbatim editor caption (`label` / value-list text). */
  readonly label: string;
  /** Block/family the editor files the control under (block section key). */
  readonly family: string;
  /** `param` = a control the wire catalog lacks; `label-refinement` = an existing control whose editor caption is newer/different. */
  readonly kind: SupplementaryKind;
  /** Editor widget `@type`, verbatim (fine-grained, e.g. `knobCompact`). */
  readonly widgetKind?: string;
  /** Editor firmware gate, when the control is gated. */
  readonly firmwareGate?: EditorSupplementaryFirmwareGate;
  /** Selector-value page gate (e.g. only on `FILTER_TYPE=18`). */
  readonly contextGate?: EditorSupplementaryContextGate;
  /** Always `'editor-derived'` — the editor is the only source. */
  readonly evidenceClass: SupplementaryEvidenceClass;
  /** Literal `null`: a tier-C entry can never carry a wire id. */
  readonly wirePid: null;
  /** Why no wire address can be cited. Always the unresolved variant. */
  readonly wire: SupplementaryUnresolvedWire;
  /** The exact editor asset + build this row was read from. */
  readonly source: string;
  /** Why the row exists / what must not be inferred from it. */
  readonly note: string;
}

/**
 * Compile-time contract: the supplementary entry has no `paramId` key, so it
 * cannot be handed to a `Param`-shaped consumer without a type error.
 */
export type EditorSupplementaryEntryHasNoParamId = 'paramId' extends keyof EditorSupplementaryEntry
  ? never
  : true;

// `tsc` fails on this line if the entry shape ever gains a `paramId` key (the
// alias above resolves to `never`). Kept in `src/` because the test tree is not
// part of the build's rootDir.
const _supplementaryEntryHasNoParamId: EditorSupplementaryEntryHasNoParamId = true;
void _supplementaryEntryHasNoParamId;

/**
 * One editor `EffectVariant` row of an effect-type table.
 *
 * `editorValue` is the editor's `value` attribute **verbatim** — frequently a
 * comma-separated list of editor type indices. It is the editor's own index
 * space, NOT a wire ordinal, and the binding between the two is unverified.
 */
export interface EditorSupplementaryTypeVariant {
  /** Verbatim caption of the `EffectVariant`. */
  readonly label: string;
  /** Verbatim `value` attribute (`''` for an unvalued layout-only variant). */
  readonly editorValue: string;
  /** Editor firmware gate on the variant row, verbatim. */
  readonly firmwareGate?: EditorSupplementaryFirmwareGate;
}

/**
 * A display-only effect-type table from the editor.
 *
 * This is UI grouping metadata: it must never be merged into a per-ordinal
 * enum-override table (`*_ENUM_OVERRIDES`, `enum_fallbacks`), because those are
 * consumed as wire-ordinal → name vocabularies by set-by-name.
 */
export interface EditorSupplementaryTypeTable {
  /** Block section key, verbatim (`'COMPRESSOR'`, `'GRAPHIC EQ'`, …). */
  readonly family: string;
  /** Block caption the editor shows for the section. */
  readonly editorLabel: string;
  /** Raw `EffectVariant` rows in the editor table (duplicates preserved). */
  readonly editorRows: number;
  /** Rows that carry a numeric `value` attribute. */
  readonly editorValuedRows: number;
  /** The rows, verbatim and in editor order. */
  readonly variants: readonly EditorSupplementaryTypeVariant[];
  /** Always `'editor-derived'`. */
  readonly evidenceClass: SupplementaryEvidenceClass;
  /** Literal `null`: this table names no wire parameter. */
  readonly wirePid: null;
  /** The exact editor asset + build this table was read from. */
  readonly source: string;
  /** Why the table is display-only. */
  readonly note: string;
}

/**
 * The catalog `editor_supplementary` section: one per device that has tier-C
 * data. Absent for devices with none (FM3, FM9, Axe-Fx II, gen-1), so a
 * consumer that only reads `data.*` sees exactly what it saw before.
 */
export interface EditorSupplementarySection {
  readonly schema: typeof EDITOR_SUPPLEMENTARY_SCHEMA;
  readonly evidence_class: SupplementaryEvidenceClass;
  /** Literal marker: no entry in this section carries a wire id. */
  readonly wire_ids: 'none';
  readonly controls: readonly EditorSupplementaryEntry[];
  /** Display-only UI type tables (VP4 only today). */
  readonly type_tables?: readonly EditorSupplementaryTypeTable[];
  /** One sentence a consumer must read before using the section. */
  readonly note: string;
}

/** The note every device's section carries. */
export const EDITOR_SUPPLEMENTARY_CONSUMER_NOTE =
  'Editor-derived display metadata only: no control here has a wire paramId and none is ' +
  'present in PARAMS. Do not use this section for wire addressing, set-by-name, enum ' +
  'resolution or display calibration.';

/** Build a section, keeping the schema/evidence markers out of each device file. */
export function editorSupplementarySection(
  controls: readonly EditorSupplementaryEntry[],
  typeTables?: readonly EditorSupplementaryTypeTable[],
): EditorSupplementarySection {
  const base = {
    schema: EDITOR_SUPPLEMENTARY_SCHEMA,
    evidence_class: 'editor-derived',
    wire_ids: 'none',
    controls,
    note: EDITOR_SUPPLEMENTARY_CONSUMER_NOTE,
  } as const;
  return typeTables === undefined ? base : { ...base, type_tables: typeTables };
}
