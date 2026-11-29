/**
 * support/status.ts — structured support-status types + the ONE renderer.
 *
 * The catalog's human-readable `support_status` string is a DERIVED view, never
 * a source of truth. The source of truth is a per-device `SupportStatus`: a
 * fixed, closed capability key set, where every capability carries an explicit
 * `CapabilityState`, one scoped sentence and the evidence references that
 * justify it. `renderSupportStatus()` mechanically maps the capability named by
 * `headline.tier_from` to the legacy first token (`hardware-verified` /
 * `community-beta`) and appends the device's caveats verbatim.
 *
 * Design constraints (AM4/VP4-INTEGRATION-SPEC §3.4):
 *   - There is NO device-wide evidence field, on purpose: a coarse claim cannot
 *     be re-introduced without adding an obvious new field.
 *   - `headline.verified_states` is the per-device threshold set. A capability
 *     state yields `hardware-verified` only when the evidence behind it really
 *     qualifies that operation; an operation-scoped qualification stays scoped
 *     in the caveats.
 *   - Capability statements may not contain device-wide wording (`device`,
 *     `all params`, `all operations`) — enforced at render time so a regression
 *     fails `catalog:export` instead of shipping silently.
 *
 * Pure data + pure functions: no I/O, no `node:*`. Browser-safe by
 * construction (probed by `scripts/check-browser-safe.ts`).
 */

export const SUPPORT_SCHEMA = 'fractal-support/1' as const;

/** What kind of artifact an evidence reference is. Assigned per evidence body. */
export type EvidenceCategory =
  /** Physical/historical observations made on real hardware, ours or a donor's. */
  | 'historical-hardware-observations'
  /** Frames observed in a real capture; not necessarily sent by this library. */
  | 'community-captures'
  /** Vendor-editor metadata: labels, ranges, enums, layouts. Display-side only. */
  | 'editor-derived-metadata'
  /** Facts read statically out of a firmware image or dispatch table. */
  | 'firmware-derived-facts'
  /** Round-trip/fixture proven offline; no hardware involved. */
  | 'offline-tested-impl'
  /** A named operation qualified on real hardware (kept operation-scoped). */
  | 'operation-specific-hw-qual'
  /** Evidence that only holds for a named firmware version. */
  | 'firmware-version-specific-compat';

export interface EvidenceRef {
  category: EvidenceCategory;
  /** Repo-relative path, or `capture:<id>` for material not committed here. */
  artifact: string;
  /** The exact slice this reference qualifies — never the whole product line. */
  scope: string;
  /** ISO date of the observation, when the artifact records one. */
  date?: string;
  /** e.g. '2.00' | '13.0' | '4.04'; null when the artifact does not record it. */
  firmware?: string | null;
}

/**
 * How far one capability has actually been proven.
 *
 * `wire-verified` is the only state that can clear a device's headline
 * threshold on its own; `capture-verified` is weaker by construction (observed,
 * not necessarily exercised by us / not scored as a qualification).
 */
export type CapabilityState =
  /** Physical wire, byte-exact, scope named in the statement. */
  | 'wire-verified'
  /** Observed in a real capture; not necessarily sent by us. */
  | 'capture-verified'
  /** Vendor-editor metadata; display/labels only. */
  | 'editor-derived'
  /** Read statically out of a firmware image. */
  | 'firmware-derived'
  /** Round-trip/fixture proven, no hardware. */
  | 'offline-tested'
  /** No evidence yet — no capability claimed. */
  | 'unverified'
  /** Known not decodable / known absent with the reason recorded. */
  | 'blocked';

export interface CapabilityStatus {
  state: CapabilityState;
  /** One sentence. MUST name the scope. No device-wide wording. */
  statement: string;
  evidence: readonly EvidenceRef[];
}

/**
 * Closed capability key set — identical for every device. A capability a
 * device has not audited stays `unverified` via `capabilities()`; the key is
 * never omitted, so "absent evidence" and "not applicable" cannot be confused
 * with "verified".
 */
