# Changelog

All notable changes to `forgefx-midi` are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

**How the version is assigned.** `package.json` on a feature branch is **not** the release
version. At release time `release.yml` injects the git tag into `package.json`
(`npm version <tag> --no-git-tag-version`) before packing; `release-on-main` creates that tag
from the merged PR's `release:*` label. Feature and docs PRs never bump the version by hand.
`0.5.0` below is the campaign content that ships when the campaign PR merges and the release
chain tags it.

## [0.5.0] — unreleased

The multi-device release: the library now drives **five modern devices from one capability
registry** — Axe-Fx III, FM3, FM9, VP4 and AM4 — alongside the gen1 and Axe-Fx II codecs,
instead of an FM3/Axe-Fx III-derived codec with per-device exceptions.

Read [`docs/MIGRATION-0.5.0.md`](docs/MIGRATION-0.5.0.md) before upgrading. It is precise
about the 2 removed exports, the 65 newly-required model-byte arguments and the 18 runtime
behaviour changes (14 of them new or tightened throws).

### Added

- **`forgefx-midi/core/protocol/registry`** — new public subpath (60 symbols). One frozen
  `DeviceProfile` per model byte (`0x10` Axe-Fx III, `0x11` FM3, `0x12` FM9, `0x14` VP4,
  `0x15` AM4) and the only sanctioned source of device facts: `deviceProfile`,
  `profileByModelByte`, `profileBySlug`, `DEVICE_PROFILES`, `availabilityOf`,
  `classifyUnavailable`, `deviceOperationKey`, `UnsupportedModelError`. Ships
  `capability-registry.json` + its JSON schema, regenerated with `npm run registry:export`.
- **`forgefx-midi/gen3/common`** — new public subpath (542 symbols). The shared gen-3 core:
  one func-1 envelope + reply parser (`buildFunc1Request` / `parseFunc1Reply`), the
  model-byte gate (`requireDeviceModel`), the parameter/transfer plane gates, alias-aware
  param-address resolution, the status record, block reads, local reads, preset header,
  system reads, typed reads, write ops, func-write capabilities, ACK/error parsing, gated
  sub-op telemetry, and the profile-driven transfer engine + transfer session.
- **800 new exports in total** — 542 + 60 in the two new subpaths, 198 in existing ones.
- **Parameterised transfer engine** (`transferProfileOf`, `transferPlanShape`,
  `buildTransferFrame`, triads and chunking from `DeviceProfile.transfer`) instead of five
  near-copies — transport-independent, exercised with mock transports and backup fixtures.
- **Block-read family** (`0x02`–`0x07`, `0x18`, `0x80`, `0x83`, `0x1F`) with the shared
  ACK/error parser, and typed reads for value, range, block descriptor and param info.
- **Enum-label read** (`buildRequestEnumLabel` / `parseEnumLabelResponse`): sub `0x1F` is
  *one enum label at an ordinal*, not "the current type".
- **Grid selector + clear** (`buildSetGridSelector`, `buildGridClearCell`,
  `GRID_SELECTOR_MAX_INDEX`) with the handler's real `0..0x2F` range, and the full status
  record (`parseGen3StatusRecord`, `cellsValidated`, `statusCellFormatFor`).
- **VP4 read-side adapter** (part of the 47 new exports under
  `forgefx-midi/devices/gen3`): zero-payload length-header reads, the eid-206 structure GET,
  `readVp4PresetStructure`, and the definition walk — gated, see *Fixed*.
- **User-cab IR dump/restore codec** (`USER_CAB_*`, group + bank builders/parsers).
- **Editor-derived supplementary metadata**, tiered and never a wire address: tier A
  (wire-id param in the table), tier B (device-cache slot resolved by position, with an
  evidence tag — FM9 joins), tier C (`editor_supplementary`: label/widget/gate metadata
  with **no wire id**, never merged into a param table) for AM4, Axe-Fx III and VP4.
- **Structured, evidence-derived support status** in every catalog JSON: per-capability
  `support` evidence plus a `support_status` label *derived* by the internal
  `renderSupportStatus()` (never hand-written, no device-wide claims), documented in
  `CATALOG-SCHEMA.md`.
- **Optional `DeviceReader.readPresetStructure`** (+ `PresetStructureRead` /
  `PresetStructureSlot`) for devices that configure a structure read (VP4).
- **C3 branded codec roles** with `as*` adopters (`asSeptet7`, `asParamValueSeptets`,
  `asContainerSeptets`, `asSeptet14Le`), so a container packer and a value packer cannot be
  transposed without an explicit assertion.

### Changed

