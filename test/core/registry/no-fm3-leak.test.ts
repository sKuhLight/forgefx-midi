/**
 * C15 — the "no FM3 literal leaks into another profile" governance gate.
 *
 * The de-hardcode campaign's load-bearing rule (charter ground rule 5,
 * DEHARDCODE §0.8) is: **nothing defaults to the FM3**. FM3 values may exist in
 * the FM3's own modules and in the capability registry's profile data — that is
 * where device facts live (C1) — but a shared or foreign-device code path must
 * never inherit one silently:
 *
 *   (a) it must be a DEFAULT/FALLBACK (`= 0x11`, `?? MODEL_FM3`) — a missing
 *       model byte silently meaning FM3 (C2/R11);
 *   (b) the FM3 4-row grid must not be a shared default (C6: "every unknown model
 *       gets a 6-row grid" was the mirror defect; the 4-row format is FM3's);
 *   (c) another device must not import the FM3 EFFECT-ID/roster catalogues
 *       (C9) unless the module is an explicit, evidence-scoped placeholder;
 *   (d) the FM3 wire fits (496-byte grid payload, 590-byte frame, 24,680-byte
 *       dump, 0x220 cab record, 1,256/1,353-word bodies) must not appear as a
 *       value outside an FM3-keyed context;
 *   (e) a model byte comparison must use the named constant or the registry,
 *       never a bare `0x11` (a literal is how the FM3 default crept in).
 *
 * The scan is STATIC and honest: it reports `file:line` for every hit. An
 * allow-window is used for (b)/(d) where a *per-device table* legitimately keys
 * a value by the FM3 model byte (`0x11: { rows: 4, cols: 12 }`, `fm3: 496`);
 * the window must name FM3/0x11 within a few lines, so moving the value into a
 * different device's row is still caught.
 *
 * Rule (c) has exactly ONE exception, and it is verified rather than waived:
 * `src/gen3/fm9/effectIds.ts` imports the FM3 roster as a documented
 * `'fm3-derived-placeholder'` (no FM9 instance evidence exists — C9 remains
 * open). The test imports `FM9_EFFECT_ID_TABLE_EVIDENCE` and fails if the
 * placeholder labelling disappears.
 *
 * Negative controls at the bottom prove each scanner catches the pattern it is
 * supposed to catch — a gate that cannot fail is not a gate.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FM9_EFFECT_ID_TABLE_EVIDENCE } from '../../../src/gen3/fm9/effectIds.js';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, '..', '..', '..', 'src');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[no-fm3-leak] ${msg}`);
}

interface Source {
  readonly rel: string;
  readonly text: string;
}

function readTree(): Source[] {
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
  walk(SRC);
  return out;
}

const SOURCES = readTree();

/** FM3's own modules: the model byte and every FM3 fact legitimately live here. */
const FM3_OWNED = [
  'gen3/fm3/',
  'devices/gen3/fm3/',
  'devices/gen3/configs/fm3.ts',
  'cache/', // the FM3 fw 12/13 cache tooling is FM3-specific by definition
  'version.ts', // generated
];

/** The capability registry's profile data is the ONE source of device facts (C1). */
const REGISTRY_FACT_FILES = ['core/protocol/registry/profiles.ts'];

/** Shared / foreign-device code: no FM3 fact may appear here as a default. */
const isSharedOrForeign = (rel: string): boolean =>
  (rel.startsWith('gen3/common/') ||
    rel.startsWith('gen3/fm9/') ||
    rel.startsWith('gen3/vp4/') ||
    rel.startsWith('core/') ||
    rel.startsWith('shared/') ||
    rel.startsWith('devices/gen3/')) &&
  !FM3_OWNED.some((p) => rel.startsWith(p)) &&
  !REGISTRY_FACT_FILES.includes(rel);

/**
 * Rule (c) scope: the codec/registry layers. `src/devices/gen3/**` is the
 * device-WIRING layer, whose per-model tables legitimately name
 * `[MODEL_FM3]: FM3_PARAMS_BY_FAMILY` — a keyed table, not an inherited default.
 */