export const CAPABILITY_KEYS = [
  'envelope.checksum',
  'parameter.addressing',
  'parameter.read',
  'parameter.write.continuous',
  'parameter.write.discrete',
  'parameter.display-calibration',
  'block.placement',
  'scene.switch',
  'preset.switch',
  'preset.save',
  'preset.dump.framing',
  'preset.body.decode',
  'cab.name-read',
  'telemetry.meters',
  'telemetry.tuner',
  'firmware.envelope',
  'firmware.image.decode',
  'dispatch.table',
  'dispatch.action-semantics',
  'editor.metadata',
] as const;

export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];

export type CapabilityMap = Readonly<Record<CapabilityKey, CapabilityStatus>>;

export interface SupportStatus {
  schema: typeof SUPPORT_SCHEMA;
  device: string;
  /** Firmware versions the evidence actually covers (image and captures apart). */
  firmware_basis: readonly string[];
  capabilities: CapabilityMap;
  /** The derived first token + the caveats the renderer appends, in order. */
  headline: {
    /** Capability key the tier is derived from. */
    tier_from: CapabilityKey;
    /** Capability states that count as verified FOR THIS DEVICE. */
    verified_states: readonly CapabilityState[];
    /** Appended verbatim, in order. These carry the scope. */
    caveats: readonly string[];
  };
}

/** Default for a capability a device has not audited: no claim, no evidence. */
export const UNVERIFIED_CAPABILITY: CapabilityStatus = Object.freeze({
  state: 'unverified',
  statement: 'not audited in this catalogue — no capability claimed',
  evidence: [] as readonly EvidenceRef[],
});

/**
 * Build a complete capability map from the capabilities a device actually has
 * evidence for. Every unlisted key becomes `UNVERIFIED_CAPABILITY`, so the
 * structured object is always complete and the derivation can name any key.
 */
export function capabilities(
  partial: Partial<Record<CapabilityKey, CapabilityStatus>>,
): CapabilityMap {
  const out = {} as Record<CapabilityKey, CapabilityStatus>;
  for (const key of CAPABILITY_KEYS) out[key] = partial[key] ?? UNVERIFIED_CAPABILITY;
  return Object.freeze(out);
}

/** Device-wide wording is forbidden: it is how a coarse claim gets re-adopted. */
const FORBIDDEN_SCOPE_WORDS = /\b(?:devices?|all params|all operations)\b/i;

function assertScoped(where: string, text: string): void {
  if (FORBIDDEN_SCOPE_WORDS.test(text)) {
    throw new Error(`support: ${where} uses device-wide wording: "${text}"`);
  }
}

/**
 * Derive the legacy `support_status` string from the structured evidence.
 *
 *   tier    = verified_states.includes(capabilities[tier_from].state)
 *               ? 'hardware-verified' : 'community-beta'
 *   label   = `${tier} (${caveats.join('; ')})`
 *
 * Throws on an unknown `tier_from`, a missing caveat list, or forbidden
 * device-wide wording, so an overclaiming label cannot be generated.
 */
export function renderSupportStatus(s: SupportStatus): string {
  if (s.schema !== SUPPORT_SCHEMA) {
    throw new Error(`support: ${s.device} has schema "${s.schema}", expected "${SUPPORT_SCHEMA}"`);
  }
  const cap = s.capabilities[s.headline.tier_from];
  if (!cap) {
    throw new Error(`support: ${s.device} headline names unknown capability ${s.headline.tier_from}`);
  }
  if (s.headline.caveats.length === 0) {
    throw new Error(`support: ${s.device} has no caveats — the derived label must carry its scope`);
  }
  for (const key of CAPABILITY_KEYS) {
    const entry = s.capabilities[key];
    if (!entry) throw new Error(`support: ${s.device} is missing capability ${key}`);
    assertScoped(`${s.device}/${key}`, entry.statement);
  }
  for (const caveat of s.headline.caveats) assertScoped(`${s.device}/headline`, caveat);

  const tier = s.headline.verified_states.includes(cap.state)
    ? 'hardware-verified'
    : 'community-beta';
  return `${tier} (${s.headline.caveats.join('; ')})`;
}
