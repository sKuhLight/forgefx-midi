/**
 * Registry JSON-Schema + generation-drift test (W-CORE C1/C15).
 *
 * 1. The checked-in `capability-registry.json` validates against the vendored
 *    `capability-registry.schema.json` (the same artifact the research pack
 *    ships — its sha256 is pinned).
 * 2. The JSON is exactly what `buildRegistryDocument()` renders, so the typed
 *    profiles and the consumable document cannot drift apart.
 * 3. A deliberately corrupted document FAILS, which proves the validator
 *    actually checks something.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildRegistryDocument,
  availabilityOf,
  classifyUnavailable,
} from '../../../src/core/protocol/registry/index.js';
import { validateRegistrySchema } from './jsonSchemaLite.js';

const here = dirname(fileURLToPath(import.meta.url));
const REGISTRY_DIR = join(here, '..', '..', '..', 'src', 'core', 'protocol', 'registry');
const REGISTRY_JSON = join(REGISTRY_DIR, 'capability-registry.json');
const SCHEMA_JSON = join(REGISTRY_DIR, 'capability-registry.schema.json');

/** sha256 of the W-CORE schema this package vendors. */
const EXPECTED_SCHEMA_SHA256 = 'd2de18e31ab73f2c297efc23bff83a6c3a0aab13f30b9cd0d2d3e14c85a4d70b';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const cases: Array<() => void> = [];

cases.push(() => {
  const bytes = readFileSync(SCHEMA_JSON);
  const sha = createHash('sha256').update(bytes).digest('hex');
  assert(sha === EXPECTED_SCHEMA_SHA256, `vendored schema drifted from the W-CORE artifact (${sha})`);
});

cases.push(() => {
  const schema = JSON.parse(readFileSync(SCHEMA_JSON, 'utf8')) as unknown;
  const registry = JSON.parse(readFileSync(REGISTRY_JSON, 'utf8')) as unknown;
  const violations = validateRegistrySchema(schema, registry);
  assert(
    violations.length === 0,
    `registry does not validate against capability-registry.schema.json:\n` +
      violations.slice(0, 20).map((v) => `  ${v.path}: ${v.message}`).join('\n'),
  );
  const doc = registry as { devices: Record<string, { operations: Record<string, unknown> }> };
  assert(Object.keys(doc.devices).length === 5, 'registry carries exactly five devices');
});

cases.push(() => {
  const onDisk = JSON.parse(readFileSync(REGISTRY_JSON, 'utf8')) as unknown;
  const generated = buildRegistryDocument();
  const a = JSON.stringify(onDisk);
  const b = JSON.stringify(generated);
  assert(
    a === b,
    'capability-registry.json is stale — run `npm run registry:export` and commit the result',
  );
});

cases.push(() => {
  // Negative control: a VP4 grid row is impossible by the schema (linear
  // topology has additionalProperties:false), so the validator must reject it.
  const schema = JSON.parse(readFileSync(SCHEMA_JSON, 'utf8')) as unknown;
  const registry = JSON.parse(readFileSync(REGISTRY_JSON, 'utf8')) as {
    devices: Record<string, { topology: Record<string, unknown> }>;
  };
  registry.devices.vp4.topology.rows = 6;
  const violations = validateRegistrySchema(schema, registry);
  assert(
    violations.some((v) => v.path.includes('vp4') && /additionalProperties|oneOf/.test(v.message)),
    'validator must reject a VP4 topology carrying rows',
  );
});

cases.push(() => {
  const schema = JSON.parse(readFileSync(SCHEMA_JSON, 'utf8')) as unknown;
  const registry = JSON.parse(readFileSync(REGISTRY_JSON, 'utf8')) as {
    devices: Record<string, Record<string, unknown>>;
  };
  delete registry.devices.vp4.modelByte;
  const violations = validateRegistrySchema(schema, registry);
  assert(
    violations.some((v) => /required.*modelByte/.test(v.message)),
    'validator must reject a device without modelByte',
  );
});

cases.push(() => {
  // The C10 pins are present in the consumable document, not only in TS.
  assert(availabilityOf('vp4', '0x5D') === 'confirmed-unsupported', 'registry: VP4 0x5D confirmed-unsupported');
  assert(availabilityOf('axe-fx-iii', '0x1C') === 'unknown', 'registry: III 0x1C unknown');
  assert(classifyUnavailable('axe-fx-iii', '0x1C') === 'unclassified', 'registry: III 0x1C is unclassified');
  assert(classifyUnavailable('vp4', '0x5D') === 'unsupported', 'registry: VP4 0x5D is unsupported');
});

export function runRegistrySchemaTests(): void {
  for (const c of cases) c();
  console.log(`  core/registry/schema: ${REGISTRY_SCHEMA_CASE_COUNT} cases PASS (5 devices validate)`);
}

export const REGISTRY_SCHEMA_CASE_COUNT = cases.length;
