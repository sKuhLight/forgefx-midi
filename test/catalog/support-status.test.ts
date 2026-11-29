/**
 * catalog/support-status — the derived support label must be traceable.
 *
 * `catalog/<device>.json.support_status` is only a VIEW: the source of truth is
 * the structured `support` object (closed capability set, per-capability state,
 * scoped statement, evidence refs) and the single renderer in
 * `src/support/status.ts`. This suite fails if:
 *   - any committed catalog's `support_status` is not exactly
 *     `renderSupportStatus(catalog.support)` (i.e. someone hand-edited the
 *     label, or forgot to regenerate),
 *   - a capability key is missing / malformed,
 *   - a statement or caveat claims device-wide scope,
 *   - an evidence artifact path does not exist and is not a `capture:` ref,
 *   - the per-device honesty pins below move (AM4 stays operation-scoped, VP4
 *     stays uncalibrated, FM9/III stay community-beta, II/gen1 keep their
 *     unchanged labels).
 *
 * Reads the committed JSON on purpose: this is an output-consistency test, not
 * a unit test of the renderer. `catalog:check` separately proves the JSON is
 * current with `scripts/export-catalog.ts`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CAPABILITY_KEYS,
  SUPPORT_SCHEMA,
  renderSupportStatus,
  type CapabilityState,
  type SupportStatus,
} from '../../src/support/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CATALOG = join(ROOT, 'catalog');

const DEVICES = ['am4', 'axe-fx-ii', 'axe-fx-iii', 'fm3', 'fm9', 'vp4', 'axe-fx-gen1'] as const;

const STATES: readonly CapabilityState[] = [
  'wire-verified',
  'capture-verified',
  'editor-derived',
  'firmware-derived',
  'offline-tested',
  'unverified',
  'blocked',
];

/** Same rule the renderer enforces, restated so the failure names the file. */
const FORBIDDEN_SCOPE = /\b(?:devices?|all params|all operations)\b/i;

interface CatalogFile {
  schema_version: number;
  device: string;
  support_status: string;
  support: SupportStatus;
}

/** 5 device-driven cases × 7 devices + 7 global honesty/index pins. */
export const SUPPORT_STATUS_CASE_COUNT = 7 * 5 + 7;

function readCatalog(device: string): CatalogFile {
  return JSON.parse(readFileSync(join(CATALOG, `${device}.json`), 'utf8')) as CatalogFile;
}