const isCodecLayer = (rel: string): boolean =>
  (rel.startsWith('gen3/common/') ||
    rel.startsWith('gen3/fm9/') ||
    rel.startsWith('gen3/vp4/') ||
    rel.startsWith('core/') ||
    rel.startsWith('shared/')) &&
  !FM3_OWNED.some((p) => rel.startsWith(p)) &&
  !REGISTRY_FACT_FILES.includes(rel);

const isComment = (line: string): boolean => {
  const t = line.trim();
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*');
};

interface Hit {
  readonly rel: string;
  readonly line: number;
  readonly text: string;
}

/** Apply a rule to one file's text; comments never count as code. */
function scanText(rel: string, text: string, pattern: RegExp): Hit[] {
  const hits: Hit[] = [];
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    if (isComment(line)) return;
    const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
    for (const match of line.matchAll(re)) {
      if (match[0].length === 0) continue;
      hits.push({ rel, line: index + 1, text: line.trim() });
    }
  });
  return hits;
}

// ── rule (a): a defaulted / fallback FM3 model byte ─────────────────────────
const FM3_MODEL_TOKEN = '(?:MODEL_FM3|GEN3_MODEL_FM3|USER_CAB_READ_MODEL_FM3|MODEL_BYTE_FM3|0x11)';
const DEFAULT_MODEL = new RegExp(
  String.raw`\b(?:model|modelId|modelByte|model_byte)\s*(?::\s*(?:number|string)\s*)?(?:=|\?\?|\|\|)\s*${FM3_MODEL_TOKEN}\b`,
);

/** Rule (a) over any text, used for production and for the negative controls. */
function defaultModelHits(rel: string, text: string): Hit[] {
  return scanText(rel, text, DEFAULT_MODEL);
}

// ── rule (b): the FM3 4-row grid as a default outside an FM3-keyed table ─────
//
// `rows: 4` alone is not a device fact: block templates and UI geometry carry
// 4-row control grids legitimately. The rule fires only when the value is
// introduced as a GRID/TOPOLOGY fact, or as the FM3 arm of a model ternary
// (`gridRowsFor = model === 0x11 ? 4 : 6` — the original C6 defect).
const FOUR_ROW_GRID = /\brows\s*(?::|=|\?\?)\s*4\b|\b0x11\s*\?\s*4\s*:\s*6\b|\bgrid\w*\s*=\s*[^;\n]*0x11[^;\n]*\?\s*4\b/i;

function fourRowGridHits(rel: string, text: string): Hit[] {
  const hits = scanText(rel, text, FOUR_ROW_GRID);
  const lines = text.split('\n');
  return hits.filter((hit) => {
    // The original C6 defect is a violation even though it names 0x11: the FM3
    // arm must never provide the default for another device.
    if (/0x11\s*\?\s*4/.test(hit.text) || /\bgrid\w*\s*=\s*[^;\n]*0x11/.test(hit.text)) return true;
    // A per-device table keyed by the FM3 model byte is legitimate.
    const window = lines.slice(Math.max(0, hit.line - 9), hit.line).join('\n');
    if (/\bfm3\b|MODEL_FM3|0x11/i.test(window)) return false;
    // A 4-row block/UI control grid is not the device topology: require the
    // GRID word on the same line.
    return /\bgrid|topology/i.test(hit.text);
  });
}

// ── rule (c): an FM3 effect-ID/roster import in shared/foreign code ─────────
const FM3_CATALOGUE_IMPORT =
  /from\s+['"][^'"]*(?:\/|\.\.\/)fm3\/(?:effectIds|rosters|params|enumOverrides)\.(?:js|ts)['"]/;

// ── rule (d): an FM3 wire fit outside an FM3-keyed context ───────────────────
const FM3_WIRE_FIT = /\b(?:496|590|24680|1256|1353)\b|\b0x220n?\b/i;

function isWireFitScope(rel: string): boolean {
  // Generated per-device catalogues (layout pixel positions, raw defaults) and
  // the registry's descriptive fixtures are data, not code paths.
  if (rel.endsWith('.generated.ts')) return false;
  if (rel.startsWith('core/protocol/registry/')) return false;
  return isSharedOrForeign(rel);
}

