/**
 * Regenerate the checked-in capability-registry document.
 *
 * Source of truth: `src/core/protocol/registry/profiles.ts` →
 * `buildRegistryDocument()`. The JSON is a generated artifact; the drift test
 * (`test/core/registry/schema.test.ts`) fails `npm test` if it is stale.
 *
 * Run: `npm run registry:export`
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRegistryDocument } from '../src/core/protocol/registry/registryDocument.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'src', 'core', 'protocol', 'registry', 'capability-registry.json');
const doc = buildRegistryDocument();
writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
console.log(`registry: wrote ${out}`);
