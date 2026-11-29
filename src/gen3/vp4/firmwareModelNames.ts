/**
 * VP4 device-true model-name vocabulary, recovered from the VP4 firmware image.
 *
 * WHY THIS FILE EXISTS. `configs/vp4.ts` used to label the VP4's discrete type
 * parameters with the AM4's editor type tables (`src/am4/cacheEnums.ts`). Those
 * lists are device-specific to the AM4 and disagree with every gen-3 device's
 * list, so they were the least-supported possible labels on a gen-3-codec
 * device (W-CORE C13 #4; `multidevice/vp4/GENERATION.md` catalogue finding #7).
 * The VP4 image carries its OWN model-name records; the lists below are that
 * vocabulary, in firmware table order.
 *
 * EVIDENCE (STATIC, LEAD — not a qualified ordinal table).
 *   artifact : VP4_firmware_v4p04.syx -> extracted ARM image
 *   sha256   : 7740d2d292995bc75d93d3cd1742401cdc37d6130728dc008d7f5510348de272
 *   regions  : drive   0x216000-0x21c500   (PI Fuzz ... Swedish Metal)
 *              delay   0x2282c0-0x229e00   (Digital Mono ... Surround Delay)
 *              flanger 0x2300c0-0x230e00   (Digital Mono ... Manual Cancel Flanger)
 *              chorus  0x231050-0x231a00   (Digital Mono ... MX134 Stereo)
 *              comp    0x232830-0x232d30   (VCA Modern Compressor ... Citrus Juicer)
 *              reverb  0x2331c0-0x233900   (Reverb Pre-Swell ... Echo Room)
 *   rule     : a model name is an ASCII run adjacent to the firmware's model
 *              descriptor headers (`5D <2 bytes> <name>` / `3F <name>`), in the
 *              order the records appear. Names were extracted verbatim and only
 *              obvious binary artefacts ("$9l4", "PCG", "ffvA", …) were dropped.
 *              Duplicate records (the same name appearing twice, e.g. the two
 *              PIP Fuzz variants and "Compulsion Distortion") are de-duplicated
 *              preserving first position.
 *
 * CORRECTION TO THE RESEARCH NOTE. The handoff described the record as
 * `0x5D tag + 14-bit LE length + ASCII`, but the bytes do not agree: at
 * 0x217915 the header is `5D 0C 00` and the name is 11 chars ("Bender Fuzz"),
 * while at 0x216f6a the header is `5D 08 00` and the name is 17 chars
 * ("Octave Distortion"). Names are therefore tag-delimited, and the two bytes
 * after 0x5D are NOT the string length. Record layout beyond the name remains
 * undecoded — hence the LEAD marker, not a wire fact.
 *
 * WHAT IS NOT CLAIMED. The ordinal binding (list index == the param's enum
 * value) is the firmware record order and is NOT hardware-confirmed. These
 * tables are used only as *fallback labels* for a value the reader could not
 * otherwise name; they stay reported 'partial', ordinals past the last label
 * pass through numeric, and nothing here is presented as validated. No cab/IR
 * vocabulary is asserted: the VP4's cab/IR surface is an OPEN question
 * (`multidevice/core/device-profiles.json` → vp4.blocks.cab_ir).
 */

/** Families for which the VP4 image carries a contiguous model-name table. */
export type Vp4ModelNameFamily = 'drive' | 'delay' | 'chorus' | 'flanger' | 'reverb' | 'comp';

export interface Vp4ModelNameEvidence {
  readonly artifact: string;
  readonly imageSha256: string;
  readonly confidence: 'lead';
  readonly note: string;
  /** file offsets of the name table per family (firmware image, not VA). */
  readonly regions: Readonly<Record<Vp4ModelNameFamily, string>>;
}

export const VP4_MODEL_NAME_EVIDENCE: Vp4ModelNameEvidence = Object.freeze({
  artifact: 'VP4_firmware_v4p04.syx (extracted ARM image)',
  imageSha256: '7740d2d292995bc75d93d3cd1742401cdc37d6130728dc008d7f5510348de272',
  confidence: 'lead',
  note:
    'Names are the VP4 image’s own model-name records, extracted in firmware table order. ' +
    'The ordinal binding and the record layout beyond the name are NOT decoded, so these ' +
    'lists are fallback labels only — never present them as validated enum values.',
  regions: Object.freeze({
    drive: '0x216000-0x21c500',
    delay: '0x2282c0-0x229e00',
    flanger: '0x2300c0-0x230e00',
    chorus: '0x231050-0x231a00',
    comp: '0x232830-0x232d30',
    reverb: '0x2331c0-0x233900',
  }),
});