function wireFitHits(rel: string, text: string): Hit[] {
  const hits = scanText(rel, text, FM3_WIRE_FIT);
  const lines = text.split('\n');
  return hits.filter((hit) => {
    const window = lines.slice(Math.max(0, hit.line - 7), hit.line).join('\n');
    return !/\bfm3\b|MODEL_FM3|0x11/i.test(window);
  });
}

// ── rule (e): a bare 0x11 model comparison in shared/foreign code ────────────
const BARE_MODEL_COMPARE =
  /\b(?:model|modelId|modelByte|model_byte)\s*(?:===|==|!==|!=)\s*0x11\b|\b0x11\s*(?:===|==|!==|!=)\s*(?:model|modelId|modelByte|model_byte)\b/;

// ── the documented rule-(c) exception ───────────────────────────────────────
const FM3_CATALOGUE_EXCEPTIONS = new Set(['gen3/fm9/effectIds.ts']);

const cases: Array<() => void> = [];

// 1 ── rule (a): no defaulted FM3 model byte anywhere outside FM3's own modules
cases.push(() => {
  const hits: Hit[] = [];
  for (const { rel, text } of SOURCES) {
    if (FM3_OWNED.some((p) => rel.startsWith(p))) continue;
    if (REGISTRY_FACT_FILES.includes(rel)) continue;
    hits.push(...defaultModelHits(rel, text));
  }
  assert(
    hits.length === 0,
    'an FM3 model byte is used as a default/fallback (C2/R11: a missing model must be an error, not FM3):\n' +
      hits.map((h) => `  src/${h.rel}:${h.line}: ${h.text}`).join('\n'),
  );
});

// 2 ── rule (b): FM3's 4-row grid is never a shared default
cases.push(() => {
  const hits: Hit[] = [];
  for (const { rel, text } of SOURCES) {
    if (!isSharedOrForeign(rel)) continue;
    hits.push(...fourRowGridHits(rel, text));
  }
  assert(
    hits.length === 0,
    'an FM3 4-row grid appears in shared/foreign code without an FM3 key (C6):\n' +
      hits.map((h) => `  src/${h.rel}:${h.line}: ${h.text}`).join('\n'),
  );
});

// 3 ── rule (c): another device does not import the FM3 catalogues silently
cases.push(() => {
  const hits: Hit[] = [];
  for (const { rel, text } of SOURCES) {
    if (!isCodecLayer(rel)) continue;
    const fileHits = scanText(rel, text, FM3_CATALOGUE_IMPORT);
    if (fileHits.length > 0 && !FM3_CATALOGUE_EXCEPTIONS.has(rel)) hits.push(...fileHits);
  }
  assert(
    hits.length === 0,
    'shared/foreign code imports an FM3 catalogue (C9):\n' +
      hits.map((h) => `  src/${h.rel}:${h.line}: ${h.text}`).join('\n'),
  );

  // The exception is real, not a waiver: the FM9 table must still declare that it
  // is an FM3-derived placeholder with no instance evidence and a closing artifact.
  assert(FM9_EFFECT_ID_TABLE_EVIDENCE.source === 'fm3-derived-placeholder', 'FM9 effect table lost its fm3-derived-placeholder label');
  assert(FM9_EFFECT_ID_TABLE_EVIDENCE.instancesVerified === false, 'FM9 effect table claims verified instance counts without evidence');
  assert(FM9_EFFECT_ID_TABLE_EVIDENCE.literalAlias === false, 'FM9 effect table became a literal alias instead of a copy');
  assert(
    FM9_EFFECT_ID_TABLE_EVIDENCE.closingArtifact.length > 20,
    'FM9 effect table must name the capture that would close the placeholder',
  );
  const fm9Text = SOURCES.find((s) => s.rel === 'gen3/fm9/effectIds.ts')?.text ?? '';
  assert(fm9Text.length > 0, 'src/gen3/fm9/effectIds.ts is missing');
  assert(fm9Text.includes('fm3-derived-placeholder'), 'the FM9 effect-table module no longer documents the placeholder');
});

