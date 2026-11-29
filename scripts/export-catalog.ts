/**
 * export-catalog.ts — generate the language-agnostic JSON catalog.
 *
 * Emits one JSON file per device under `catalog/`, mirroring the package's
 * own TypeScript data exports verbatim (same key names as the TS symbols).
 * The catalog is the consumption path for non-TypeScript users (Python
 * tooling, librarians, other codecs): pin the npm package or a git tag and
 * read the JSON instead of vendoring source files.
 *
 * The committed files are GENERATED — never hand-edit them. Preflight runs
 * `--check` (regenerate in memory, diff against disk) so the catalog can
 * never drift from the TypeScript source of truth.
 *
 * Shape contract: docs/CATALOG-SCHEMA.md. Bump `schema_version` there and
 * here together on any breaking shape change.
 *
 * Usage:
 *   npm run catalog:export        # write catalog/*.json
 *   npm run catalog:check         # verify committed files match
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  KNOWN_PARAMS as AM4_KNOWN_PARAMS,
  PARAM_ALIASES as AM4_PARAM_ALIASES,
  BLOCK_TYPE_VALUES,
  BLOCK_NAMES_BY_VALUE,
  AMP_TYPES_VALUES,
  DRIVE_TYPES_VALUES,
  REVERB_TYPES_VALUES,
  DELAY_TYPES_VALUES,
  CHORUS_TYPES_VALUES,
  FLANGER_TYPES_VALUES,
  PHASER_TYPES_VALUES,
  WAH_TYPES_VALUES,
  COMPRESSOR_TYPES_VALUES,
  GEQ_TYPES_VALUES,
  FILTER_TYPES_VALUES,
  TREMOLO_TYPES_VALUES,
  ENHANCER_TYPES_VALUES,
  GATE_TYPES_VALUES,
  VOLPAN_MODES_VALUES,
  TEMPO_DIVISIONS_VALUES,
  LFO_WAVEFORMS_VALUES,
} from '../src/am4/index.js';
import {
  KNOWN_PARAMS as AXEFX2_KNOWN_PARAMS,
  AXE_FX_II_BLOCKS,
  PARAM_ALIASES_AXEFX2,
} from '../src/gen2/axe-fx-ii/index.js';
import {
  PARAMS as AXEFX3_PARAMS,
  AXE_FX_III_BLOCKS,
  GEN3_READ_ROSTERS,
  AXE3_ENUM_OVERRIDES,
  AXE3_RANGES,
  AXE3_CAB_IRS,
  AXE3_PARAM_ADDRESS_ALIASES,
} from '../src/gen3/axe-fx-iii/index.js';
import {
  FM3_PARAMS,
  FM3_RANGES,
  FM3_ROSTERS,
  FM3_ENUM_OVERRIDES,
  FM3_CAB_IRS,
  FM3_PARAM_ADDRESS_ALIASES,
} from '../src/gen3/fm3/index.js';
import {
  FM9_PARAMS,
  FM9_ENUM_OVERRIDES,
  FM9_RANGES,
  FM9_CAB_IRS,
} from '../src/gen3/fm9/index.js';
import {
  FM9_AMP_ROSTER,
  FM9_DRIVE_ROSTER,
  FM9_REVERB_TYPE_ROSTER,
} from '../src/gen3/fm9/rosters.generated.js';
import { VP4_PARAMS } from '../src/gen3/vp4/index.js';
import {
  VP4_DISPLAY_CONTRACTS,
  VP4_METER_CONTROLS,
} from '../src/gen3/vp4/displayContracts.js';
import {
  VP4_EDITOR_SUPPLEMENTARY,
  VP4_EDITOR_TYPE_TABLES,
} from '../src/gen3/vp4/editorSupplementary.js';
import { AXE3_EDITOR_SUPPLEMENTARY } from '../src/gen3/axe-fx-iii/editorSupplementary.js';
import { AM4_EDITOR_SUPPLEMENTARY } from '../src/am4/editorSupplementary.js';
import {
  EDITOR_SUPPLEMENTARY_SCHEMA,
  editorSupplementarySection,
  type EditorSupplementarySection,
} from '../src/editorSupplementary.js';
import {
  KNOWN_PARAMS as GEN1_KNOWN_PARAMS,
  AXE_FX_GEN1_BLOCKS,
} from '../src/gen1/index.js';
import {
  AM4_SUPPORT,
  AXEFX2_SUPPORT,
  AXEFX3_SUPPORT,
  FM3_SUPPORT,
  FM9_SUPPORT,
  GEN1_SUPPORT,
  SUPPORT_SCHEMA,
  VP4_SUPPORT,
  renderSupportStatus,
  type SupportStatus,
} from '../src/support/index.js';

const SCHEMA_VERSION = 1;
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG_DIR = path.join(PACKAGE_ROOT, 'catalog');

interface DeviceCatalog {
  schema_version: number;
  device: string;
  model_byte: string;
  /**
   * DERIVED from `support` by `renderSupportStatus()` — never hand-written.
   * Kept as the first-token label documented in docs/CATALOG-SCHEMA.md.
   */
  support_status: string;
  /**
   * Structured evidence (source of truth for `support_status`): one closed
   * capability set per device, each with an explicit state, a scoped
   * statement and its evidence references. Additive key; see
   * docs/CATALOG-SCHEMA.md.
   */
  support: SupportStatus;
  /**
   * Editor-derived supplementary metadata (tier C): editor labels/widgets/
   * firmware gates for controls the wire catalog has no address for. `null` /
   * absent for devices with none. Additive key — no entry here carries a wire
   * paramId and nothing here is in `data.PARAMS`. See docs/CATALOG-SCHEMA.md.
   */
  editor_supplementary?: EditorSupplementarySection;
  source: string;
  notes?: string[];
  data: Record<string, unknown>;
}