/**
 * Device-true model names, in firmware table order. LEAD (see the file header).
 * `drive` covers the pedal/DISTORT family; `delay`/`chorus`/`flanger`/`comp`/
 * `reverb` are the respective type vocabularies.
 */
export const VP4_FIRMWARE_MODEL_NAMES: Readonly<Record<Vp4ModelNameFamily, readonly string[]>> =
  Object.freeze({
    drive: Object.freeze([
      'Rat Distortion',
      'PI Fuzz',
      'PI Fuzz - Triangle',
      "PI Fuzz - Ram's Head",
      'PI Fuzz - Russian',
      'Tube Drive 3-Knob',
      'Super OD',
      'Treble Boost',
      'Mid Boost',
      'T808 OD',
      'Fat Rat',
      'T808 Mod',
      'Octave Distortion',
      'Plus Distortion',
      'Hard Fuzz',
      'FET Boost',
      'Tape Distortion',
      'Full OD',
      'Blues OD',
      'Shred Distortion',
      'M-Zone Distortion',
      'Bender Fuzz',
      'BB Pre',
      'Master Fuzz',
      'Face Fuzz',
      'Bit Crusher',
      'Eternal Love',
      'Esoteric ACB',
      'Esoteric RCB',
      'Zen Master',
      'Tube Drive 4-Knob',
      'FAS LED-Drive',
      'SDD Preamp',
      'FET Preamp',
      'Suhr Riot',
      'Suhr Riot LED/Si (M)',
      'Suhr Riot Ge (R)',
      'Micro Boost',
      'FAS Boost',
      'Timothy',
      'Timothy Mid',
      'Timothy Down',
      'Shimmer Drive',
      'Blackglass 7K',
      'Tone of Kings',
      'Heartpedal 11',
      'Jam Ray',
      'TS9DX +',
      "Box o' Crunch",
      'OD 250',
      'OD 250 Gray',
      'Horizon Precision Drive',
      'Compulsion Distortion',
      'Hoodoo Drive',
      'TS9DX Hot',
      'DS1 Distortion',
      'DS1 Distortion Mod',
      'MCMLXXXI Drive',
      'Sonic Drive',
      'Valve Screamer VS9',
      'Maxoff 808',
      'Klone Chiron',
      'Esoteric Bass RCB',
      'BB Pre AT',
      'Griddle Cake',
      'Bosom Boost',
      'OD-One Overdrive',
      'Nobelium OVD-1',
      'Sunrise Splendor',
      'Gauss Drive',
      'Integral Pre',
      'Colortone Booster',
      'Colortone OD',
      'MOSFET Distortion',
      'Super Fuzz',
      'Tube Drive 5-Knob',
      '77 Custom OD',
      'Angry Chuck',
      'Guardian Photon Speed',
      'Paradigm Shifter',
      'PI Fuzz - Bass',
      'NoAmp Bass DI',
      'NoAmp Bass Pre',
      'Royal Bass DI',
      'Swedish Metal',
    ]),
    delay: Object.freeze([
      'Digital Mono',
      'Digital Stereo',
      'Analog Mono',
      'Analog Stereo',
      'Mono Tape',
      'Stereo Tape',
      'Ping-Pong',
      'Dual Delay',
      'Reverse Delay',
      'Sweep Delay',
      'Ducking Delay',
      'Vintage Digital',
      '2290 w/ Modulation',
      'Ambient Stereo',
      'Deluxe Mind Guy',
      'Mono BBD',
      'Stereo BBD',
      'Lo-Fi Tape',
      'Stereo Mind Guy',
      'Graphite Copy Delay',
      'DM-Two Delay',
      'Diffused Delay',
      'Zephyr',
      'Worn Tape',
      'Pan Delay',
      'Stereo Trem Delay',
      'Wandering Delays',
      'Dual Head Tape',
      'Surround Delay',
    ]),
    chorus: Object.freeze([
      'Digital Mono',
      'Digital Stereo',
      'Analog Mono',
      'Analog Stereo',
      'Japan CE-2',
      'Warm Stereo',
      "80'S Style",
      'Triangle Chorus',
      '8-Voice Stereo',
      'Tape Chorus',
      'Dimension 1',
      'Dimension 2',
      'Dimension 3',
      '4-Voice Analog',
      '8-Voice Analog',
      'Stereo Tri-Chorus',
      'Dual Chorus',
      'Tape Flanger',
      'Vibrato',
      'Japan CE-1 Vibrato',
      'Japan CE-1 Chorus',
      'Japan CH-1',
      'MX234',
      'Small Copy',
      'Japan CE-2 Bass',
      'Rockguy',
      'MX134 Stereo',
    ]),
    flanger: Object.freeze([
      'Digital Mono',
      'Digital Stereo',
      'Analog Mono',
      'Analog Stereo',
      'Thru-Zero',
      'Stereo Jet',
      'Zero Flanger',
      'Pop Flanger',
      'MXF-117',
      'PCF',
      'BBF-2',
      'Electric Mystery',
      'Deluxe Mystery',
      'D/AD 185',
      'Manual Thru-Zero Flanger',
      'Step Flanger',
      'FAS Flanger',
      'Binary Flange',
      'Cancel Flange',
      'Count of Flanging',
      'Cuda Flange',
      'Harmonoflange',
      'Hemisflange',
      'Lofty Flange',
      'Melodic Flange',
      "80's Rack Flanger",
      'Scion Stereo Flange',
      'Spirit Flange',
      'Starship Flanger',
      'Trippy Flanger',
      'Tubular',
      'Vowel Flanger',
      'Manual Cancel Flanger',
    ]),
    comp: Object.freeze([
      'VCA Modern Compressor',
      'Econo-Dyno-Comp',
      'Dynami-Comp Modern',
      'Dynamics Processor',
      'Optical Compressor',
      'Vari-Mu Tube Compressor',
      'Analog Compressor',
      'Dynami-Comp Classic',
      'JFET Studio Compressor',
      'VCA FF Sustainer',
      'VCA Bus Compressor',
      'VCA FB Sustainer',
      'Compander',
      'VCA Classic Compressor',
      'Analog Sustainer',
      'JFET Pedal Compressor',
      'Rockguy Compressor',
      'Dynami-Comp Soft',
      'Citrus Juicer',
    ]),
    reverb: Object.freeze([
      'Reverb Pre-Swell',
      'Ping-Pong Echo Verb',
      'Diffusion Swirl',
      'Decepticons',
      'Reverse Reverb Echo',
      'Lazer Zaps',
      'Creaky',
      'Tap Verb Plush',
      'Tap Verb Grit',
      'Bounce',
      'Bounce Reverse',
      'Motion Echoes',
      'Staccato Spread',
      'Tank Taps',
      'Serpentine Swells',
      'Late Bloomer',
      'Brute Force Reverb',
      'Megaverb',
      'Take Five',
      'Diffused Ping-Pong Echo',
      'Echo Room',
    ]),
  });

