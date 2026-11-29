/**
 * Gen-3 effect-roster projections: the UI-facing views over the canonical
 * grid effect-id table (`EFFECT_BASES` in presetBody.ts) that editor servers
 * need — palette roster, eid → slug/instance resolution, and per-family
 * instance counts.
 *
 * Moved verbatim from the ForgeFX server (live-validated on FM3; goldens
 * frozen from its output under test/gen3/fm3/fixtures/roster.expected.json).
 * The slug is the editor "pack" key clients address block families by.
 */
import { EFFECT_BASES } from './presetBody.js';
import { AXE_FX_III_BLOCKS, resolveBlock, type AxeFxIIIBlock } from '../../gen3/axe-fx-iii/blockTypes.js';
import { deviceProfile } from '../../core/protocol/registry/index.js';

// EFFECT_BASES base name → editor pack slug (lowercased pack key the client sends).
// Authoritative + complete: eid→slug does not depend on a def pack existing.
const BASE_SLUG: Record<string, string> = {
  Input: 'input', Output: 'output', Comp: 'comp', GEQ: 'geq', PEQ: 'peq', Amp: 'amp', Cab: 'cab',
  Reverb: 'reverb', Delay: 'delay', MultiTap: 'multitap', Chorus: 'chorus', Flanger: 'flanger',
  Rotary: 'rotary', Phaser: 'phaser', Wah: 'wah', Formant: 'formant', 'Vol/Pan': 'volume',
  Tremolo: 'tremolo', Pitch: 'pitch', Filter: 'filter', Drive: 'drive', Enhancer: 'enhancer',
  Mixer: 'mixer', Synth: 'synth', Megatap: 'megatap', Gate: 'gate', RingMod: 'ringmod',
  MultiComp: 'multicomp', 'Ten-Tap': 'tentap', Resonator: 'resonator', Looper: 'looper',
  'Plex Delay': 'plex', Send: 'send', Return: 'return', Multiplexer: 'multiplexer',
};

// Friendly palette names for the EFFECT_BASES base keys (else the base key is used as-is).
const PRETTY_NAME: Record<string, string> = {
  Comp: 'Compressor', MultiComp: 'Multiband Comp', PEQ: 'Parametric EQ', GEQ: 'Graphic EQ',
  'Vol/Pan': 'Volume/Pan', RingMod: 'Ring Modulator', MultiTap: 'Multitap Delay',
  Megatap: 'Megatap Delay', 'Ten-Tap': 'Ten-Tap Delay', Drive: 'Drive', Cab: 'Cab',
  Send: 'Send', Return: 'Return',
};

// Catalog groupCode → pack slug (for per-family instance counts from the v1.4 spec catalog).
const GROUP_SLUG: Record<string, string> = {
  IN: 'input', OUT: 'output', CMP: 'comp', GEQ: 'geq', PEQ: 'peq', AMP: 'amp', CAB: 'cab',
  REV: 'reverb', DLY: 'delay', MTD: 'multitap', CHO: 'chorus', FLG: 'flanger', ROT: 'rotary',
  PHA: 'phaser', WAH: 'wah', FRM: 'formant', VOL: 'volume', PTR: 'tremolo', PIT: 'pitch',
  FIL: 'filter', FUZ: 'drive', ENH: 'enhancer', MIX: 'mixer', SYN: 'synth', MGD: 'megatap',
  GAT: 'gate', RNG: 'ringmod', MBC: 'multicomp', TTD: 'tentap', RES: 'resonator', LPR: 'looper',
  PLX: 'plex', SND: 'send', RTN: 'return', MUX: 'multiplexer',
};

const INSTANCE_COUNT: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  for (const b of AXE_FX_III_BLOCKS) {
    const slug = GROUP_SLUG[b.groupCode];
    if (slug) out[slug] = b.instances;
  }
  return out;
})();

/** Number of addressable instances the SHARED gen-3 roster reserves for a family
 *  (default 4 if unlisted). `instance_N_id = base eid + (N-1)`.
 *
 *  This is a roster/addressing span, NOT a per-device measurement: the FM9 instance
 *  counts are unknown (no FM9 firmware image or instance capture), so do not read
 *  this as "the FM9 has N of this block". A device profile's own cap is the final
 *  arbiter; `effectIdSpansForModel` returns empty FM9 instance limits for exactly
 *  this reason.
 *
 *  Pass a MODEL BYTE as the first argument for the device-true count — see the
 *  2-argument overload below, which reads the capability registry and returns
 *  `null` when the device's per-family count is unknown.
 */
export function blockInstances(slug: string): number;
/**
 * Device-true instance count of a block family on one model (W-CORE C9).
 *
 * Sourced from `deviceProfile(model).blocks.instanceCounts` — the registry's
 * per-class counts (FM3 `{input 1, output 1, most_audio 4, multiplexer 3,
 * virtual_singleton 1}`, III `{input 5, output 4, most_audio 4, multiplexer 4,
 * singleton 1}`) — NOT from the III-derived shared roster the 1-argument form
 * reports.
 *
 * Returns:
 *   - a number  → the device's count for this family;
 *   - `null`    → the device's per-family count is UNKNOWN (FM9 today:
 *                 `instanceCounts: null`) — callers must refuse an
 *                 instance-addressed write, never guess;
 *   - `1`       → a linear topology (VP4/AM4): one instance per slot.
 *   - `undefined` → the slug/name is not a roster block (no claim at all).
 *
 * Throws `UnsupportedModelError` for a model byte outside the registry.
 */
