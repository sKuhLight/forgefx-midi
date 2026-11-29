/**
 * Gen-3 capability statements for whole top-level function groups that are
 * ABSENT on the FM3 — the `0x5A/0x5B/0x5C` generic large-record (write) group and
 * the `0x67/0x68/0x69` FullRes cab-IR (read) group.
 *
 * Evidence: Worker U2, round 2 (`firmware-analysis/round2/ROUND2-SUMMARY.md`
 * §2.6-2.7 and `evidence/top-table-5A-5C-67-69.txt`), from the FM3
 * `fw13.complete.bin` ARM image and the preserved 265,422-frame capture:
 *
 *   - 0 hits for the XTEA delta `0x9E3779B9` and for the `XTEA` / `FullRes`
 *     strings in the ARM image;
 *   - 0 captured frames for any of `0x5A`/`0x5B`/`0x5C` and `0x67`/`0x68`/`0x69`;
 *   - none of the six is in the FM3's 127-entry top-level function table;
 *   - 17 reply-length stores exist, none `0x220` or `0x2B0` (the two cab-record
 *     strides).
 *
 * Therefore the FM3 answers **status 5** to every frame in both groups. This
 * module records that fact; it does NOT build FM3 request frames for them.
 *
 * SCOPE DISCIPLINE: "unsupported on FM3" is the ONLY claim. The catalogue lists
 * `axefx3` and `fm9` as the devices that implement these families, but this
 * campaign has no III/FM9 image or capture covering them, so those models are
 * recorded as **`unclaimed`** — explicitly NOT `unsupported`. Do not read
 * `unclaimed` as support, and do not read it as absence.
 *
 * NAMESPACE NOTE: top-level `func 0x68` (FullRes chunk) and func-1
 * `sub 0x68` (III cab/IR bank record read) share a NUMBER but are different
 * namespaces. Only the top-level function byte is covered here.
 *
 * This is the codec-side capability profile; `shared/largeRecord.ts` already
 * refuses FM3 for the `0x5A/0x5B/0x5C` write group, and the FullRes module is
 * parse-only (it exposes no `0x67/0x68/0x69` builder at all).
 *
 * Pure code, browser-safe, transport-independent.
 */
import { MODEL_AXE_FX_III, MODEL_FM3, MODEL_FM9 } from './telemetry.js';

/** The answer the FM3 gives to an absent top-level function. */
export const GEN3_FM3_UNSUPPORTED_STATUS = 5 as const;

/** Top-level func: generic large-record header (`0x5A/0x5B/0x5C` group). */
export const FUNC_LARGE_RECORD_HEADER = 0x5a;
/** Top-level func: generic large-record chunk. */
export const FUNC_LARGE_RECORD_CHUNK = 0x5b;
/** Top-level func: generic large-record footer (the commit frame). */
export const FUNC_LARGE_RECORD_FOOTER = 0x5c;
/** Top-level func: FullRes cab-IR dump header (`0x67/0x68/0x69` group). */
export const FUNC_FULLRES_HEADER = 0x67;
/** Top-level func: FullRes chunk. */
export const FUNC_FULLRES_CHUNK = 0x68;
/** Top-level func: FullRes footer. */
export const FUNC_FULLRES_FOOTER = 0x69;

/** What one model is allowed to claim about an absent-on-FM3 function group. */
export type Gen3ModelFuncSupport = 'unsupported' | 'unclaimed';

/** Which function group a capability statement belongs to. */
export type Gen3AbsentFuncFamily = 'large-record-write' | 'fullres-ir-read';

/** One absent-on-FM3 top-level function, as recovered. */
export interface Gen3FuncAbsence {
  /** Top-level function byte. */
  readonly func: number;
  /** Canonical spec id. */
  readonly id: string;
  readonly family: Gen3AbsentFuncFamily;
  readonly title: string;
  /** The validity/error code the FM3 answers (always 5). */
  readonly fm3Status: typeof GEN3_FM3_UNSUPPORTED_STATUS;
  readonly evidence: 'fm3-static-firmware';
  /** What was checked, stated so the negative result is auditable. */
  readonly note: string;
}

const LARGE_RECORD_NOTE =
  'absent from the FM3 127-entry top-level function table; 0 frames in the 265,422-frame capture; ' +
  'U2 round 2 proves no FM3 handler (the FM3 answers status 5)';

const FULLRES_NOTE =
  'no FullRes and no XTEA in the FM3 ARM image (0 hits for 0x9E3779B9 / XTEA / FullRes); ' +
  '0 frames for 0x67/0x68/0x69; 17 reply-length stores, none 0x220/0x2B0';