/** Turn an ordered name list into the ordinal→name shape `enum_fallbacks` uses. */
function ordinalTable(names: readonly string[]): Readonly<Record<number, string>> {
  return Object.freeze(Object.fromEntries(names.map((name, i) => [i, name])));
}

/**
 * VP4 fallback label tables for `FractalModernConfig.enum_fallbacks`.
 *
 * These replace the AM4 editor tables that used to sit here. They carry the
 * VP4's own vocabulary but stay LEAD: ordinal binding is firmware record order,
 * not a captured enum value. `DELAY_TYPE` deliberately keeps the 8-entry
 * routing list: on the gen-3 family that symbol is the routing selector, not
 * the delay-model selector (see `test/gen3/modern-family/catalog.test.ts`), so
 * the recovered delay-model names are exposed through
 * `VP4_FIRMWARE_MODEL_NAMES.delay` for the model parameter instead.
 */
export const VP4_DEVICE_TRUE_ENUM_FALLBACKS: Readonly<
  Record<string, Readonly<Record<number, string>>>
> = Object.freeze({
  REVERB_TYPE: ordinalTable(VP4_FIRMWARE_MODEL_NAMES.reverb),
  CHORUS_TYPE: ordinalTable(VP4_FIRMWARE_MODEL_NAMES.chorus),
  FLANGER_TYPE: ordinalTable(VP4_FIRMWARE_MODEL_NAMES.flanger),
  COMP_TYPE: ordinalTable(VP4_FIRMWARE_MODEL_NAMES.comp),
  FUZZ_TYPE: ordinalTable(VP4_FIRMWARE_MODEL_NAMES.drive),
  DELAY_TYPE: Object.freeze({
    0: 'MONO',
    1: 'STEREO',
    2: 'PING-PONG',
    3: 'DUAL',
    4: 'REVERSE',
    5: 'SWEEP',
    6: 'TAPE',
    7: 'SURROUND',
  }),
});

/** Names in firmware order for one family (copy-safe read-only view). */
export function vp4ModelNames(family: Vp4ModelNameFamily): readonly string[] {
  return VP4_FIRMWARE_MODEL_NAMES[family];
}