const GEN3_BLOCK_NOTE =
  'Gen-3 block effect IDs are family-shared: the block table lives in axe-fx-iii.json ' +
  '(AXE_FX_III_BLOCKS). paramIds are DEVICE-SPECIFIC — never reuse another gen-3 ' +
  "device's paramIds; always use this file's params for this device.";

const CATALOGS: DeviceCatalog[] = [
  {
    schema_version: SCHEMA_VERSION,
    device: 'am4',
    model_byte: '0x15',
    support_status: renderSupportStatus(AM4_SUPPORT),
    support: AM4_SUPPORT,
    editor_supplementary: editorSupplementarySection(AM4_EDITOR_SUPPLEMENTARY),
    source:
      'forgefx-midi/src/am4 — AM4-Edit metadata cache + hardware observation',
    notes: [
      'editor_supplementary carries 18 tier-C editor items (7 controls + 11 label ' +
        'refinements) from AM4-Edit v1.00.09. None has a wire (pidLow, pidHigh): they are ' +
        'deliberately absent from KNOWN_PARAMS / paramNames.',
    ],
    data: {
      KNOWN_PARAMS: AM4_KNOWN_PARAMS,
      PARAM_ALIASES: AM4_PARAM_ALIASES,
      BLOCK_TYPE_VALUES,
      BLOCK_NAMES_BY_VALUE,
      enums: {
        AMP_TYPES_VALUES,
        DRIVE_TYPES_VALUES,
        REVERB_TYPES_VALUES,
        DELAY_TYPES_VALUES,
        CHORUS_TYPES_VALUES,
        FLANGER_TYPES_VALUES,
        PHASER_TYPES_VALUES,
        WAH_TYPES_VALUES,
        COMPRESSOR_TYPES_VALUES,
        GEQ_TYPES_VALUES,
        FILTER_TYPES_VALUES,
        TREMOLO_TYPES_VALUES,
        ENHANCER_TYPES_VALUES,
        GATE_TYPES_VALUES,
        VOLPAN_MODES_VALUES,
        TEMPO_DIVISIONS_VALUES,
        LFO_WAVEFORMS_VALUES,
      },
    },
  },
  {
    schema_version: SCHEMA_VERSION,
    device: 'axe-fx-ii',
    model_byte: '0x07',
    support_status: renderSupportStatus(AXEFX2_SUPPORT),
    support: AXEFX2_SUPPORT,
    source:
      'forgefx-midi/src/gen2/axe-fx-ii — wiki SysEx tables + Axe-Edit __block_layout.xml + ' +
      'editor parameter tables; enum values inline per param (enumValues)',
    data: {
      KNOWN_PARAMS: AXEFX2_KNOWN_PARAMS,
      AXE_FX_II_BLOCKS,
      PARAM_ALIASES_AXEFX2,
    },
  },
  {
    schema_version: SCHEMA_VERSION,
    device: 'axe-fx-iii',
    model_byte: '0x10',
    support_status: renderSupportStatus(AXEFX3_SUPPORT),
    support: AXEFX3_SUPPORT,
    editor_supplementary: editorSupplementarySection(AXE3_EDITOR_SUPPLEMENTARY),
    source:
      'forgefx-midi/src/gen3/axe-fx-iii — Axe-Edit III editor data + published v1.4 ' +
      'third-party MIDI spec + community captures + the III editor effectDefinitions cache',
    notes: [
      'AXE_FX_III_BLOCKS (effect IDs) is shared across the gen-3 family (III/FM3/FM9).',
      'GEN3_READ_ROSTERS maps enum ordinals to display names for set-by-name; the ' +
        'ordinal IS the wire set value (float32(ordinal)).',
      'AXE3_ENUM_OVERRIDES is the DEVICE-TRUE enum vocabulary (family -> paramId -> ' +
        'labels[], uniform with FM3/FM9), derived from the III editor effectDefinitions ' +
        'cache (fw 32.6 era) — it supersedes GEN3_READ_ROSTERS spellings where both exist.',
      'AXE3_RANGES carries device-true display ranges (display = value * scale) from the ' +
        'same cache. Placeholder rows (all-zero float rows mirroring unused wire slots) are ' +
        'kept 1:1 for fn=0x1F stride math; consumers should ignore float rows with ' +
        'displayMin === displayMax.',
      'AXE3_CAB_IRS bundles the FACTORY 1/2 + LEGACY IR bank names; USER banks are ' +
        'per-device content and must be read live from the connected unit.',
      'editor_supplementary carries 36 tier-C editor controls (27 NAM Player + 5 FILTER ' +
        'Moog-ladder + 2 PITCH formant + PHASER lamp drive + GLOBAL digital output). None has ' +
        'a wire paramId: they are post-fw-33 and deliberately absent from PARAMS.',
      'PARAM_ADDRESS_ALIASES declares the 30 duplicate (family, paramId) addresses in PARAMS: ' +
        'every one is a FLANGER firmware-legacy alias (FLANGER_* canonical + FLANGER_OLD_* ' +
        'legacy symbol at the same paramId). Use resolveParamAddress / resolveParamByName ' +
        '(gen3/common) — never a first-match over PARAMS.',
    ],
    data: {
      PARAMS: AXEFX3_PARAMS,
      AXE_FX_III_BLOCKS,
      GEN3_READ_ROSTERS,
      AXE3_ENUM_OVERRIDES,
      AXE3_RANGES,
      AXE3_CAB_IRS,
      PARAM_ADDRESS_ALIASES: AXE3_PARAM_ADDRESS_ALIASES,
    },
  },
  {
    schema_version: SCHEMA_VERSION,
    device: 'fm3',
    model_byte: '0x11',
    support_status: renderSupportStatus(FM3_SUPPORT),
    support: FM3_SUPPORT,
    source:
      "forgefx-midi/src/gen3/fm3 — derived from the device editor's UI configuration " +
      'data; paramIds are FM3-true, NOT reused from the Axe-Fx III',
    notes: [
      GEN3_BLOCK_NOTE,
      'FM3_RANGES carries device-true display ranges (display = value * scale), ' +
        'derived from the FM3 editor UI configuration data (community-beta, ' +
        'hardware-unverified beyond the anchors).',
      'FM3_ROSTERS are the device-true model lists per block slug (amp/cab/drive/...), ' +
        'carrying manufacturer + basedOn lineage; the ordinal IS the discrete-SET value. ' +
        'FM3_ENUM_OVERRIDES are device-true enum labels (family -> paramId -> labels[]) and ' +
        'FM3_CAB_IRS are the cabinet IR names per bank. All three are derived from the ' +
        'FM3 editor UI configuration data.',
      "The delay block's user-facing model selector is DELAY_MODEL (paramId 6, 27 models); " +
        "the table's DELAY_TYPE (paramId 7) is the 8-value MONO/STEREO/PING-PONG routing enum.",
      'PARAM_ADDRESS_ALIASES declares the 22 duplicate (family, paramId) addresses in ' +
        'FM3_PARAMS: every one is a FLANGER firmware-legacy alias (FLANGER_* canonical + ' +
        'OLD_FLANGER_* legacy symbol at the same paramId). Use resolveParamAddress / ' +
        'resolveParamByName (gen3/common) — never a first-match over FM3_PARAMS.',
    ],
    data: {
      FM3_PARAMS,
      FM3_RANGES,
      FM3_ROSTERS,
      FM3_ENUM_OVERRIDES,
      FM3_CAB_IRS,
      PARAM_ADDRESS_ALIASES: FM3_PARAM_ADDRESS_ALIASES,
    },
  },
  {
    schema_version: SCHEMA_VERSION,
    device: 'fm9',
    model_byte: '0x12',
    support_status: renderSupportStatus(FM9_SUPPORT),
    support: FM9_SUPPORT,
    source:
      "forgefx-midi/src/gen3/fm9 — derived from FM9-Edit's own data + effectDefinitions cache; " +
      'paramIds are FM9-true, NOT reused from the Axe-Fx III',
    notes: [
      GEN3_BLOCK_NOTE,
      'FM9_RANGES carries device-true display ranges (display = value * scale).',
      'FM9_ENUM_OVERRIDES is the COMPLETE device-true enum vocabulary ' +
        '(family -> paramId -> labels[], uniform with FM3), derived from the FM9-Edit ' +
        'effectDefinitions cache (76p0) — every enum param, not just the type rosters. ' +
        'The flat rosters (FM9_AMP_ROSTER et al.) are convenience views of the same data.',
    ],
    data: {
      FM9_PARAMS,
      FM9_RANGES,
      FM9_ENUM_OVERRIDES,
      FM9_AMP_ROSTER,
      FM9_DRIVE_ROSTER,
      FM9_REVERB_TYPE_ROSTER,
      FM9_CAB_IRS,
    },
  },
  {
    schema_version: SCHEMA_VERSION,
    device: 'vp4',
    model_byte: '0x14',
    support_status: renderSupportStatus(VP4_SUPPORT),
    support: VP4_SUPPORT,
    editor_supplementary: editorSupplementarySection(
      VP4_EDITOR_SUPPLEMENTARY,
      VP4_EDITOR_TYPE_TABLES,
    ),
    source:
      "forgefx-midi/src/gen3/vp4 — derived from VP4-Edit's own data; paramIds are VP4-true, " +
      'NOT reused from the Axe-Fx III',
    notes: [
      'VP4 is a serial 4-slot chain with no amp/cab blocks.',
      'editor_supplementary carries the one tier-C setup control outside the catalogue ' +
        'surface (GLOBAL_HOMEPAGE_STYLE) plus 9 display-only editor effect-type tables ' +
        '(152 rows, 149 value-tagged). Neither carries a wire id: the type tables are UI ' +
        'grouping, NOT enum overrides / set-by-name vocabularies.',
      'VP4_DISPLAY_CONTRACTS carries one editor-derived display contract per VP4_PARAMS row ' +
        '(1,267): catalogue/editor label, verbatim per-context label alternates, verbatim ' +
        'widget kinds and the six meter-widget flags. EVERY row is calibration ' +
        '"unqualified" + rawPassthrough true — the editor declares no wire→display transform ' +
        '(0 of 1,267) and VP4-F7 stays open. VP4_METER_CONTROLS holds the only numeric editor ' +
        'ranges (6 controls / 9 dB ranges) as meter scales, never as displayMin/displayMax.',
    ],
    data: {
      VP4_PARAMS,
      VP4_DISPLAY_CONTRACTS,
      VP4_METER_CONTROLS,
    },
  },
  {
    schema_version: SCHEMA_VERSION,
    device: 'axe-fx-gen1',
    model_byte: '0x01',
    support_status: renderSupportStatus(GEN1_SUPPORT),
    support: GEN1_SUPPORT,
    source:
      'forgefx-midi/src/gen1 — published "Axe-FX Ultra System Exclusive Messages" ' +
      'doc + its 0..255 conversion table',
    data: {
      KNOWN_PARAMS: GEN1_KNOWN_PARAMS,
      AXE_FX_GEN1_BLOCKS,
    },
  },
];