/** The six top-level funcs proved absent on the FM3, with their evidence. */
export const GEN3_FM3_ABSENT_FUNCS: readonly Gen3FuncAbsence[] = Object.freeze([
  Object.freeze({
    func: FUNC_LARGE_RECORD_HEADER,
    id: 'func:0x5A',
    family: 'large-record-write',
    title: 'Generic large-record group - header (destination + index + word count)',
    fm3Status: GEN3_FM3_UNSUPPORTED_STATUS,
    evidence: 'fm3-static-firmware',
    note: LARGE_RECORD_NOTE,
  }),
  Object.freeze({
    func: FUNC_LARGE_RECORD_CHUNK,
    id: 'func:0x5B',
    family: 'large-record-write',
    title: 'Generic large-record group - chunk (256 u32 words)',
    fm3Status: GEN3_FM3_UNSUPPORTED_STATUS,
    evidence: 'fm3-static-firmware',
    note: LARGE_RECORD_NOTE,
  }),
  Object.freeze({
    func: FUNC_LARGE_RECORD_FOOTER,
    id: 'func:0x5C',
    family: 'large-record-write',
    title: 'Generic large-record group - footer (XOR32 + commit)',
    fm3Status: GEN3_FM3_UNSUPPORTED_STATUS,
    evidence: 'fm3-static-firmware',
    note: LARGE_RECORD_NOTE,
  }),
  Object.freeze({
    func: FUNC_FULLRES_HEADER,
    id: 'func:0x67',
    family: 'fullres-ir-read',
    title: 'FullRes cab/IR dump - header (32 KiB record: 8,192 words)',
    fm3Status: GEN3_FM3_UNSUPPORTED_STATUS,
    evidence: 'fm3-static-firmware',
    note: FULLRES_NOTE,
  }),
  Object.freeze({
    func: FUNC_FULLRES_CHUNK,
    id: 'func:0x68',
    family: 'fullres-ir-read',
    title: 'FullRes cab/IR dump - chunk (256 u32 words, 1,290-byte frame)',
    fm3Status: GEN3_FM3_UNSUPPORTED_STATUS,
    evidence: 'fm3-static-firmware',
    note: FULLRES_NOTE,
  }),
  Object.freeze({
    func: FUNC_FULLRES_FOOTER,
    id: 'func:0x69',
    family: 'fullres-ir-read',
    title: 'FullRes cab/IR dump - footer (XOR32 of every record word)',
    fm3Status: GEN3_FM3_UNSUPPORTED_STATUS,
    evidence: 'fm3-static-firmware',
    note: FULLRES_NOTE,
  }),
]);

/** The six top-level function bytes, as a plain list. */
export const GEN3_FM3_ABSENT_FUNC_BYTES: readonly number[] = Object.freeze(
  GEN3_FM3_ABSENT_FUNCS.map((entry) => entry.func),
);

/** The capability statement for a top-level function, or `undefined`. */
export function gen3FuncAbsence(func: number): Gen3FuncAbsence | undefined {
  return GEN3_FM3_ABSENT_FUNCS.find((entry) => entry.func === func);
}

/**
 * What `model` may claim about `func`:
 *
 *   - FM3 (`0x11`)          -> `'unsupported'` (status 5, proven absent)
 *   - Axe-Fx III / FM9       -> `'unclaimed'` (no image or capture here; NOT unsupported)
 *   - any other / unknown    -> `undefined`
 *   - a func not in the table -> `undefined`
 */
export function gen3ModelFuncSupport(func: number, model: number): Gen3ModelFuncSupport | undefined {
  if (gen3FuncAbsence(func) === undefined) return undefined;
  if (model === MODEL_FM3) return 'unsupported';
  if (model === MODEL_AXE_FX_III || model === MODEL_FM9) return 'unclaimed';
  return undefined;
}

/** True only for the FM3 on one of the six proved-absent top-level funcs. */
export function isGen3FuncUnsupportedOnFm3(func: number): boolean {
  return gen3FuncAbsence(func) !== undefined;
}

/**
 * Refuse FM3 for a proved-absent top-level function. III/FM9 pass: they are
 * `unclaimed`, not unsupported, and the caller keeps responsibility for its own
 * evidence. A function outside the table is not this assertion's business.
 */
export function assertGen3FuncNotUnsupportedOnModel(func: number, model: number, what: string): void {
  if (gen3ModelFuncSupport(func, model) === 'unsupported') {
    const entry = gen3FuncAbsence(func)!;
    throw new Error(
      `${what}: ${entry.id} is unsupported on the FM3 (status ${entry.fm3Status}) — ` +
        `${entry.note}`,
    );
  }
}
