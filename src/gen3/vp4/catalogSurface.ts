/**
 * VP4 catalogue surface — device-filtered view of the shared gen-3 mined table.
 *
 * `params.ts` is a mine of the gen-3 editor family's parameter data: 1,690
 * params including six block families the VP4 cannot host (measured in the
 * research pass: DISTORT 139, CABINET 85, IRPLAYER 23, TONEMATCH 22, PLEX 87,
 * VOCODER 67 = 423 params). The descriptor hides them with `exclude_blocks`,
 * but a consumer that reads `VP4_PARAMS_BY_FAMILY` directly previously got
 * six ghost families — the exact "raw exposure bypassing the descriptor" the
 * FM3 audit flagged (W-CORE C9/C13 #5,
 * `multidevice/core/DEHARDCODE-REQUIREMENTS.md` §10/§12).
 *
 * This module is now the ONLY public access path:
 *   - `VP4_PARAMS` / `VP4_PARAMS_BY_FAMILY` are the filtered (hostable) view,
 *     so named imports from `gen3/vp4` are safe by construction;
 *   - `vp4FamilyParams(family)` REFUSES a quarantined family with an explicit
 *     error instead of returning its params;
 *   - the unfiltered mine stays available as `VP4_MINE_PARAMS[_BY_FAMILY]`
 *     for verification/conversion work, clearly named as the raw mine.
 *
 * What the device cannot host is evidence-scoped, not a guess:
 *   - DISTORT/PLEX = the gen-3 AMP block. The VP4 image contains no amp-model
 *     names, so amp is supported-absent (generation finding #2).
 *   - CABINET/IRPLAYER = OPEN. IR-editing strings exist in the image, so we do
 *     not assert "no cab" — we gate the family until the surface is decided.
 *   - TONEMATCH/VOCODER = gen-3-only blocks absent from the VP4's documented
 *     surface (device-profiles.json vp4.catalogue_counts).
 */
import {
  VP4_PARAMS as VP4_MINE_PARAMS,
  VP4_PARAMS_BY_FAMILY as VP4_MINE_PARAMS_BY_FAMILY,
  VP4_FAMILIES as VP4_MINE_FAMILIES,
} from './params.js';
import type { Param } from '../types.js';

/**
 * Families whose params exist ONLY because the mine is shared across the
 * gen-3 editor family. The VP4 cannot host them (cab/IR is open, but its
 * params must not be offered as device-true).
 */
export const VP4_UNHOSTABLE_FAMILIES = Object.freeze([
  'DISTORT', // gen-3 AMP block; no amp-model name in the VP4 image
  'CABINET', // OPEN: IR strings exist; gated, not asserted absent
  'IRPLAYER', // OPEN: same cab/IR question
  'TONEMATCH', // gen-3-only block, absent from the VP4 surface
  'PLEX', // gen-3-only block, absent from the VP4 surface
  'VOCODER', // gen-3-only block, absent from the VP4 surface
] as const);

export type Vp4UnhostableFamily = (typeof VP4_UNHOSTABLE_FAMILIES)[number];

const UNHOSTABLE = new Set<string>(VP4_UNHOSTABLE_FAMILIES);

/** True when `family` is quarantined for the VP4. */
export function isVp4FamilyQuarantined(family: string): boolean {
  return UNHOSTABLE.has(family.toUpperCase());
}

/** Error raised when a caller asks for a family the VP4 cannot host. */
export class Vp4QuarantinedFamilyError extends Error {
  readonly family: string;
  constructor(family: string) {
    super(
      `vp4: family "${family}" is quarantined — it exists only in the shared gen-3 ` +
        'mine and the VP4 cannot host it (C9/C13 #5). Read the device descriptor ' +
        '(`VP4_DESCRIPTOR.blocks`) for the hostable surface; the cab/IR families are ' +
        'OPEN, not confirmed absent.',
    );
    this.name = 'Vp4QuarantinedFamilyError';
    this.family = family;
  }
}

/**
 * Hostable params for one family. THROWS for a quarantined family (never
 * returns a filtered-empty array, so a consumer cannot mistake "gated" for
 * "none"). Unknown families return an empty array — that is a spelling
 * question, not a capability claim.
 */
export function vp4FamilyParams(family: string): readonly Param[] {
  const key = family.toUpperCase();
  if (UNHOSTABLE.has(key)) throw new Vp4QuarantinedFamilyError(family);
  return VP4_MINE_PARAMS_BY_FAMILY[key] ?? [];
}

/** Device-filtered params-by-family view (quarantined families removed). */
export const VP4_PARAMS_BY_FAMILY: Readonly<Record<string, readonly Param[]>> = Object.freeze(
  Object.fromEntries(
    Object.entries(VP4_MINE_PARAMS_BY_FAMILY).filter(([family]) => !UNHOSTABLE.has(family)),
  ),
);

/** Device-filtered flat param list. */
export const VP4_PARAMS: readonly Param[] = Object.freeze(
  VP4_MINE_PARAMS.filter((p) => !UNHOSTABLE.has(p.family.toUpperCase())),
);

/** Families the filtered view still carries. */
export const VP4_FAMILIES: readonly string[] = Object.freeze(
  VP4_MINE_FAMILIES.filter((family) => !UNHOSTABLE.has(family)),
);

/**
 * The RAW mine, deliberately quarantined behind an explicit name. Callers must
 * opt in; the public `VP4_PARAMS*` exports above are the device-true surface.
 * Intended for catalogue verification/regeneration, not device addressing.
 */
export const VP4_MINE_PARAMS_RAW: readonly Param[] = VP4_MINE_PARAMS;
export const VP4_MINE_PARAMS_BY_FAMILY_RAW: Readonly<Record<string, readonly Param[]>> =
  VP4_MINE_PARAMS_BY_FAMILY;