export function runSupportStatusTests(): void {
  const fail = (msg: string): never => {
    throw new Error(`[catalog/support-status] ${msg}`);
  };

  for (const device of DEVICES) {
    const cat = readCatalog(device);
    const support = cat.support;

    // (a) the shipped label is exactly the derived one.
    const derived = renderSupportStatus(support);
    if (cat.support_status !== derived) {
      fail(`${device}: support_status is not derived from support\n  shipped: ${cat.support_status}\n  derived: ${derived}`);
    }

    // (b) identity + schema.
    if (support.schema !== SUPPORT_SCHEMA) fail(`${device}: support.schema = ${String(support.schema)}`);
    if (support.device !== cat.device) fail(`${device}: support.device = ${support.device}`);
    if (!Array.isArray(support.firmware_basis)) fail(`${device}: firmware_basis missing`);

    // (c) every closed key present and well-formed.
    for (const key of CAPABILITY_KEYS) {
      const entry = support.capabilities[key];
      if (!entry) fail(`${device}: capability ${key} missing`);
      if (!STATES.includes(entry.state)) fail(`${device}/${key}: state "${String(entry.state)}"`);
      if (typeof entry.statement !== 'string' || entry.statement.length < 20) {
        fail(`${device}/${key}: statement too short to name a scope`);
      }
      if (!Array.isArray(entry.evidence)) fail(`${device}/${key}: evidence is not an array`);
    }

    // (d) no device-wide wording, in the statements or the caveats.
    for (const key of CAPABILITY_KEYS) {
      if (FORBIDDEN_SCOPE.test(support.capabilities[key].statement)) {
        fail(`${device}/${key}: device-wide wording in statement`);
      }
    }
    for (const caveat of support.headline.caveats) {
      if (FORBIDDEN_SCOPE.test(caveat)) fail(`${device}: device-wide wording in caveat: ${caveat}`);
    }

    // (e) the evidence is real: repo paths must exist, captures are tagged.
    for (const key of CAPABILITY_KEYS) {
      for (const ev of support.capabilities[key].evidence) {
        if (ev.artifact.startsWith('capture:')) continue;
        if (!existsSync(join(ROOT, ev.artifact))) {
          fail(`${device}/${key}: evidence artifact does not exist: ${ev.artifact}`);
        }
      }
    }
  }

  // (f) index.json agrees with the per-device files.
  const index = JSON.parse(readFileSync(join(CATALOG, 'index.json'), 'utf8')) as {
    support_schema?: string;
    devices: Array<{ device: string; support_status: string }>;
  };
  if (index.devices.length !== DEVICES.length) fail(`index.json lists ${index.devices.length} devices`);
  for (const device of DEVICES) {
    const entry = index.devices.find((d) => d.device === device);
    if (!entry) fail(`index.json is missing ${device}`);
    if (entry.support_status !== readCatalog(device).support_status) {
      fail(`index.json support_status for ${device} does not match the device file`);
    }
  }

  // (g) the structured schema version is advertised once, at the index level.
  if (index.support_schema !== SUPPORT_SCHEMA) fail(`index.json support_schema = ${String(index.support_schema)}`);

  // (h) AM4: operation-scoped hardware qualification, not a bare device-wide word.
  const am4 = readCatalog('am4').support;
  const am4Label = readCatalog('am4').support_status;
  if (am4.capabilities['parameter.addressing'].state !== 'wire-verified') {
    fail('AM4 parameter.addressing must be wire-verified (fn 0x1F founder-rig qualification)');
  }
  if (am4.capabilities['parameter.display-calibration'].state !== 'editor-derived') {
    fail('AM4 display calibration must stay editor-derived');
  }
  if (am4.capabilities['dispatch.action-semantics'].state !== 'blocked') {
    fail('AM4 dispatch.action-semantics must stay blocked');
  }
  if (!am4Label.startsWith('hardware-verified (')) fail(`AM4 label tier changed: ${am4Label}`);
  if (!/not hardware-qualified/i.test(am4Label)) {
    fail('AM4 label must state that writes are not hardware-qualified');
  }
  if (!/editor-derived/i.test(am4Label)) {
    fail('AM4 label must state that display calibration is editor-derived');
  }

  // (i) VP4: uncalibrated, no discrete writes, still community-beta.
  const vp4 = readCatalog('vp4').support;
  if (vp4.capabilities['parameter.addressing'].state !== 'editor-derived') {
    fail('VP4 parameter.addressing must stay editor-derived');
  }
  if (vp4.capabilities['parameter.display-calibration'].state !== 'unverified') {
    fail('VP4 display calibration must stay unverified');
  }
  if (vp4.capabilities['parameter.write.discrete'].state !== 'blocked') {
    fail('VP4 discrete writes must stay blocked');
  }
  if (!readCatalog('vp4').support_status.startsWith('community-beta (')) {
    fail('VP4 label tier changed');
  }

  // (j) FM3 is the one profile with hardware-qualified reads; the label says so.
  if (!readCatalog('fm3').support_status.startsWith('hardware-verified (')) {
    fail('FM3 should derive hardware-verified from its qualified reads');
  }

  // (k) FM9 / III have capture-observed addressing but no scored qualification.
  for (const device of ['fm9', 'axe-fx-iii'] as const) {
    const status = readCatalog(device).support_status;
    if (!status.startsWith('community-beta (')) fail(`${device} must stay community-beta: ${status}`);
    if (readCatalog(device).support.capabilities['parameter.addressing'].state !== 'capture-verified') {
      fail(`${device} addressing must be capture-verified, not qualified`);
    }
  }

  // (l) out-of-campaign devices keep their labels byte-for-byte.
  const axefx2 = readCatalog('axe-fx-ii').support_status;
  if (axefx2 !== 'hardware-verified (XL+, firmware Quantum 8.02)') {
    fail(`Axe-Fx II label changed: ${axefx2}`);
  }
  const gen1 = readCatalog('axe-fx-gen1').support_status;
  const gen1Expected =
    'community-beta (decoded byte-exactly from the published gen-1 SysEx spec; ' +
    'not hardware-verified; params with scaling "pending" require raw wire values)';
  if (gen1 !== gen1Expected) fail(`gen-1 label changed: ${gen1}`);
}
