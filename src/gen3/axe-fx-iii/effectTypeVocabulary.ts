/**
 * Gen-3 effect-type fallback vocabularies (BK-093).
 *
 * **Why this module exists.** `enumOverlay.ts` used to import these seven lists
 * from `src/am4/cacheEnums.ts`. That made the gen-3 catalog depend on the AM4
 * catalogue — a cross-device catalogue import, which the C7 import-graph rule
 * forbids (`src/gen3/**` must not depend on `src/am4/**`). The values were
 * transcribed from the AM4-Edit cache, but they are not AM4-owned facts: the
 * gen-3 audit compared every ordinal, label-for-label, against the complete
 * label lists of the FM3, FM9 and Axe-Fx III before keeping them
 * (`test/gen3/enum-overlay-device-truth.test.ts`). What validates them here is
 * the gen-3 device evidence, so the gen-3 overlay now owns its own copy and the
 * dependency is severed.
 *
 * **These are fallbacks, never authorities.** Each list labels an effect-type
 * selector ONLY for a parameter without a complete device list; a device list
 * replaces the overlay as a whole (see `enumOverlay.ts` and
 * `test/gen3/enum-overlay-device-truth.test.ts`). The ordinal is also the
 * gen-3 discrete-SET value, so a wrong label would set the wrong model.
 *
 * RETIRED lists (they contradicted the gen-3 device lists and are deliberately
 * absent here and in the overlay): reverb / chorus / flanger / compressor /
 * fuzz / delay-model type tables, and the DRIVE table (on gen-3 the DISTORT
 * family is the AMP block). Those names and their retirements are documented at
 * the use site in `enumOverlay.ts`.
 */

const toEnum = (labels: readonly string[]): Readonly<Record<number, string>> =>
  Object.freeze(Object.fromEntries(labels.map((label, index) => [index, label] as const)));

/** Phaser models — audited ordinal-identical on the FM3/FM9/Axe-Fx III lists. */
export const PHASER_TYPE_VOCABULARY: Readonly<Record<number, string>> = toEnum([
  'Digital Mono',
  'Digital Stereo',
  'Script 45',
  'Script 90',
  'Block 90',
  'Classic Vibe',
  'Stereo 8-Stage',
  'Barber Pole',
  'Stripe 90',
  'Naughty Rock',
  'FAS Vibe',
  'Treadle Phaser',
  'Virtuoso Phaser',
  'Borg Phaser',
  'Ultra-Super-Mega Phaser',
  'Mutated Twin-Phaser',
  'Modern Vibe',
]);

/** Wah models — audited ordinal-identical on the FM3/FM9/Axe-Fx III lists. */
export const WAH_TYPE_VOCABULARY: Readonly<Record<number, string>> = toEnum([
  'FAS Wah',
  'Clyde',
  'Cry Babe',
  'VX846',
  'Color-Tone',
  'Funk Wah',
  'Mortal',
  'VX845',
  'Paragon',
]);

/** Graphic-EQ models — audited ordinal-identical on the FM3/FM9/Axe-Fx III lists. */
export const GEQ_TYPE_VOCABULARY: Readonly<Record<number, string>> = toEnum([
  '10 Band Constant Q',
  '8 Band Constant Q',
  '7 Band Constant Q',
  '5 Band Constant Q',
  '10 Band Variable Q',
  '8 Band Variable Q',
  '7 Band Variable Q',
  '5 Band Variable Q',
  '5 Band Passive',
  '4 Band Passive',
  '3 Band Passive',
  '3 Band Console',
  '10 Band 2/3 Oct Const Q',
  '10 Band 2/3 Oct Var Q',
  '5 Band Mark',
  '4 Band JMPRE-1',
  '7 Band Pedal',
  '7 Band Bass Pedal',
]);

/** Filter models — audited ordinal-identical on the FM3/FM9/Axe-Fx III lists. */
export const FILTER_TYPE_VOCABULARY: Readonly<Record<number, string>> = toEnum([
  'Null',
  'Low-Pass',
  'Band-Pass',
  'High-Pass',
  'Low-Shelf',
  'High-Shelf',
  'Peaking',
  'Notch',
  'Tilt EQ',
  'Low-Shelf 2',
  'High-Shelf 2',
  'Peaking 2',
  'Feedforward Comb',
  'Feedback Comb',
  'All-Pass',
  'Envelope Filter',
  'Auto-Wah',
  'Touch-Wah',
]);

/** Tremolo models — audited ordinal-identical on the FM3/FM9/Axe-Fx III lists. */
export const TREMOLO_TYPE_VOCABULARY: Readonly<Record<number, string>> = toEnum([
  'VCA Trem',
  'Panner',
  'Bias Trem',
  'Harmonic Trem',
  'Optical Trem 1',
  'Optical Trem 2',
  'Neon Trem',
]);

/** Enhancer models — audited ordinal-identical on the FM3/FM9/Axe-Fx III lists. */
export const ENHANCER_TYPE_VOCABULARY: Readonly<Record<number, string>> = toEnum([
  'Modern',
  'Classic',
  'Stereoizer',
]);

/** Gate/expander models — audited ordinal-identical on the FM3/FM9/Axe-Fx III lists. */
export const GATE_TYPE_VOCABULARY: Readonly<Record<number, string>> = toEnum([
  'Classic Expander',
  'Classic Gate',
  'Modern Gate',
  'Modern Expander',
]);
