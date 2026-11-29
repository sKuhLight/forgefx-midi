/**
 * Capability-registry API + acceptance test (W-CORE C1).
 *
 * Pins the acceptance list from `DEHARDCODE-REQUIREMENTS.md` §2 and the
 * unknown-vs-unsupported rule from §11 (C10), plus a conformance check that the
 * typed profile and the shipped device descriptor agree on topology/limits.
 */
import {
  DEVICE_PROFILES,
  DEVICE_SLUGS,
  SUPPORTED_MODEL_BYTES,
  UnsupportedModelError,
  availabilityOf,
  classifyUnavailable,
  describeAvailability,
  deviceProfile,
  deviceProfileBySlug,
  isConfirmedUnsupported,
  isUnproven,
  normalizeOperationId,
  operationKey,
} from '../../../src/core/protocol/registry/index.js';
import type { GridTopology, LinearTopology } from '../../../src/core/protocol/registry/index.js';
import {
  AXEFX3_DESCRIPTOR,
  FM3_DESCRIPTOR,
  FM9_DESCRIPTOR,
  VP4_DESCRIPTOR,
} from '../../../src/devices/gen3/index.js';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: ${a} !== expected ${e}`);
}

const cases: Array<() => void> = [];

// ── C1 acceptance ────────────────────────────────────────────────────────────

cases.push(() => {
  eq((deviceProfile(0x10).topology as GridTopology).rows, 6, 'III topology rows');
  eq((deviceProfile(0x11).topology as GridTopology).rows, 4, 'FM3 topology rows');
  eq((deviceProfile(0x12).topology as GridTopology).rows, 6, 'FM9 topology rows');
});

cases.push(() => {
  const vp4 = deviceProfile(0x14);
  eq(vp4.topology.kind, 'linear', 'VP4 topology kind');
  assert(!('rows' in vp4.topology), 'VP4 topology must not expose rows');
  assert(!('cols' in vp4.topology), 'VP4 topology must not expose cols');
  eq((vp4.topology as LinearTopology).slots, 4, 'VP4 slots');
  const am4 = deviceProfile(0x15);
  eq(am4.topology.kind, 'linear', 'AM4 topology kind');
  assert(!('rows' in am4.topology), 'AM4 topology must not expose rows');
});

cases.push(() => {
  eq(deviceProfile(0x15).parameterPlane.kind, 'am4-action-header', 'AM4 parameter plane');
  eq(deviceProfile(0x14).parameterPlane.kind, 'vp4-length-header', 'VP4 parameter plane');
  eq(deviceProfile(0x10).parameterPlane.kind, 'gen3-subop', 'III parameter plane');
});

cases.push(() => {
  for (const bad of [0x13, 0x00, 0x7f, 0x99]) {
    let err: unknown;
    try { deviceProfile(bad); } catch (e) { err = e; }
    assert(err instanceof UnsupportedModelError, `model 0x${bad.toString(16)} must throw UnsupportedModelError`);
    const msg = (err as Error).message;
    for (const byte of ['0x10', '0x11', '0x12', '0x14', '0x15']) {
      assert(msg.includes(byte), `error for 0x${bad.toString(16)} must list ${byte}: ${msg}`);
    }
  }
  eq(SUPPORTED_MODEL_BYTES, [0x10, 0x11, 0x12, 0x14, 0x15], 'supported model bytes');
});

cases.push(() => {
  // Frozen, all the way down.
  for (const slug of DEVICE_SLUGS) {
    const p = DEVICE_PROFILES[slug];
    assert(Object.isFrozen(p), `${slug} profile is frozen`);
    assert(Object.isFrozen(p.topology), `${slug} topology is frozen`);
    assert(Object.isFrozen(p.transport), `${slug} transport is frozen`);
    assert(Object.isFrozen(p.availability), `${slug} availability is frozen`);
  }
  let mutated = false;
  try {
    (deviceProfile(0x14) as unknown as { displayName: string }).displayName = 'nope';
  } catch { mutated = true; }
  assert(mutated || deviceProfile(0x14).displayName === 'Fractal VP4', 'profile cannot be mutated');
});

cases.push(() => {
  // Every fact leaf carries e + pv + src (schema fact shape).
  let facts = 0;
  const walk = (node: unknown, path: string): void => {
    if (node === null || typeof node !== 'object') return;
    const rec = node as Record<string, unknown>;
    if ('v' in rec) {
      facts += 1;
      for (const key of ['e', 'pv', 'src']) {
        assert(key in rec, `${path}: fact is missing "${key}"`);
      }
      assert(typeof rec.src === 'string' && rec.src.length > 0, `${path}: fact has an empty src`);
    }
    for (const [k, v] of Object.entries(rec)) walk(v, `${path}.${k}`);
  };
  for (const slug of DEVICE_SLUGS) walk(DEVICE_PROFILES[slug], slug);
  assert(facts >= 40, `expected a substantial fact set, got ${facts}`);
});

cases.push(() => {
  // No catalogue data is inlined into a profile (C1 rule).
  for (const slug of DEVICE_SLUGS) {
    const ref = DEVICE_PROFILES[slug].catalogue.ref;
    assert(ref.length > 0, `${slug}: catalogue ref`);
    assert(!('params_by_family' in DEVICE_PROFILES[slug]), `${slug}: profile must not inline the catalogue`);
  }
});

// ── C10: unknown ≠ confirmed-unsupported ─────────────────────────────────────

cases.push(() => {
  eq(availabilityOf('vp4', '0x5D'), 'confirmed-unsupported', 'VP4 0x5D');
  eq(availabilityOf('axe-fx-iii', '0x1C'), 'unknown', 'III 0x1C');
  eq(availabilityOf(0x10, 0x77), 'unknown', 'unassessed operation');
  const d = describeAvailability(0x10, 0x77);
  eq(d.assessed, false, 'unassessed operation is not assessed');
  assert(!isConfirmedUnsupported('axe-fx-iii', '0x1C'), 'unknown is not confirmed-unsupported');
  assert(isUnproven('axe-fx-iii', '0x1C'), 'unknown is unproven');
});

cases.push(() => {
  assert(isConfirmedUnsupported('vp4', '0x5D'), 'VP4 0x5D is confirmed-unsupported');
  const entry = describeAvailability('vp4', '0x5D');
  assert(entry.basis !== undefined && entry.basis.length > 0, 'confirmed-unsupported needs a build-scoped basis');
  assert(/fw 4|VP4/.test(entry.basis!), `basis names the artifact: ${entry.basis}`);
});

cases.push(() => {
  // Every confirmed-unsupported record carries a basis; no unknown does.
  for (const slug of DEVICE_SLUGS) {
    for (const [op, entry] of Object.entries(DEVICE_PROFILES[slug].availability)) {
      if (entry.state === 'confirmed-unsupported') {
        assert((entry.unsupportedBasis ?? '').length > 0, `${slug} ${op}: confirmed-unsupported without basis`);
      } else {
        assert(entry.unsupportedBasis === undefined, `${slug} ${op}: basis only belongs to confirmed-unsupported`);
      }
    }
  }
});

cases.push(() => {
  // VP4 cab/IR is OPEN (unknown), never asserted absent; amp absence is a fact.
  const vp4 = deviceProfile(0x14);
  const cab = vp4.unknowns.find((u) => /cab\/IR/i.test(u.what));
  assert(cab !== undefined, 'VP4 cab/IR must be an explicit unknown');
  eq(cab!.state, 'unknown', 'VP4 cab/IR state');
  assert(/IR 1:/.test(cab!.what), 'VP4 cab/IR unknown cites the firmware IR strings');
});

// ── operation keys / lookups ─────────────────────────────────────────────────

cases.push(() => {
  eq(operationKey('external_top', 0x5d), 'func:0x5D', 'func-only key');
  eq(operationKey('func1_sub', 0x01, 0x2e), 'func:0x01/sub:0x2E', 'sub-op key');
  let threw = false;
  try { operationKey('func1_sub', 0x01); } catch { threw = true; }
  assert(threw, 'func1_sub without a sub must throw');
  eq(normalizeOperationId('0x5d'), 'func:0x5D', 'normalize bare func');
  eq(normalizeOperationId('func:0x01/sub:0x2e'), 'func:0x01/sub:0x2E', 'normalize sub key');
  eq(normalizeOperationId(1), 'func:0x01', 'normalize numeric func');
});

cases.push(() => {
  eq(deviceProfileBySlug('vp4').modelByte.v, 0x14, 'slug lookup');
  let threw = false;
  try { deviceProfileBySlug('fm8'); } catch { threw = true; }
  assert(threw, 'unknown slug must throw');
});

// ── registry ↔ descriptor conformance ───────────────────────────────────────

cases.push(() => {
  const pairs = [
    [AXEFX3_DESCRIPTOR, 0x10],
    [FM3_DESCRIPTOR, 0x11],
    [FM9_DESCRIPTOR, 0x12],
    [VP4_DESCRIPTOR, 0x14],
  ] as const;
  for (const [descriptor, model] of pairs) {
    const profile = deviceProfile(model);
    eq(descriptor.capabilities.slot_model, profile.topology.kind === 'grid' ? 'grid' : 'linear',
      `${profile.slug}: descriptor slot_model == profile topology`);
    eq(descriptor.capabilities.scene_count, profile.limits.scenes.v, `${profile.slug}: scene count`);
    if (profile.topology.kind === 'grid') {
      eq(descriptor.capabilities.grid, { rows: profile.topology.rows, cols: profile.topology.cols },
        `${profile.slug}: grid dimensions`);
    } else {
      eq(descriptor.capabilities.grid, undefined, `${profile.slug}: no grid dimensions`);
      eq(descriptor.capabilities.slot_count, profile.topology.slots, `${profile.slug}: serial slot count`);
    }
  }
});

// ── no FM3 leak into VP4 ─────────────────────────────────────────────────────

cases.push(() => {
  const vp4 = JSON.stringify(DEVICE_PROFILES.vp4);
  for (const literal of ['590', '496', '0x220', '24680', '4x12 grid', '1256']) {
    assert(!vp4.includes(literal), `VP4 profile must not inherit the FM3 literal ${literal}`);
  }
});

export function runRegistryTests(): void {
  for (const c of cases) c();
  console.log(`  core/registry: ${REGISTRY_CASE_COUNT} cases PASS`);
}

export const REGISTRY_CASE_COUNT = cases.length;