- **Shared-core de-hardcoding (C1–C16).** The registry is the single source of device facts
  (C1); the model byte is required on the gen-3 envelope and validated (C2); the four
  codec roles have four names and four brands (C3); the container codec is selected
  independently of the value codec, and an `open` value codec refuses to encode (C4); the
  transfer engine is instantiated from the profile (C5); topology is a `grid | linear`
  discriminated union that throws (C6); the AM4 plane is its own shape (C7); operation keys
  are namespace-qualified and device scope is enforced (C8); effect-ID tables are per-device
  and unknown instance counts refuse writes (C9); availability is four-state with a
  build-scoped basis (C10); ACK/error models are per-device (C11); the capability surface is
  evidence-scoped (C12); VP4 has no grid, no error-3 and an open, selector-refused value codec
  (C13); AM4 keeps its numeric status and editor-only topology (C14); registry ↔ implementation
  conformance is enforced by grep gates (C15); the coverage artifact is checked in with a
  regression test (C16).
- **Model byte required** on 65 exported gen-3 symbols that previously defaulted to
  `0x10` (or, for the preset-synthesis helpers, `0x11` FM3). A wrong-model frame is silently
  ignored by a device, so an omitted model now throws instead. `createModernFractalCodec`
  binds the model once and is the recommended seam.
- **Coverage ledger reconciled to the code that actually exists.** Per-device headline
  (`coverage-matrix.json`, floor-checked by `test/core/registry/coverage-regression.test.ts`):

  | device | discovered | implemented | implemented-and-qualified | recognized-not-enabled |
  |---|---:|---:|---:|---:|
  | FM3 | 120 | 100 | 18 | 16 |
  | FM9 | 16 | 14 | 1 | 26 |
  | Axe-Fx III | 23 | 17 | 2 | 26 |
  | AM4 | 49 | 10 | 1 | 0 |
  | VP4 | 50 | 6 | 0 | 37 |

  `implemented` rose from 38 to 100 on the FM3 side by crediting exported code; the ledger
  now distinguishes `implemented-and-qualified`, `implemented-but-incomplete`,
  `implemented-but-incorrect`, `recognized-not-enabled` and `missing`. Both directions of the
  previous error are corrected: code that existed but was uncounted, and 21 rows that were
  overstated as qualified (now 18 under the receipt rule).
- **VP4 catalogue is the hostable view.** `VP4_PARAMS` / `VP4_PARAMS_BY_FAMILY` expose only
  the families the VP4 can host; six families (DISTORT, CABINET, IRPLAYER, TONEMATCH, PLEX,
  VOCODER — 423 params) are moved to `VP4_MINE_PARAMS_RAW` /
  `VP4_MINE_PARAMS_BY_FAMILY_RAW`; `vp4FamilyParams()` throws
  `Vp4QuarantinedFamilyError` instead of returning `[]`.
- **FM3 program change** now encodes `(PC << 7) | CC0` (`bank_select: 'pc-high'`). The old
  MSB mode mislanded presets ≥ 128 on FM3 (384 → 3).
