/**
 * C7/C15 — the device-family import graph.
 *
 * DEHARDCODE §8: "nothing under `src/gen3/**` or `src/core/protocol/planes/gen3.ts`
 * imports `src/am4/**`, and vice versa." The AM4 plane is a different shape
 * (`am4-action-header`), not a Gen-3 variant; an import is how the wrong shape
 * gets re-adopted.
 *
 * Package 18 left exactly one residual: `src/gen3/axe-fx-iii/enumOverlay.ts`
 * imported seven enum arrays from `src/am4/cacheEnums.ts` (provenance
 * `'am4-shared'`). Package 19 severs it: the audited vocabulary now lives in
 * `src/gen3/axe-fx-iii/effectTypeVocabulary.ts`, and this suite fails if ANY
 * `src/gen3 → src/am4` import comes back — catalogue or plane, static or
 * dynamic.
 *
 * The capability registry (`src/core/protocol/registry/**`) is also checked: it
 * is the single source of device FACTS (C1) and must reference catalogues by
 * string (`catalogue.ref`), never import a device catalogue module.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, '..', '..', '..', 'src');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[import-graph] ${msg}`);
}

interface Source {
  readonly rel: string;
  readonly text: string;
}

function readTree(root: string): Source[] {
  const out: Source[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.endsWith('.ts')) continue;
      out.push({ rel: full.slice(SRC.length + 1).split('\\').join('/'), text: readFileSync(full, 'utf8') });
    }
  };
  walk(join(SRC, root));
  return out;
}

const GEN3 = readTree('gen3');
const AM4 = readTree('am4');
const REGISTRY = readTree('core/protocol/registry');

/** Any static or dynamic import specifier that resolves into `<family>/`. */
const importInto = (family: 'am4' | 'gen3'): RegExp =>
  new RegExp(String.raw`(?:from|import)\s*\(?\s*['"][^'"]*\/${family}\/`, 'g');

function importsFrom(sources: readonly Source[], family: 'am4' | 'gen3'): Source[] {
  return sources.filter((s) => importInto(family).test(s.text));
}

const cases: Array<() => void> = [];

cases.push(() => {
  const offenders = importsFrom(GEN3, 'am4');
  assert(
    offenders.length === 0,
    'src/gen3/** imports src/am4/** (C7: the AM4 plane/catalogue is not a Gen-3 variant): ' +
      offenders.map((s) => `src/${s.rel}`).join(', '),
  );
});

cases.push(() => {
  const offenders = importsFrom(AM4, 'gen3');
  assert(
    offenders.length === 0,
    'src/am4/** imports src/gen3/** (C7: AM4 must not build on the Gen-3 plane): ' +
      offenders.map((s) => `src/${s.rel}`).join(', '),
  );
});

cases.push(() => {
  // The registry holds facts + catalogue REFERENCES, never catalogue code (C1).
  const offenders = REGISTRY.filter(
    (s) =>
      /(?:from|import)\s*\(?\s*['"][^'"]*(?:\/(?:gen3|am4|devices)\/)/.test(s.text) ||
      /(?:from|import)\s*\(?\s*['"][^'"]*catalog\//.test(s.text),
  );
  assert(
    offenders.length === 0,
    'the capability registry imports a device catalogue (use catalogue.ref): ' +
      offenders.map((s) => `src/${s.rel}`).join(', '),
  );
});

cases.push(() => {
  // The sever is real: the gen-3 overlay must not name the AM4 module anywhere,
  // including in prose that a future edit might follow.
  const overlay = GEN3.find((s) => s.rel === 'gen3/axe-fx-iii/enumOverlay.ts');
  assert(overlay !== undefined, 'src/gen3/axe-fx-iii/enumOverlay.ts is missing');
  assert(!/cacheEnums/.test(overlay!.text), 'enumOverlay.ts still names src/am4/cacheEnums');
  const vocabulary = GEN3.find((s) => s.rel === 'gen3/axe-fx-iii/effectTypeVocabulary.ts');
  assert(vocabulary !== undefined, 'the gen-3 effect-type vocabulary module is missing');
  assert(
    /PHASER_TYPE_VOCABULARY[\s\S]*GATE_TYPE_VOCABULARY/.test(vocabulary!.text),
    'the gen-3 effect-type vocabulary module is incomplete',
  );
});

export const IMPORT_GRAPH_CASE_COUNT = cases.length;

export function runImportGraphTests(): void {
  for (const run of cases) run();
  console.log(`  core/registry/import-graph: ${cases.length} cases PASS (no gen3<->am4 imports, registry references only)`);
}