// 4 ── rule (d): no FM3 wire fit as a value outside an FM3-keyed context
cases.push(() => {
  const hits: Hit[] = [];
  for (const { rel, text } of SOURCES) {
    if (!isWireFitScope(rel)) continue;
    hits.push(...wireFitHits(rel, text));
  }
  assert(
    hits.length === 0,
    'an FM3 wire fit (496/590/24680/1256/1353/0x220) appears outside an FM3-keyed context:\n' +
      hits.map((h) => `  src/${h.rel}:${h.line}: ${h.text}`).join('\n'),
  );
});

// 5 ── rule (e): model bytes are compared through the constant/registry
cases.push(() => {
  const hits: Hit[] = [];
  for (const { rel, text } of SOURCES) {
    if (!isSharedOrForeign(rel)) continue;
    hits.push(...scanText(rel, text, BARE_MODEL_COMPARE));
  }
  assert(
    hits.length === 0,
    'a shared/foreign path compares a model byte to bare 0x11 (use MODEL_FM3 or the registry):\n' +
      hits.map((h) => `  src/${h.rel}:${h.line}: ${h.text}`).join('\n'),
  );
});

// 6 ── negative controls: every scanner fails on the pattern it must catch
cases.push(() => {
  assert(
    defaultModelHits('synthetic.ts', 'export function f(modelId: number = 0x11): void {}').length === 1,
    'rule (a) misses a parameter default',
  );
  // The exact shape package 19 found and fixed in src/devices/gen3/userCabDump.ts.
  assert(
    defaultModelHits('synthetic.ts', 'export function buildUserCabDumpRequest(slot: number, modelId: number = USER_CAB_READ_MODEL_FM3): Uint8Array {').length === 1,
    'rule (a) misses a named-constant parameter default (the pre-fix userCabDump shape)',
  );
  assert(
    defaultModelHits('synthetic.ts', 'const modelByte = opts.modelByte ?? MODEL_FM3;').length === 1,
    'rule (a) misses a nullish default',
  );
  assert(
    defaultModelHits('synthetic.ts', 'const modelId = opts.modelId || 0x11;').length === 1,
    'rule (a) misses a logical-or fallback',
  );
  assert(
    defaultModelHits('synthetic.ts', '// old: build(modelId: number = 0x11)').length === 0,
    'rule (a) fires on a comment',
  );
  assert(
    fourRowGridHits('synthetic.ts', 'const grid = { rows: 4, cols: 12 };').length === 1,
    'rule (b) misses a 4-row grid topology',
  );
  assert(
    fourRowGridHits('synthetic.ts', 'const gridRowsFor = model === 0x11 ? 4 : 6;').length === 1,
    'rule (b) misses the original C6 model-ternary',
  );
  assert(
    fourRowGridHits('synthetic.ts', 'const o = { 0x11: { rows: 4, cols: 12 } };').length === 0,
    'rule (b) fires on an FM3-keyed table',
  );
  assert(
    fourRowGridHits('synthetic.ts', 'const panel = { cols: 9, rows: 4 }; // a four-row control page').length === 0,
    'rule (b) fires on a 4-row block/UI control grid (not a device topology)',
  );
  assert(
    scanText('synthetic.ts', "import { X } from '../fm3/effectIds.js';", FM3_CATALOGUE_IMPORT).length === 1,
    'rule (c) misses an FM3 catalogue import',
  );
  assert(
    wireFitHits('synthetic.ts', 'const gridBlobSize = 496;').length === 1,
    'rule (d) misses a bare FM3 wire fit',
  );
  assert(
    wireFitHits('synthetic.ts', 'fm3: { gridBlobSize: 496 },').length === 0,
    'rule (d) fires on an FM3-keyed table',
  );
  assert(
    scanText('synthetic.ts', 'if (model === 0x11) { rows = 4; }', BARE_MODEL_COMPARE).length === 1,
    'rule (e) misses a bare model-byte comparison',
  );
});

export const NO_FM3_LEAK_CASE_COUNT = cases.length;

export function runNoFm3LeakTests(): void {
  const failed: string[] = [];
  for (const run of cases) {
    try {
      run();
    } catch (err) {
      failed.push((err as Error).message);
    }
  }
  if (failed.length > 0) throw new Error(failed.join('\n'));
  console.log(`  core/registry/no-fm3-leak: ${cases.length} cases PASS (5 static rules + negative controls)`);
}
