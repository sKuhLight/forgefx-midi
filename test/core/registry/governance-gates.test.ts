/**
 * C15 — governance registration gate.
 *
 * The campaign's correction fixtures and acceptance suites are only a gate if
 * the single test runner actually executes them. This suite fails if any
 * governance suite is dropped from `test/run-all.ts`, if the collision/divergence
 * fixtures stop being the documented size, or if the artefact they pin is gone.
 *
 * DEHARDCODE §11 item 9 also requires the pre-existing suites to stay green
 * (`setparam`, `subactions`, `readpolls`, `gridlayout`, `routing`, `typename`,
 * `graphs`, `boundcodec` + the FM3 frozen goldens). Those are checked here by
 * runner identity so a rename cannot silence them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEVICE_DIVERGENCE_FIXTURE,
  NAMESPACE_COLLISION_FIXTURE,
} from '../../../src/core/protocol/registry/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '..', '..', '..');
const RUN_ALL = readFileSync(join(REPO, 'test', 'run-all.ts'), 'utf8');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[governance-gates] ${msg}`);
}

const cases: Array<() => void> = [];

/** Suite runner → the file that must exist (all under test/). */
const GOVERNANCE_SUITES: ReadonlyArray<{ runner: string; file: string; what: string }> = Object.freeze([
  { runner: 'runNoFm3LeakTests', file: 'test/core/registry/no-fm3-leak.test.ts', what: 'C15 no-FM3-leak grep gate' },
  { runner: 'runImportGraphTests', file: 'test/core/registry/import-graph.test.ts', what: 'C7/C15 gen3<->am4 import graph' },
  { runner: 'runCoverageRegressionTests', file: 'test/core/registry/coverage-regression.test.ts', what: 'C16 coverage regression' },
  { runner: 'runRegistryTests', file: 'test/core/registry/registry.test.ts', what: 'C1 registry (profiles, topology union, availability)' },
  { runner: 'runRegistrySchemaTests', file: 'test/core/registry/schema.test.ts', what: 'C1 schema + generation drift' },
  { runner: 'runOperationKeysTests', file: 'test/gen3/common/command-keys.test.ts', what: 'C8 13 collisions + 9 device divergences' },
  { runner: 'runCodecBrandsTests', file: 'test/gen3/common/codec-brands.test.ts', what: 'C3/C4 branded codecs + independent selectors' },
  { runner: 'runGen3TransferProfileTests', file: 'test/gen3/common/transfer-profile.test.ts', what: 'C5 transfer plan per device' },
  { runner: 'runGen3TransferEngineTests', file: 'test/gen3/common/transfer.test.ts', what: 'C5 one transfer engine' },
  { runner: 'runGen3CommonContainerTests', file: 'test/gen3/common/func1-container.test.ts', what: 'C2 func-1 container' },
  { runner: 'runModelRequiredTests', file: 'test/gen3/common/model-required.test.ts', what: 'C2 no default model byte' },
  { runner: 'runGen3StatusRecordTests', file: 'test/gen3/common/status-record.test.ts', what: 'C6 status/grid geometry per model' },
  { runner: 'runPlaneGateTests', file: 'test/gen3/common/plane-gate.test.ts', what: 'C7 AM4 plane refused' },
]);

cases.push(() => {
  const missing: string[] = [];
  for (const suite of GOVERNANCE_SUITES) {
    // POSIX segments in, platform separator out (PACKAGE 28, finding #2).
    if (!existsSync(join(REPO, ...suite.file.split('/')))) missing.push(`${suite.file} (${suite.what})`);
    if (!RUN_ALL.includes(suite.runner)) missing.push(`run-all does not execute ${suite.runner} (${suite.what})`);
  }
  assert(missing.length === 0, `governance suites are not registered:\n  ${missing.join('\n  ')}`);
});

cases.push(() => {
  // The pre-existing suites DEHARDCODE §11.9 requires stay registered.
  const required = [
    'runFm3MetersTests',
    'runGen3SubactionTests',
    'runGen3ReadPollsTests',
    'runGen3GridLayoutTests',
    'runGen3RoutingTests',
    'runGen3TypeNameTests',
    'runGen3GraphsTests',
    'runBoundCodecTests',
    'runGen3StatusDumpTests',
    'runFm3TelemetryTests',
  ];
  const missing = required.filter((runner) => !RUN_ALL.includes(runner));
  assert(missing.length === 0, `pre-existing suites dropped from the runner: ${missing.join(', ')}`);
});

cases.push(() => {
  // C8's checked-in fixtures: 13 documented namespace collisions + 9 semantic
  // divergences, every member resolving to a qualified key.
  assert(NAMESPACE_COLLISION_FIXTURE.length === 13, `namespace collision fixture has ${NAMESPACE_COLLISION_FIXTURE.length} cases, not 13`);
  const keys = new Set<string>();
  for (const collision of NAMESPACE_COLLISION_FIXTURE) {
    assert(collision.members.length >= 2, `collision ${collision.number} has fewer than two members`);
    for (const member of collision.members) {
      keys.add(`${member.namespace}:${member.func}:${member.sub ?? ''}`);
    }
  }
  assert(keys.size >= 26, `collision members do not resolve to distinct qualified keys (${keys.size})`);
  assert(DEVICE_DIVERGENCE_FIXTURE.length === 9, `device divergence fixture has ${DEVICE_DIVERGENCE_FIXTURE.length} cases, not 9`);
});

export const GOVERNANCE_GATES_CASE_COUNT = cases.length;

export function runGovernanceGateTests(): void {
  const failed: string[] = [];
  for (const run of cases) {
    try {
      run();
    } catch (err) {
      failed.push((err as Error).message);
    }
  }
  if (failed.length > 0) throw new Error(failed.join('\n'));
  console.log(`  core/registry/governance-gates: ${cases.length} cases PASS (governance suites registered, fixtures pinned)`);
}
