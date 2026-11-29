/**
 * support/index.ts — structured, evidence-derived support status.
 *
 * Internal build-time metadata: `scripts/export-catalog.ts` imports the
 * per-device objects, derives `support_status` with `renderSupportStatus()`,
 * and emits both the legacy string and the structured object into
 * `catalog/<device>.json`. Not part of the runtime codec surface.
 *
 * Browser-safe: pure types + pure functions, no I/O, no `node:*`.
 */
export {
  CAPABILITY_KEYS,
  SUPPORT_SCHEMA,
  UNVERIFIED_CAPABILITY,
  capabilities,
  renderSupportStatus,
  type CapabilityKey,
  type CapabilityMap,
  type CapabilityState,
  type CapabilityStatus,
  type EvidenceCategory,
  type EvidenceRef,
  type SupportStatus,
} from './status.js';

export {
  AM4_SUPPORT,
  AXEFX2_SUPPORT,
  AXEFX3_SUPPORT,
  FM3_SUPPORT,
  FM9_SUPPORT,
  GEN1_SUPPORT,
  VP4_SUPPORT,
} from './evidence.js';