function renderIndex(): string {
  return serialize({
    schema_version: SCHEMA_VERSION,
    support_schema: SUPPORT_SCHEMA,
    editor_supplementary_schema: EDITOR_SUPPLEMENTARY_SCHEMA,
    description:
      'Generated parameter/block/enum catalog for Fractal Audio devices. ' +
      'One file per device; keys under "data" mirror the same-named TypeScript ' +
      'exports in forgefx-midi. `support_status` is derived from each device ' +
      "file's structured `support` object — see docs/CATALOG-SCHEMA.md. " +
      '`editor_supplementary` (where present) is editor-only display metadata ' +
      'with no wire paramId. GENERATED — do not edit.',
    license: 'Apache-2.0 (see LICENSE and NOTICE at the package root)',
    devices: CATALOGS.map((c) => ({
      device: c.device,
      file: `${c.device}.json`,
      model_byte: c.model_byte,
      support_status: c.support_status,
      editor_supplementary: {
        controls: c.editor_supplementary?.controls.length ?? 0,
        type_tables: c.editor_supplementary?.type_tables?.length ?? 0,
      },
    })),
  });
}

function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function main(): void {
  const checkMode = process.argv.includes('--check');
  const files = new Map<string, string>();
  for (const cat of CATALOGS) files.set(`${cat.device}.json`, serialize(cat));
  files.set('index.json', renderIndex());

  if (checkMode) {
    const stale: string[] = [];
    for (const [name, expected] of files) {
      const target = path.join(CATALOG_DIR, name);
      const onDisk = fs.existsSync(target)
        ? fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n')
        : undefined;
      if (onDisk !== expected) stale.push(name);
    }
    // Orphan detection: a renamed/removed device must not leave a stale
    // committed JSON that ships to npm forever.
    if (fs.existsSync(CATALOG_DIR)) {
      for (const onDisk of fs.readdirSync(CATALOG_DIR)) {
        if (!files.has(onDisk)) stale.push(`${onDisk} (orphan — no generator produces it; delete it)`);
      }
    }
    if (stale.length > 0) {
      console.error(
        `catalog:check FAILED — ${stale.length} file(s) out of date with src/: ` +
          `${stale.join(', ')}\nRun: npm run catalog:export`,
      );
      process.exit(1);
    }
    console.log(`catalog:check OK — ${files.size} files match the TypeScript source.`);
    return;
  }

  fs.mkdirSync(CATALOG_DIR, { recursive: true });
  for (const [name, content] of files) {
    fs.writeFileSync(path.join(CATALOG_DIR, name), content, 'utf8');
    console.log(`wrote catalog/${name} (${(content.length / 1024).toFixed(0)} KB)`);
  }
}

main();
