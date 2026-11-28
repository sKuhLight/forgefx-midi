/**
 * FM9 effectId ↔ family map — an **FM3-derived, UNVERIFIED placeholder**.
 *
 * ── What is actually known ───────────────────────────────────────────────
 * The gen-3 family base ids (Input 37, Amp/DISTORT 58, Cab 62, …) live in
 * the shared `AXE_FX_III_BLOCKS` roster and are used for *addressing* a
 * family's first instance on every gen-3 device. That is the only part of
 * this table with static support that is not FM3-specific.
 *
 * The **per-device instance spans are NOT established for the FM9**:
 *   - there is no FM9 firmware image on disk (FM9-Edit is the only source);
 *   - no FM9 instance capture exists (an fm9 `fn 0x1C` capture proves some
 *     effect ids ANSWER — Input 37–40, Output 42–44, Comp 46–47, … — but an
 *     answered set is not an instance maximum);
 *   - the earlier claim that this table was "cross-validated against the FM9
 *     editor's effect-instance table" was an over-claim: the comparison was
 *     static at best and the table itself was a literal alias of the FM3 one.
 *
 * This module therefore keeps the FM3 roster shape but labels every row as a
 * placeholder. Do NOT present any `instances` value here as the FM9's
 * physical block count, and do not let `effectIdSpansForModel(0x12)` turn
 * these spans into FM9 instance limits (see `cache/blockMap.ts`, which
 * returns an EMPTY `instanceLimits` map for 0x12 until captured).
 *
 * Closing artifact: one FM9 `fn 0x74/0x75` broadcast read per family, or an
 * FM9 effect-instance table export. Until then `instances` is FM3-shaped and
 * `FM9_EFFECT_ID_TABLE_EVIDENCE.instancesVerified === false`.
 */
import {
  FM3_EFFECT_ID_TABLE,
  type Fm3EffectIdEntry,
  type Fm3EffectAddressing,
} from '../fm3/effectIds.js';
import {
  crossBlockEffectId,
  type CrossBlockRefKey,
} from '../../editorLayouts.js';
import { gen3RosterSpan } from '../axe-fx-iii/blockTypes.js';

/** Addressing class (shared with the FM3 table). */
export type Fm9EffectAddressing = Fm3EffectAddressing;

/**
 * One FM9 family → effectId row. `instances` is the FM3 roster placeholder,
 * not an FM9 measurement; `confidence` makes that explicit for consumers.
 */
export interface Fm9EffectIdEntry extends Fm3EffectIdEntry {
  /** `'fm3-derived-placeholder'` on every row: no FM9-specific evidence. */
  readonly confidence: 'fm3-derived-placeholder';
}

/**
 * The evidence behind {@link FM9_EFFECT_ID_TABLE}. Pin this in tests before
 * any consumer treats the FM9 spans as device truth.
 */
export const FM9_EFFECT_ID_TABLE_EVIDENCE = Object.freeze({
  /** The table's content is derived from the FM3 table, not an FM9 source. */
  source: 'fm3-derived-placeholder',
  /** A literal alias would hide the missing evidence; this is a real copy. */
  literalAlias: false,
  /** No FM9 firmware image exists, so no static dispatch/instance parity. */
  firmwareEvidence: 'none',
  /** No FM9 instance table/capture establishes the per-family block count. */
  instancesVerified: false,
  /**
   * Family BASE ids (firstId) are the shared gen-3 roster and remain usable
   * for addressing instance 1. Everything above instance 1 is unqualified.
   */
  familyBaseIds: 'shared-gen3-roster',
  closingArtifact:
    'one FM9 fn 0x74/0x75 broadcast read per family, or an FM9 effect-instance table export',
} as const);

/**
 * FM9 family → effectId table: a real copy of the FM3 roster, with every row
 * marked `fm3-derived-placeholder`. The copy (rather than `===`) is deliberate
 * so the FM9 table can diverge the moment FM9 evidence lands.
 */
export const FM9_EFFECT_ID_TABLE: readonly Fm9EffectIdEntry[] = Object.freeze(
  FM3_EFFECT_ID_TABLE.map((entry) => Object.freeze({ ...entry, confidence: 'fm3-derived-placeholder' as const })),
);

/** FM9 param-family symbol → first-instance effectId (`null` if none). */
export const FM9_EFFECT_IDS: Readonly<Record<string, number | null>> = Object.freeze(
  Object.fromEntries(FM9_EFFECT_ID_TABLE.map((e) => [e.family, e.firstId])),
);

/** Reverse lookup: base effectId → family symbol (audio + virtual). */
export const FM9_FAMILY_BY_EFFECT_ID: Readonly<Record<number, string>> = Object.freeze(
  Object.fromEntries(
    FM9_EFFECT_ID_TABLE.filter((e) => e.firstId !== null).map((e) => [e.firstId as number, e.family]),
  ),
);

/**
 * Resolve `(family, instance)` → effectId over the FM9 placeholder table.
 *
 * This only computes the wire id (`firstId + instance - 1`); it does NOT
 * assert that an FM9 has that many instances. Read
 * {@link FM9_EFFECT_ID_TABLE_EVIDENCE.instancesVerified} (always `false`
 * today) before treating an instance > 1 as device-supported.
 */
export function fm9EffectId(family: string, instance = 1): number | null {
  const entry = FM9_EFFECT_ID_TABLE.find((e) => e.family === family);
  if (!entry || entry.firstId === null) return null;
  if (!Number.isInteger(instance) || instance < 1 || instance > entry.instances) return null;
  return entry.firstId + (instance - 1);
}

/**
 * Owning effectId of an FM9 editor-layout cross-block reference, bounded by
 * the caller's instance count and the shared roster span. The FM9 table is
 * the FM3-derived placeholder, so an instance > 1 is an addressing guess, not
 * a proven FM9 capability — see {@link FM9_EFFECT_ID_TABLE_EVIDENCE}.
 */
export function fm9CrossBlockEffectId(ref: CrossBlockRefKey, instanceCount: number): number | null {
  return crossBlockEffectId(ref, FM9_EFFECT_IDS, instanceCount, gen3RosterSpan);
}