export function blockInstances(model: number, slug: string): number | null | undefined;
export function blockInstances(modelOrSlug: number | string, slug?: string): number | null | undefined {
  if (typeof modelOrSlug === 'string') return INSTANCE_COUNT[modelOrSlug.toLowerCase()] ?? 4;

  const profile = deviceProfile(modelOrSlug);
  if (profile.topology.kind === 'linear') return profile.topology.instancesPerSlot ?? 1;
  const counts = profile.blocks.instanceCounts;
  if (counts === null) return null;
  const block = blockForSlugOrName(slug ?? '');
  if (block === undefined) return undefined;
  return instanceCountOf(counts, block);
}

/** Inverse of {@link BASE_SLUG}: editor pack slug → `EFFECT_BASES` base name. */
const BASE_BY_SLUG: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.values(EFFECT_BASES).map((base) => [BASE_SLUG[base] ?? base.toLowerCase(), base])),
);

/** Resolve an editor pack slug (`amp`, `volume`) or a block name (`Amp`) to a roster row. */
function blockForSlugOrName(ref: string): AxeFxIIIBlock | undefined {
  const trimmed = ref.trim();
  if (trimmed.length === 0) return undefined;
  return resolveBlock(BASE_BY_SLUG[trimmed.toLowerCase()] ?? trimmed);
}

/**
 * The registry's coarse instance class of a roster row. The registry states the
 * counts per class (it does not restate one number per family), so the class is
 * derived from the roster: `IN`/`OUT`/`MUX` keep their own keys, a one-instance
 * row is a singleton, everything else is `most_audio`.
 */
function instanceClassOf(block: AxeFxIIIBlock): string {
  if (block.instances === 1) return 'singleton';
  switch (block.groupCode) {
    case 'IN':
      return 'input';
    case 'OUT':
      return 'output';
    case 'MUX':
      return 'multiplexer';
    default:
      return 'most_audio';
  }
}

function instanceCountOf(
  counts: Readonly<Record<string, number | null>>,
  block: AxeFxIIIBlock,
): number | null | undefined {
  const cls = instanceClassOf(block);
  if (cls === 'singleton') return counts['singleton'] ?? counts['virtual_singleton'] ?? undefined;
  return counts[cls] ?? undefined;
}

/**
 * Raised when an instance-addressed operation targets a family whose count on
 * THIS device is unknown. Carries the registry facts so a caller can present
 * the closing evidence instead of a bare refusal.
 */
export class UnknownInstanceCountError extends Error {
  readonly modelByte: number;
  readonly block: string;
  readonly instance: number;
  constructor(operation: string, modelByte: number, block: string, instance: number, closingEvidence: string) {
    const hex = `0x${(modelByte & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
    super(
      `${operation}: ${block} instance ${instance} on model ${hex} is NOT addressable — the ` +
        `device's per-family instance count is UNKNOWN (capability registry blocks.instanceCounts ` +
        `is null). Only instance 1 (the family's first effect id) is usable until the count is ` +
        `established. Closing evidence: ${closingEvidence}`,
    );
    this.name = 'UnknownInstanceCountError';
    this.modelByte = modelByte;
    this.block = block;
    this.instance = instance;
  }
}

/**
 * Refuse an instance-addressed WRITE (W-CORE C9) when the device's count is
 * unknown. `instance` 1 / undefined is always allowed.
 *
 * Scope, stated so it cannot drift:
 *   - `instanceCounts === null` (FM9 today) → instance > 1 throws
 *     {@link UnknownInstanceCountError} BEFORE a frame is built;
 *   - a KNOWN count → no gate here: the existing effect-id resolver already
 *     bounds `instance` by the shared roster span, so III/FM3 bytes are
 *     unchanged (byte-identity anchor);
 *   - a linear device → single instance per slot; the caller's own gate applies;
 *   - an unknown block ref → no claim; the resolver reports the unknown block.
 */
export function assertInstanceAddressable(
  operation: string,
  modelByte: number,
  blockRef: string,
  instance: number | undefined,
): void {
  if (instance === undefined || instance <= 1) return;
  const profile = deviceProfile(modelByte);
  if (profile.topology.kind === 'linear') return;
  if (profile.blocks.instanceCounts !== null) return;
  const block = blockForSlugOrName(blockRef);
  if (block === undefined) return;
  throw new UnknownInstanceCountError(
    operation,
    modelByte,
    block.name,
    instance,
    profile.blocks.instanceCountsUnknown?.closingEvidence ??
      'a per-family instance-count capture on this model',
  );
}

/** Full placeable-block roster from the authoritative base table:
 *  { slug, name, page = base eid }, sorted by display name. */
export function effectRoster(): { slug: string; name: string; page: number }[] {
  return Object.entries(EFFECT_BASES)
    .map(([id, base]) => ({ slug: BASE_SLUG[base] ?? base.toLowerCase(), name: PRETTY_NAME[base] ?? base, page: Number(id) }))
    .filter((e) => !!e.slug)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** effect id → { slug, instance } (1-based), or null for shunts / unknown / clear (eid 0). */
export function blockRefForEid(eid: number): { slug: string; instance: number } | null {
  if (EFFECT_BASES[eid]) {
    const slug = BASE_SLUG[EFFECT_BASES[eid]!];
    return slug ? { slug, instance: 1 } : null;
  }
  for (const [baseId, name] of Object.entries(EFFECT_BASES)) {
    const d = eid - Number(baseId);
    if (d > 0 && d <= 3) {
      const slug = BASE_SLUG[name];
      return slug ? { slug, instance: d + 1 } : null;
    }
  }
  return null;
}

/** effect id (base..base+3) → editor pack slug, from the canonical base table. */
export function slugForEffectId(eid: number): string | null {
  return blockRefForEid(eid)?.slug ?? null;
}