- **Status/grid decode** is length-driven from the real status record (cell array at
  `+0x130`, effectId in the cell's low u16, shunt at `0x400+i`) rather than a hand-rolled
  bit-field guess; the live record no longer claims cable data (`cableInputMask` is optional
  and unpopulated, `cellWord` is new).
- **Cross-platform CI.** The repository is canonical LF on every OS (`.gitattributes`
  `eol=lf`, so content hashes no longer depend on `core.autocrlf`); tests no longer
  hand-build Windows paths (POSIX segments passed to `path.join`) and no longer split on a
  backslash. This unblocked Linux CI run `46296593800`.
- **AM4 definition-walk builders require the model** explicitly (`buildReadBlockDescriptor`,
  `buildReadParamDefinition`, `buildReadParamLabel`, `buildReadAm4CabName`,
  `Am4DefinitionWalkOptions.model`; `readAm4CabNames` takes `model` as its second argument).

### Deprecated

Apart from the two removals in *Removed*, no 0.4.x import was deleted. The
renamed-but-not-deleted surfaces stay as `@deprecated` aliases, delegates or wrappers so source
keeps compiling:

- `buildClearBlock` → `buildSetGridSelector` (sub `0x30` is the **selector** write, not a
  clear; it now enforces the selector's `0..0x2F` range).
- `buildClearBlockCompanion` → `buildGridClearCell` (sub `0x33`; field semantics still
  unverified — not a delete; deletion is `buildSetGridCell({blockId: 0})`).
- `buildSetPresetName` (for gen-3 targets) → `buildRenamePreset` (fn `0x01` sub `0x28`).
  Fn `0x09` is not in the gen-3 function table and answers error 5.
- `buildSceneBlobHeader` / `buildSceneBlobChecksum` → `buildCabGroupHeader` /
  `buildCabGroupFooter` (fn `0x5A`/`0x5C` are the large-record group header and **commit**
  footer, not scene blobs).
- `buildRequestCurrentTypeName` → `buildRequestEnumLabel` (the old builder always sent
  ordinal 0).
- Constants: `SUB_ACTION_GET_TYPE_NAME` → `SUB_ACTION_ENUM_LABEL`,
  `SUB_ACTION_CLEAR_BLOCK` → `SUB_ACTION_SET_GRID_SELECTOR`,
  `SUB_ACTION_CLEAR_BLOCK_COMPANION` → `SUB_ACTION_GRID_CLEAR`.

### Removed

Both from `forgefx-midi/gen3/axe-fx-iii`; no type and no subpath was removed.

- **`buildSetChannelNative`** (also a `ModernFractalCodec` member). It emitted fn `0x01`
  sub `0x16`, which resolves to a constant status-5 stub on FM3 firmware 13 — the device
  rejects the write. Use **`buildSetChannel`** (fn `0x0B`, the supported write; already
  hardware-exercised). The captured bytes survive offline as the module-local
  `buildSetChannelNativeUnverified`, which is deliberately not exported and not a codec
  member. **Do not restore the `0x16` path.**
- **`SUB_ACTION_SET_CHANNEL_NATIVE`** (`readonly [0x16, 0x00]`). Nothing to import; the
  opcode stays discoverable as data through `GEN3_GATED_SUBOPS` in
  `forgefx-midi/gen3/common` (`func:0x01/sub:0x16`).

### Fixed

- **`0x13` status dump on FM3/FM9.** The parser was pinned to model `0x10`, so every FM3
  (`0x11`) and FM9 (`0x12`) status dump threw. It now takes the model and validates it.
- **`0x2E` status/grid decode.** Malformed, checksum-failing or geometry-mismatched frames
  throw instead of decoding a ghost grid; VP4/AM4 (linear topology) raise
  `NoGridTopologyError` on read **and** on emit instead of producing a "4×12 ghost grid"
  or a meaningless grid poll.
- **`0x30` grid selector.** `buildClearBlock` was emitting frames for cells 49..84 that the
  device declines with status 5; the range is now the handler's `0..0x2F` and the builder
  refuses the rest before any bytes are sent. FM3 (4×12 = 48 cells) still fits exactly.
- **`0x16` channel write.** Gated as a status-5 stub (see *Removed*); preset rename moved
  off fn `0x09` to `buildRenamePreset` (fn `0x01` sub `0x28`).
- **Block bulk read completeness.** `assembleGen3BlockBulkRead` reports `complete`, and the
  reader refuses both short and over-long bursts (duplicated/extra `0x75` pages).
- **Large-record group** (`0x5A`/`0x5B`/`0x5C`) is refused on FM3 (absent from its function
  table) instead of emitting an error-5 write; the `0x5A` destination field is validated as
  a 7-bit destination (`0..0x7F`), not a "scene".
- **Param-address integrity.** A name lookup that would silently pick between two rows at
  the same `(family, paramId)` now throws (`UndeclaredParamAddressDuplicateError`); 22 FM3
  and 30 Axe-Fx III alias groups are declared.
- **VP4 definition walk** no longer emits write-class frames (`len != 0`) from a
  "read-only" API: the envelope refuses, the walk refuses before the wire, and a `0x14`
  reply with `len != 0` is treated as a write echo, not a read reply.
- **Device-scoped operation keys** can no longer be answered by another device's profile
  (`OperationKeyDeviceScopeError`).
- **FM9 instance > 1** is refused (`UnknownInstanceCountError`) before a frame exists while
  the registry has no instance count for the block.

### Security

No security fixes in this release. The capability gates above are correctness guards, not
security boundaries.

### BREAKING

Compatibility summary for `0.4.x → 0.5.0` (full detail and code changes in
[`docs/MIGRATION-0.5.0.md`](docs/MIGRATION-0.5.0.md)):

| category | count |
|---|---:|
| removed exports | 2 |
| changed declarations | 89 |
| — of which newly-required model byte | 65 |
| — of which return branding added (C3) | 7 |
| — of which shape change on an exported type | 10 |
| — of which compatible widening / cosmetic | 7 |
| new exports | 800 |
| new subpath exports | 2 (`./gen3/common`, `./core/protocol/registry`) |
| behaviour changes (same signature, different runtime) | 18 (14 new or tightened throws) |

The compile-time breaks are deliberate. The runtime breaks are refusals of frames the device
would ignore or reject, not behaviour that used to work. Two rules that matter at the wire:
the FM3 channel write is `buildSetChannel` (fn `0x0B`) — never `0x16`; and the live status
record carries no cable mask, so routing edges must come from the decompressed preset body.

[0.5.0]: #050--unreleased
