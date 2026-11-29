# Migrating to forgefx-midi 0.5.0

Downstream guide for consumers of `0.4.x`: **ForgeFX**, **Axis**, and any script or tool that
imports the codec directly. This release is a multi-device library, so the public surface grew
(800 new exports, two new subpaths) and a small number of existing calls changed in ways that
matter at compile time or at runtime.

**Basis.** The compile-time diff is the type-checked public-API comparison of
`origin/master` @ `5e7bc85` against this campaign branch, published as
`fas-re/sysex-evaluation/multidevice/core/API-COMPAT-REPORT.md` (finding #8). The runtime gates
were audited in `CAPABILITY-AUDIT.md` (finding #9) and landed/verified in `PACKAGE29-REPORT.md`.
Every symbol, signature and consequence below is taken from those two sources and from the
code at `HEAD`; nothing is projected from the changelog prose.

**Verdict first.** If your code only talks to a `createModernFractalCodec(model)` instance, you
have **one** compile break (`buildSetChannelNative`, §1.1) and **zero** model-byte edits: every
codec member already binds the model. If you call free builders/parsers, the type checker will
list every call that needs the model byte (§2). If you are plain JavaScript, an omitted model
now throws at runtime instead of silently building for an Axe-Fx III.

| what | count | section |
|---|---:|---|
| removed exports (both in `forgefx-midi/gen3/axe-fx-iii`) | 2 | [§1](#1-removed-exports) |
| changed declarations | 89 | — |
| — newly-required model byte | **65** | [§2](#2-the-model-byte-is-now-required-65-symbols) |
| — return branding (C3) | 7 | [§2.5](#25-return-branding--not-a-break-for-most-callers) |
| — shape change on an exported type | 10 | [§2.6](#26-shape-changes-on-exported-types) |
| — compatible widening / cosmetic | 7 | [§2.6](#26-shape-changes-on-exported-types) |
| behaviour changes (same signature, different runtime) | **18** (14 new/tightened throws) | [§3](#3-behaviour-changes-and-new-throws) |
| new subpaths | 2 | [§4.7](#47-new-public-subpaths) |

---

## 1. Removed exports

Exactly two names left a public barrel, both from `forgefx-midi/gen3/axe-fx-iii`. **No type and
no subpath was removed.** `ModernFractalCodec` lost one member and gained five (see §1.3).

### 1.1 `buildSetChannelNative` → `buildSetChannel` (fn `0x0B`)

| | |
|---|---|
| removed | `buildSetChannelNative(effectId, channel, modelByte?) => number[]` — exported from `forgefx-midi/gen3/axe-fx-iii` and a member of `ModernFractalCodec` |
| emitted | fn `0x01` sub `0x16` (raw-value "native" channel write) |
| replacement | `buildSetChannel(effectId, channel, modelByte)` — fn **`0x0B` SET**, `src/gen3/axe-fx-iii/setParam.ts:1798` |
| bound form | `codec.buildSetChannel(effectId, channel)` (the codec supplies the model) |
| why | fn-1 sub `0x16` resolves to a constant `movs r3,#5` **status-5 stub** in the FM3 firmware-13 image (catalogue `func:0x01/sub:0x16`, C-03; audit D-06/M-17). The FM3-Edit capture that suggested a "native channel write" is a frame the **device rejects**: the channel never changes. |

One-line changes:

```ts
// 1) bound codec (typical)
const frame = codec.buildSetChannelNative(eid, channel);
// →
const frame = codec.buildSetChannel(eid, channel);      // fn 0x0B SET

// 2) free function
const frame = buildSetChannelNative(eid, channel, model);
// →
const frame = buildSetChannel(eid, channel, model);     // model now required, see §2
```

**Do not restore the native path.** The captured bytes survive for the RE record as the
module-local `buildSetChannelNativeUnverified` (`src/gen3/axe-fx-iii/setParam.ts:1825`). It is
deliberately **not** re-exported by the barrel and **not** a `ModernFractalCodec` member; the
`exports` map has no wildcard, so a deep import is not a supported escape hatch. Re-exporting
it, copying the frame into your project, or keeping an `'fm3-edit-fn01'` switch that reaches it
would ship a write the firmware provably drops.

**Verify the migration on hardware.** After switching a block, read it back with
`buildGetChannel(eid, model)` → `parseChannelResponse(bytes, model)` on fw 13. A write that
"returns ok" but leaves the channel unchanged is exactly the status-5 signature — treat that as
a failed migration, not a device fault.

**Keep `buildSetSceneNative`.** `0x24/0x00` is a different builder, still exported, still
hardware-confirmed on FM3. Only the *channel* opcode is rejected.

### 1.2 `SUB_ACTION_SET_CHANNEL_NATIVE` → nothing to import

| | |
|---|---|
| removed | `SUB_ACTION_SET_CHANNEL_NATIVE: readonly [0x16, 0x00]` (barrel export) |
| replacement | none — use `buildSetChannel` |
| still discoverable as data | `GEN3_GATED_SUBOPS` in `forgefx-midi/gen3/common` (`src/gen3/common/telemetry.ts:303-313`, entry `func:0x01/sub:0x16` with the status-5 reason) |

```ts
// before
import { SUB_ACTION_SET_CHANNEL_NATIVE } from 'forgefx-midi/gen3/axe-fx-iii';
codec.buildSetChannelNative(eid, ch);
// after — delete the import, use the supported write
codec.buildSetChannel(eid, ch);
```

The module-local `SUB_ACTION_SET_CHANNEL_NATIVE` name still exists as a `@deprecated` alias, but
it is not exported; do not depend on it.

### 1.3 `ModernFractalCodec` member delta

61 members in `0.4.x` → 65 in `0.5.0`: **−1, +5**.

| change | member |
|---|---|
| removed | `buildSetChannelNative(effectId, channel)` |
| added | `buildRequestEnumLabel(effectId, paramId, ordinal)` |
| added | `parseEnumLabelResponse(bytes)` |
| added | `parseStatusDumpResponse(bytes)` |
| added | `buildSetGridSelector(opts: { index } \| { row, col, rows? })` |
| added | `buildGridClearCell(opts: { row, col, rows? })` |

`buildClearBlock` / `buildClearBlockCompanion` remain as deprecated members that delegate
(§3, B5). The codec's grid-cell/routing opts gained `slotModel?: 'grid' | 'linear'`.

---

## 2. The model byte is now required (65 symbols)

`0.4.x` defaulted `modelByte` to the Axe-Fx III (`0x10`) on almost the whole gen-3 envelope
surface (and to FM3 `0x11` in the preset-synthesis helpers). A frame built for the wrong model
is **silently ignored** by the device, which is worse than an exception. `0.5.0` deletes every
default: the argument is required and validated.

`requireDeviceModel` (`src/gen3/common/model.ts`) accepts an integer in
`{0x10, 0x11, 0x12, 0x14, 0x15}`. A non-number (including `undefined`) throws a plain `Error`;
an integer outside the five supported bytes throws `UnsupportedModelError` — reached through
`buildEnvelope` or the shared func-1 container.

### 2.1 Pick one of three migrations

**A. Bound codec (recommended, usually zero per-call edits).**

```ts
const codec = createModernFractalCodec(model);   // model required, validated once
codec.buildSetParameter(58, 2, 0);               // model is bound inside
codec.buildGetParameter(58, 2);
```

**B. Free functions — pass the model explicitly.**

```ts
const model = 0x11;                              // FM3; take it from the attached unit
buildSetParameter(58, 2, 0, model);
parseChannelResponse(frame, model);
buildRequestPresetDump(12, model);
```

**C. JavaScript / untyped callers.** There is no shim and no default. An omitted model throws
at the call; a wrong-but-registered model builds a frame the device ignores. Validate the model
once (e.g. `deviceProfile(modelByte)`) and thread it through.

Where the model comes from is your attachment logic: a stored device profile
(`deviceProfile(modelByte)` / `profileByModelByte`), an identify reply
(`parseIdentifyResponse` in `forgefx-midi/shared`), or — as ForgeFX already does — the driver's
`#prof.model`. Do not hard-code `0x11` in library code.

**Axis / other consumers.** The same rule applies. This guide's call-site audit covers ForgeFX
(finding #4); Axis was not inspected, so let its own typecheck enumerate the model-byte sites at
the pin bump.

### 2.2 Representative signatures

| symbol | `0.4.x` | `0.5.0` |
|---|---|---|
| `buildSetParameter` | `(effectId, paramId, ordinal, modelByte?)` | `(effectId, paramId, ordinal, modelByte)` |
| `buildSetParameterContinuous` | `(effectId, paramId, normalized, modelByte?)` | `(effectId, paramId, normalized, modelByte)` |
| `buildSetGridCell` | `(opts{row,col,blockId,rows?}, modelByte?)` | `(opts{row,col,blockId,rows?,slotModel?}, modelByte)` |
| `buildClearBlock` | `(opts{row,col,rows?}, modelByte?)` | `(opts: GridCellRef, modelByte)` |
| `buildSetChannel` | `(effectId, channel, modelByte?)` | `(effectId, channel, modelByte)` |
| `parseSetGetParameterResponse` | `(bytes, modelByte?)` | `(bytes, modelByte)` |
| `parseMultipurposeResponse` | `(bytes, modelByte?)` | `(bytes, modelByte)` |
| `buildRequestPresetDump` | `(presetNumber, modelByte?)` | `(presetNumber, modelByte)` |
| `buildStatusDump` | `(modelByte?)` | `(modelByte)` |
| `buildSetParameterBypass` | `(effectId, bypassed)` — 2 args | `(effectId, bypassed, modelByte)` |
| `parseStatusDumpResponse` | `(bytes)` — **no model parameter** | `(bytes, modelByte)` |
| `parseStateBroadcast` | `(bytes)` | `(bytes, modelByte)` |
| `defaultScaffold` | `(modelId?)` — defaulted FM3 | `(modelId)` |
| `authorGen3PresetFromIRFull` | `(scaffoldDumpBytes, ir, modelId?)` | `(scaffoldDumpBytes, ir, modelId)` |

### 2.3 The full 65, by module

Counts below sum to **65**: 58 in group A (`modelByte?` → `modelByte`), 3 in group B (a new
required trailing argument), 4 in group C (a documented `modelId` default removed).

**`forgefx-midi/gen3/axe-fx-iii` — `src/gen3/axe-fx-iii/setParam.ts` (60)**
Group A (57) + group B (3):

```
buildSetParameter  buildSetParameterContinuous  buildGetParameter
buildRequestCurrentTypeName
isSetGetParameterResponse  parseSetGetParameterResponse
isGetParameterResponse  parseGetParameterResponse
buildSetGridCell  buildSetGridRouting
buildClearBlock  buildClearBlockCompanion
buildRenamePreset  buildSetSceneName  buildClearAllSceneNames
buildSceneBlobHeader  buildSceneBlobChecksum
buildSetPresetName  buildStorePreset  buildSwitchPresetSysEx
buildSetBypass  buildGetBypass
buildSetChannel  buildGetChannel
buildSetScene  buildSetSceneNative  buildGetScene
buildQueryPatchName  buildQuerySceneName
buildSetLooper  buildGetLooperState  buildTempoTap  buildSetTuner
buildStatusDump  buildSetTempo  buildGetTempo
isSetGetBypassResponse  isSetGetChannelResponse  isSetGetSceneResponse
isQueryPatchNameResponse  isQuerySceneNameResponse  isSetGetLooperResponse
isStatusDumpResponse  isSetGetTempoResponse  isMultipurposeResponse
parseBypassResponse  parseChannelResponse  parseSceneResponse
parseQueryPatchNameResponse  parseQuerySceneNameResponse
parseLooperStateResponse  parseTempoResponse  parseMultipurposeResponse
buildBlockBulkReadPoll  buildRequestPresetDump
isGen3BroadcastFrame  assembleGen3BlockBulkRead
buildSetParameterBypass  parseStatusDumpResponse  parseStateBroadcast
```

**`forgefx-midi/gen3/axe-fx-iii` — `src/gen3/axe-fx-iii/gridLayout.ts` (1)**
Group A:

```
buildRequestGridLayout
```

**`forgefx-midi/devices/gen3` — `src/devices/gen3/presetAuthorIr.ts` (1) +**
**`src/devices/gen3/presetSynth.ts` (3)** — group C:

```
authorGen3PresetFromIRFull
defaultScaffold  defaultScaffoldSyx  scaffoldTrailingSize
```

Three things that are **not** part of the 65, so you do not over-correct:

- `listBlockTypes(blockName, modelId)` changed the same way but is module-local, not exported.
- `parseGen3GridLayout` / `parseGen3StatusRecord` keep an **optional** `modelByte` (omitted, the
  model is read from the frame — the previous `0x10` default mis-sized FM3 records).
- The AM4 read helpers (`buildReadBlockDescriptor`, `buildReadParamDefinition`,
  `buildReadParamLabel`, `buildReadAm4CabName`, `readAm4CabNames`,
  `Am4DefinitionWalkOptions.model`) also gained a required model, but in `PACKAGE 29`, after the
  report was taken; they are in §3.3 (P4), not in these 65.

### 2.4 Special notes

- `parseStatusDumpResponse` / `parseStateBroadcast` gaining the model is not just a recompile:
  the old pinned parser **could not work** on FM3/FM9 (`0x13` dumps threw). Expect new
  behaviour, and a throw on a genuinely mismatched model.
- `buildSetPresetName` is additionally `@deprecated` for gen-3; use `buildRenamePreset`.
- `createModernFractalCodec(modelByte, opts?)` keeps its signature (the model was already
  required) but now validates at construction.

### 2.5 Return branding — not a break for most callers

Seven functions now return a branded tuple/array type instead of a plain one: `encode14` →
`Septet14Le`; `packValue`, `packFloat32LE`, `packValueChunked` → `ValuePayloadSeptets`;
`pack5Septet32`, `encode5SeptetFloat32`, `encodeVp4Float` → `ParamValueSeptets`.

Every brand is assignable to `number[]` / `Uint8Array`, and **no public input position accepts a
brand**, so `[...encode14(x)]`, `f(packValue(raw))` and `new Uint8Array(packValue(raw))` keep
compiling. This breaks only code that re-declares the exact tuple type or hand-builds a literal
where a brand is expected — use the `as*` adopters (`asSeptet14Le`, `asParamValueSeptets`,
`asContainerSeptets`, `asSeptet7`) there.

### 2.6 Shape changes on exported types

Action-required only where noted.

| type | change | action |
|---|---|---|
| `Gen3GridLayoutCell` | now an alias of `Gen3StatusRecordCell`: `cellWord` added, `cableInputMask` **optional and unpopulated** | stop deriving routing edges from the live status record (§3, B6) |
| `Gen3BlockBulkRead` | `+ complete: boolean` | read `complete`, not `values.length < itemCount` |
| `ModernFractalCodec` | −1 / +5 members (§1.3) | see §1 |
| `CabGroupHeader` | alias of `LargeRecordHeader`, member-identical | none |
| `Fm9EffectIdEntry` | interface with `confidence: 'fm3-derived-placeholder'` | none (type-level) |
| `Gen3WalkProfile` / `Gen3CabBankRecordReply` / `Gen3CabBankRead` | `+ cabBankReadMeaning` / `+ meaning` | none |
| `DeviceReader` | `+ readPresetStructure?(ctx)` (VP4 only) | feature-detect |
| `rangeRowOf`, `xor32Words`, `blockInstances` | compatible widening; `blockInstances` keeps its 1-arg overload and adds a 2-arg device-true form | optional upgrade |

Property-order and union-member-order changes (`Gen3BlockParamTables`, `FloatTaper.shape`) and
`fm9EffectId`/`fm9CrossBlockEffectId` going from `const` to `function` declarations are
cosmetic — no source change needed.

---

## 3. Behaviour changes and new throws

**Counts.** The API-COMPAT-REPORT counts **18 distinct runtime differences** across the 14
areas it enumerates in §3.1–§3.14; **14 of the 18 introduce or tighten a throw**. The list
below is that enumeration (a report area that describes two independent runtime differences is
split into two rows). Gates and signature breaks that landed **after** the report was taken
(`PACKAGE 29`, `PACKAGE 28`) are in §3.3 and are not part of the 18.

Reading the table: "Before" is `0.4.x`; "Now" is `0.5.0`.

| # | area | before → now | how a caller adapts |
|---|---|---|---|
| **B1** | Model byte required & validated (report §3.1; two rows) | missing model silently used `0x10`; unknown byte emitted a frame → `requireDeviceModel` throws (plain `Error` for a non-number, `UnsupportedModelError` outside `0x10/0x11/0x12/0x14/0x15`); `createModernFractalCodec` validates at construction | pass the model or use the bound codec (§2) |
| **B2** | `isGen3BroadcastFrame` (report §3.1) | non-matching model → `false` → an **unregistered** model byte now **throws** (registry membership is not a frame property); a registered non-match still returns `false` | call it only with a registered model; do not use it as a validator |
| **B3** | AM4 on the gen-3 fn-1 path (report §3.2) | `0x15` produced a frame that looked gen-3 and was meaningless on the AM4 → `PlaneMismatchError` (`assertGen3ParameterPlane`); AM4's fn-1 is an **action header**, not a sub-op header. The transfer plane stays shared by design | use `forgefx-midi/am4` / `AM4_DESCRIPTOR` for AM4; do not route AM4 through `buildFunc1Request` |
| **B4** | Grid builders vs linear topology (report §3.3) | `(col-1)*rows+(row-1)` was computed even for a device with no rows (the "6-row default") → `buildSetGridCell` / `buildSetGridRouting` throw (plain `Error`, C6/C13) when `slotModel === 'linear'` or the model is VP4 `0x14` / AM4 `0x15` | derive `slotModel` from `profile.topology.kind`; do not place blocks by row/column on VP4/AM4 |
| **B5** | Grid selector range (report §3.4) | `buildClearBlock` emitted a sub-`0x30` frame for **any** of an 84-cell grid → it delegates to `buildSetGridSelector` and throws above `GRID_SELECTOR_MAX_INDEX = 0x2F`: cells 49..84 (6-row, columns 9..14) are refused. Bytes for `gridPos <= 47` are unchanged | for FM3 (4×12 = 48 cells) every cell still fits; on III/FM9 gate the call on `gridPos <= 47` or skip it. For an actual clear use `buildSetGridCell({ blockId: 0 })` (sub `0x32`) |
| **B6** | Status/grid read **and emit** (report §3.5; emit half landed in P29) | a hand-rolled MSB bit-reader at a fixed offset, per-model bit fields, `cableInputMask` populated, model defaulted to `0x10` → length-driven decode from the real status record; malformed/checksum-failing frames and geometry mismatches throw; `cableInputMask` is absent, `cellWord` carries the raw u32; `gridTopologyFor` / `parseStatusRecord` / `parseGen3GridLayout` raise **`NoGridTopologyError`** on VP4/AM4, and (P29) `buildStatusRecordPoll` / grid level polls **refuse to emit** for them | treat a throw as a **read failure**, not "empty grid"; never call grid reads for VP4/AM4; derive edges only from the decompressed preset body; surface `cellsValidated === false` when presenting FM9/III live grids |
| **B7** | `parseStatusDumpResponse` (report §3.6) | pinned to `0x10`, so **every FM3/FM9 status dump threw** → takes the model, works on FM3/FM9, and throws on a mismatched model instead of mis-parsing | add the model (§2.1 B); expect this read to work for the first time on FM3/FM9 |
| **B8** | Block bulk read completeness (report §3.7) | a short burst was detectable by length; an **over-long** burst (duplicated/extra `0x75` pages) was accepted → `Gen3BlockBulkRead.complete` is false in both directions and the reader refuses (short **and** long) with `DispatchError('no_ack')` and a distinguishing message | read `.complete`; do not re-implement the length check |
| **B9** | FM9 instance gate (report §3.8) | an instance > 1 was addressable with a guessed eid → `assertInstanceAddressable` throws `UnknownInstanceCountError` while the registry's `blocks.instanceCounts` is `null` (FM9 today); `makeWriter` converts it to `DispatchError('capability_not_supported')` **before a frame exists** (`set_param`, `set_block`, `set_bypass`, `apply_preset`). Instance 1 always allowed; III/FM3 (known counts) unchanged | report "instance count unknown on this model"; optionally pre-check with `blockInstances(model, slug)` (2-arg), which returns `null` for FM9 |
| **B10** | Writer topology gate (report §3.9) | `set_block`, and `apply_preset` with `routing` edges, fell through to a 6-row default on a linear device → `DispatchError('capability_not_supported')` (the shape derives `slotModel`) | surface it as a capability refusal; nothing to change for grid devices |
| **B11** | Writer rename opcode (report §3.9) | the writer called `buildSetPresetName` (fn `0x09`, absent from the gen-3 function table → error 5) → it calls `buildRenamePreset` (fn `0x01` sub `0x28`); **bytes differ** | no code change if you use the descriptor writer; if you called fn `0x09` yourself, switch to `buildRenamePreset` |
| **B12** | Large-record group (report §3.10) | `0x5A/0x5B/0x5C` were emitted for FM3, which has no such function → `buildCabGroupHeader/Chunk/Footer` (and the retired `buildSceneBlob*` aliases) call `assertLargeRecordGroupSupported` and throw on FM3 | only III/FM9 may use the group; an FM3 call was failing on the wire anyway |
| **B13** | Scene-blob destination field (report §3.10) | the first `0x5A` field was validated as a `0..7` "scene" → it is validated as a 7-bit **destination** (`0..0x7F`), so 8..127 now pass. The `0x5C` footer is documented as the **commit** frame | rename your variables; no functional break (the old range was too strict) |
| **B14** | Param-address integrity (report §3.11) | a name lookup silently took "whichever duplicate row the array listed first" → `createModernCatalog` requires `deviceId`; a same-`(family, paramId)` duplicate without a declared canonical alias throws `UndeclaredParamAddressDuplicateError`; a declaration/catalogue disagreement throws `ParamAddressAliasDeclarationError` (22 FM3 + 30 III alias groups declared; FM9/VP4 none) | surface the error text (it names both symbols); do not retry "the other row" |
| **B15** | VP4 catalogue surface (report §3.12) | `VP4_PARAMS` was a pass-through of the shared mine → it is the **hostable view**; six families (DISTORT, CABINET, IRPLAYER, TONEMATCH, PLEX, VOCODER — 423 params) are moved to `VP4_MINE_PARAMS_RAW` / `VP4_MINE_PARAMS_BY_FAMILY_RAW`. Silent **data** change for anyone iterating `VP4_PARAMS` | use `VP4_DESCRIPTOR.blocks` / `isVp4FamilyQuarantined` to explain a missing block instead of returning `undefined`/404 |
| **B16** | Quarantined VP4 family lookup (report §3.12) | `vp4FamilyParams(family)` returned `[]` for an unhostable family → it throws `Vp4QuarantinedFamilyError` | catch it as a capability answer, not an empty list |
| **B17** | FM3 program-change encoding (report §3.13) | `FM3_CONFIG.bank_select: 'msb'` mislanded presets ≥ 128 (384 → 3) → `'pc-high'`: CC0 = low 7 bits, PC = high 7 bits, CC32 ignored. Same signature, **different bytes** for `buildSwitchPresetPC` through the FM3 profile | if you send explicit program changes, re-test ≥ 128; the FM3 default path is still SysEx |
| **B18** | Enum-label request (report §3.14) | `buildRequestCurrentTypeName` always sent ordinal 0, so it never read the current type → `buildRequestEnumLabel(eid, pid, ordinal, model)` validates the ordinal as a 32-bit value and throws otherwise; `parseEnumLabelResponse` parses the canonical container. No wire change for existing calls | read the current raw value (`buildGetRawParamValue`) and pass it as the ordinal; do not treat "label 0" as "current" |

### 3.1 Error classes you can now receive

| error | raised by | meaning |
|---|---|---|
| `UnsupportedModelError` | `deviceProfile`, `requireDeviceModel`, every gated builder | the model byte is not one of `0x10/0x11/0x12/0x14/0x15` |
| `PlaneMismatchError` | `buildFunc1Request` / `parseFunc1Reply` and the container | the device's parameter plane is not the gen-3 sub-op container (AM4; VP4) |
| `NoGridTopologyError` | `gridTopologyFor`, `parseStatusRecord`, `parseGen3GridLayout`, `buildStatusRecordPoll`, grid level polls, `buildRequestGridLayout` | the device has a serial topology (VP4/AM4), no grid |
| `Vp4WriteClassFrameError` | `buildAm4ReadFrame` at `0x14` with a non-empty payload, `am4DefinitionWalk`, `walkVp4Definitions` | the frame would be **write-class** on the VP4 plane (`len != 0`) |
| `UnknownInstanceCountError` | `assertInstanceAddressable` (writer converts to `DispatchError`) | instance > 1 while the registry has no count for the block (FM9) |
| `UndeclaredParamAddressDuplicateError` | `resolveParamByName` / `createModernCatalog` | two catalogue rows share `(family, paramId)` and no alias names a canonical |
| `ParamAddressAliasDeclarationError` | `resolveParamAddress` | a declared alias and the catalogue disagree |
| `Vp4QuarantinedFamilyError` | `vp4FamilyParams` | the VP4 family is unhostable (kept in the raw mine only) |
| `OperationKeyDeviceScopeError` | `availabilityOf` / `describeAvailability` / `lookup` | a device-scoped key was resolved against another device's profile |
| `ValueCodecOpenError` | `deviceCodecSelection(0x14).value` | the VP4 value rule (VP4-F7) is still open; the selector refuses to encode |
| `DispatchError` | the writer / reader adapters | `capability_not_supported` (linear topology, unknown instance, gated op) or `no_ack` (incomplete burst) |

### 3.2 Plain (untyped) `Error`s

Not every refusal is a class. The grid builders (`buildSetGridCell`,
`buildSetGridRouting`), `buildSetGridSelector`, the channel range checks and the envelope's
shape checks throw plain `Error` with an actionable message. Catch by message only as a last
resort; prefer to fix the call site.

### 3.3 Added after the report: PACKAGE 29 and PACKAGE 28

These are **incremental** to the 18 rows above and are part of what 0.5.0 ships.

| # | change | before → now | adapt |
|---|---|---|---|
| **P1** | VP4 read adapter is write-class-gated | `buildVp4ReadRequest(payload)` at `0x14` emitted `len != 0` (write-class on the VP4 plane); the definition/label requests were `len=4`/`len=8` → `buildAm4ReadFrame` throws `Vp4WriteClassFrameError` for `0x14` + non-empty payload; `parseAm4ReadFrame` returns `null` for a `0x14` reply with `len != 0` (a write echo); `am4DefinitionWalk` refuses `0x14` at entry; `walkVp4Definitions` refuses **before sending a frame**; `VP4_READ_OPS['definition-walk'].request` is `'gated'` | read-only VP4 calls must use zero-payload frames (`len == 0`): the read envelope, the structure GET, the block descriptor. Do not use the definition walk on VP4 until a capture proves a `len != 0` read branch |
| **P2** | VP4 is not served by the gen-3 fn-1 container | `GEN3_FN1_SERVED_PLANES` admitted `vp4-length-header`, so container fields landed on VP4 control bytes (`sub`→`eid`, `eid`→`pid`, `pid`→`tc`, bytes 14–15→`len`) → the set is `['gen3-subop']`; `buildFunc1Request` / `parseFunc1Reply` at `0x14` throw `PlaneMismatchError`; `isGen3ReadPollFrame` is a total predicate (returns `false`, does not throw); a `liveWalk` on `0x14` refuses at the read builders | VP4 reads go through `src/am4/readFrame.ts` (zero payload) + the eid-206 structure GET; VP4 writes through `src/gen3/vp4/setParam.ts`. VP4 still shares the envelope and the transfer plane |
| **P3** | Emit-side grid gate (extends B6) | `buildStatusRecordPoll(0x14)` and `buildGridInputLevelPoll(…, 0x14)` emitted sub-`0x2E`/`0x20` frames a grid-less device cannot serve → `assertGridTopologyModel` throws `NoGridTopologyError` for `0x14` **and** `0x15`; `buildRequestGridLayout` and `buildCpuPoll` inherit it; unregistered bytes still throw `UnsupportedModelError`; FM3/FM9/III frames are byte-identical | do not build grid polls for a `linear` topology; profile the device before polling |
| **P4** | AM4 definition-walk model is required | `buildReadBlockDescriptor(block, model = 0x15)`, `buildReadParamDefinition(block, index, model = 0x15)`, `buildReadParamLabel(block, index, stringIndex, model = 0x15)`, `buildReadAm4CabName(slot, model = 0x15)`, `Am4DefinitionWalkOptions.model?` → `model` is required; `readAm4CabNames(transport, slots?, opts?, model?)` → `(transport, model, slots?, opts?)` | pass `0x15` explicitly (or `0x14` only for the zero-payload block descriptor). Positional callers of `readAm4CabNames` must move the model to arg 2 |
| **P5** | Per-model scene bound | a VP4 (4 scenes) accepted scene indices up to the `0x7C` contract bound `0..7` → `buildSceneNameRead` / `parseSceneName` / `parseCurrentScene` use the registry's `limits.scenes` (`III/FM3/FM9 = 8`, `VP4 = 4`); an unestablished count stays explicitly unqualified at `0..7` | validate against `deviceProfile(model).limits.scenes.v` before sending (the per-model helper is internal, not a public export) |
| **P6** | Device-key scope | `availabilityOf(0x11, 'fm9|top:0x1F')` answered from the **FM3** table (the scope was stripped) → a device-scoped key only matches its own profile (`slug` or model byte); `*|` matches any; unknown slug/byte still throws `UnsupportedModelError`; `OperationKeyDeviceScopeError` otherwise | do not normalize a key and index a profile by hand; `availabilityOf` / `describeAvailability` are the scope-enforcing lookups |
| **P7** | VP4 value-write caveat (prose only) | comments claimed `set_param` was "not yet reachable" while the allowlist admitted it → prose now states the shipped truth: `writes_gated: true` with `set_param`, `set_params` (continuous only), `set_bypass`, `save_preset`, and **VP4-F7 still open** (values raw/uncalibrated) | treat VP4 values as uncalibrated; `deviceCodecSelection(0x14).value` refuses with `ValueCodecOpenError` |

---

## 4. Capability contracts a consumer must respect

These are not just migrations; they are the model of the library from 0.5.0 on.

### 4.1 AM4 is refused on the gen-3 fn-1 path

`assertGen3ParameterPlane` rejects `0x15` with `PlaneMismatchError`. AM4's fn-1 frame is an
**action header**, not a sub-op header; the old code produced a frame that looked gen-3 and was
meaningless on the AM4. Use the `forgefx-midi/am4` subpath or `AM4_DESCRIPTOR`. The *transfer*
plane is legitimately shared (`assertTransferPlaneModel`) — that exception is deliberate.

### 4.2 VP4 is its own plane, not fn-1-served

VP4 (`0x14`) uses the **length-header** plane: `len == 0` is a read, `len != 0` is a write.
That discriminator is in the firmware dispatcher (registry `P-VP4 §5`). Consequently:

- zero-payload reads go through `src/am4/readFrame.ts` (the five-field envelope) and the
  eid-206 structure blob;
- writes go through `src/gen3/vp4/setParam.ts`;
- the gen-3 sub-op container is **not** available (`PlaneMismatchError`), and a VP4 cache/live
  walk is refused at the read builders;
- the envelope and the transfer plane are shared.

### 4.3 Grid operations are refused on linear devices — read **and** emit

VP4 and AM4 have a serial N-slot chain, not rows. `profile.topology.kind` is `'linear'`:

- **read**: `gridTopologyFor` / `parseStatusRecord` / `parseGen3GridLayout` →
  `NoGridTopologyError` (no "4×12 ghost grid");
- **emit**: `buildStatusRecordPoll`, `buildGridInputLevelPoll`/`OutputLevelPoll`,
  `buildRequestGridLayout`, `buildCpuPoll` → `NoGridTopologyError`;
- **cell/routing builders**: `buildSetGridCell` / `buildSetGridRouting` throw when
  `slotModel === 'linear'` or the model is `0x14`/`0x15`;
- **writer**: `set_block` and `apply_preset` with routing edges →
  `DispatchError('capability_not_supported')`.

Branch on the topology union, never on a row count.

### 4.4 The VP4 read adapter is read-only because every frame it can emit has `len == 0`

That is the contract (not "read-only by construction"): the zero-payload read envelope, the
structure GET and the block descriptor are legal; the definition walk and any payload-bearing
"read" are refused with `Vp4WriteClassFrameError`. A `0x14` reply with `len != 0` is a write
echo, not a read reply. A gen-3 func-1 definition walk against a VP4 previously froze a unit
(VP4 capture incident) — the gate makes that path unreachable.

### 4.5 VP4 writes stay gated, and its value codec is open

`VP4_CONFIG.writes_gated` is true with a four-entry allowlist (`set_param`, `set_params`
continuous only, `set_bypass`, `save_preset`). VP4-F7 (the five-septet float bit order) is
**unresolved**, so allowlisted value writes are raw/uncalibrated, and the registry-driven value
selector refuses to encode (`ValueCodecOpenError`). Do not present VP4 values as calibrated.

### 4.6 The instance gate lives at the writer, by design

`makeWriter` refuses instance > 1 when `blocks.instanceCounts` is `null` (FM9) before a frame is
built. The codec-level resolver `resolveEffectId` is model-agnostic and can still mint a guessed
eid if you bypass the writer. If you use the codec directly, pre-check with
`blockInstances(model, slug)` (2-arg) and refuse a `null`/`undefined` yourself.

### 4.7 New public subpaths

| subpath | what for |
|---|---|
| `forgefx-midi/gen3/common` | the shared core: the one func-1 container, `requireDeviceModel`, plane gates, param-address resolution, status record, block/local/system/typed reads, write ops, ACK parsing, gated sub-ops, transfer engine/session, device codecs, operation registry |
| `forgefx-midi/core/protocol/registry` | the capability registry: `DEVICE_PROFILES`, `deviceProfile`, `profileByModelByte`/`profileBySlug`, `availabilityOf`, `classifyUnavailable`, `deviceOperationKey`, the profile/evidence types, `UnsupportedModelError`; plus the shipped `capability-registry.json` + schema |

Adopt the registry deliberately: `deviceProfile(model)` replaces `if (model === 0x11)` branches,
and `requireDeviceModel` / `assertGen3ParameterPlane` are the gates. ForgeFX's per-device
profiles in `server/src/devices.ts` overlap this registry; reconciling them is follow-up work,
not a 0.5.0 blocker.

### 4.8 Catalog contracts (not runtime API)

- `support_status` in `catalog/*.json` is **derived** from the structured `support` evidence by
  the internal `renderSupportStatus()`; never write it by hand and never present it as a
  device-wide claim.
- `editor_supplementary` is tier-C **metadata with no wire id**. It is label/UI data only; it is
  never an addressable parameter and must not be merged into a param table. Tier B rows (FM9
  editor joins) are real params with an evidence tag.

---

## 5. ForgeFX downstream migration (finding #4)

This is the only **compile** break in ForgeFX. (Verified: `ForgeFX/server/src` contains no
call to the five AM4 read helpers that `PACKAGE 29` also changed — see §3.3 P4 — so no second
compile break is hiding there.) It is a coordinated change with the codec release, not a
standalone patch.

### 5.1 The call site

`server/src/drivers/gen3.ts:2822-2824` (the call is line 2823):

```ts
const frame = this.#prof.sceneChannelWriteMode === 'fm3-edit-fn01'
  ? this.#codec.buildSetChannelNative(eid, wireChannel)   // ← member no longer exists
  : this.#codec.buildSetChannel(eid, wireChannel);
```

After:

```ts
const frame = this.#codec.buildSetChannel(eid, wireChannel);   // fn 0x0B SET
```

and in `server/src/devices.ts:810` (FM3 profile), change `sceneChannelWriteMode: 'fm3-edit-fn01'`
to `'spec'` — or delete the field and the branch. Leaving `'fm3-edit-fn01'` configured is a
silent regression risk: any future re-introduction of a native path would resurrect a status-5
write.

**Do not restore the rejected native write to make a typecheck pass.** No re-export, no copied
frame, no profile flag. The firmware drops `0x16`.

### 5.2 `setScene` is not affected

`server/src/drivers/gen3.ts:2888-2890` uses the same profile flag to choose
`buildSetSceneNative(index)` (fn `0x24/0x00`). That builder **still exists** and is
hardware-confirmed on FM3; keep it. Only the channel opcode was rejected. If you delete
`sceneChannelWriteMode`, switch `setScene` to `buildSetScene` as well — do not delete
`buildSetSceneNative` from the codec.

### 5.3 Why this is coordinated (and why CI is red on purpose)

ForgeFX `master` builds against the codec **pin**, not against an arbitrary checkout: release
and tag builds resolve the ref in `stack.lock.json`, and the automatic pin-bump PR moves that
ref to the codec release (and `server/package.json`'s `file:` sibling resolves to the workspace
checkout in development). The driver edit therefore belongs to the **same adoption window as the
0.5.0 pin bump**: it lands after the codec release, in the PR that adopts it.

This repository's `ci.yml` has an **advisory** downstream job (`downstream-forgefx`,
`continue-on-error: true`). It checks out ForgeFX's default branch and typechecks/tests it
against **this codec's HEAD** (`dist/`, built first). As soon as codec HEAD removes
`buildSetChannelNative`, that job is expected to be **red** — it is early-warning signal that
ForgeFX has not rippled the change yet, and it must never block the protocol-first change. It
turns green when the ForgeFX adoption lands.

So: **merge order is codec 0.5.0 release → ForgeFX pin bump + driver edit (one PR)**. Making
the advisory job green *before* the release, or by restoring the native write, is the wrong fix.

One precision, so nobody mis-sequences a hotfix: `buildSetChannel` itself exists in `0.4.x`
too, so removing the branch is source-compatible with an older pin — but the *reason* to do it
(and the removal of `buildSetChannelNative`) only exists from 0.5.0. Treat the two as one
change; do not ship half of it.

### 5.4 What else ForgeFX must do

| # | item | action |
|---|---|---|
| 1 | 65 model-byte functions | **none** — ForgeFX is codec-bound (`server/src/drivers/gen3.ts:785`) and already passes the model to the four free functions it calls |
| 2 | `parseStatusDumpResponse` / `parseStateBroadcast` | none found in `ForgeFX/server/src`; if a free call exists in your fork, add the model (the codec-bound members already supply it). Expect this read to start working on FM3/FM9 |
| 3 | `buildSetParameterBypass` | none — uses `codec.buildSetBypass` |
| 4 | preset synthesis `modelId` | none — `server/src/services/convert.ts` already passes it |
| 5 | `Gen3GridLayoutCell.cableInputMask` | DTO is insulated (`route_flag` is filled by `liveGridView` from `cableInputMask ?? 0`); the grid probe should print `cellWord` and stop implying cable edges |
| 6 | `parseGen3GridLayout` throws | treat a throw as a read failure (the probe already does), never "empty grid"; never call it for VP4/AM4 |
| 7 | `NoGridTopologyError` | surface "this device has no grid" as a capability answer |
| 8 | `buildClearBlock` selector bound | **real logic change**: `gen3.ts:2929` (cell select before insert) and `gen3.ts:3005` (`selectCell`) still compile (the member is deprecated, not removed) but now throw for `gridPos > 47`. FM3 is 48 cells (`max 47`) — fine. III/FM9 are 84 cells — columns 9..14 now throw. Gate on `rows === 4`/`gridPos <= 47`, or use `buildSetGridCell({blockId: 0})` for a real clear |
| 9 | `buildClearBlockCompanion` | only the editor "clear preset" loop; the field assignment is **unverified** — do not use it as a delete |
| 10 | linear `set_block` / `apply_preset(routing)` | none for grid devices; surface `capability_not_supported` for VP4/AM4 |
| 11 | FM9 instance > 1 | ForgeFX's `instanceLimits` already bound instances; when the gate fires, report "instance count unknown", optionally pre-check `blockInstances(model, slug)` |
| 12 | block-bulk `complete` | read `.complete`; a duplicated `0x75` page is now a refusal too |
| 13 | `buildCabGroup*` / `buildSceneBlob*` on FM3 | none — no FM3 path should reach them; they throw instead of error-5 |
| 14 | `createModernCatalog` + address integrity | none (descriptors pass `deviceId`); surface the duplicate/alias error text rather than retrying |
| 15 | VP4 `VP4_PARAMS` filtered | ForgeFX's VP4 driver indexes it by name; six families now resolve to `undefined`. Use `VP4_DESCRIPTOR.blocks` as the hostable surface and explain quarantined families with `isVp4FamilyQuarantined` |
| 16 | FM3 `'pc-high'` | re-test explicit PC preset switches ≥ 128 (the default FM3 path is SysEx) |
| 17 | `buildRequestCurrentTypeName` | if a call site wanted "the current label", read the current raw value and pass it as the ordinal |
| 18 | C3 brands | no change expected; use `as*` adopters for hand-built literals |
| 19 | new subpaths | opt-in adoption; registry/profile reconciliation is follow-up |
| 20 | `readPresetStructure` | feature-detect (`'readPresetStructure' in reader`); VP4 only |

### 5.5 Order of work

1. Codec: `npm run build` (ForgeFX compiles against `dist/`), then `npm test`.
2. ForgeFX adoption PR: delete the `buildSetChannelNative` branch and the `'fm3-edit-fn01'`
   config. This is the only compile error.
3. `cd ForgeFX/server && npm run typecheck && npm test` — if ForgeFX stays codec-bound, nothing
   else appears.
4. Behaviour review in this order: grid selector bound (#8) → grid cell `cableInputMask`
   (#5/#6) → block-bulk `complete` (#12) → VP4 hostable surface (#15).
5. Hardware spot-check on FM3 fw 13: `setChannel` must actually move the channel (read back
   with `0x0B`), `selectCell` at column 12 (`gridPos` 44..47, still legal), one `0x0B` echo,
   one status/grid read. Then confirm a 6-row cell in column 9+ is refused **before** bytes are
   sent.

---

## 6. Known gaps (pre-existing, flagged, not introduced by 0.5.0)

- FM9 `0x2E` cell layout is **contested**; the Axe-Fx III layout is **unknown** (`cellsValidated`
  is false for both). Do not present those live grids as device truth.
- FM9 instance counts are `null`, so instance > 1 writes are gated (no guessed eid).
- VP4-F7 (five-septet float bit order) is open: VP4 values are raw/uncalibrated.
- The VP4 definition walk (`len != 0`) is gated until a VP4 capture proves a read branch; the
  only VP4-true evidence is the zero-payload structure GET.
- The large-record `0x5C` footer is documented as a **commit**; its exact semantics are not
  fully decoded.
- `src/support/` and `src/editorSupplementary.ts` are internal build-time modules, not public
  entry points; consume them through `catalog/*.json`.

---

## Appendix — provenance

- `fas-re/sysex-evaluation/multidevice/core/API-COMPAT-REPORT.md` — the full master→branch
  public-API diff (2 removed, 89 changed incl. 65 model-byte, 800 new, 18 behaviour changes).
- `fas-re/sysex-evaluation/multidevice/core/CAPABILITY-AUDIT.md` — findings M1–M8.
- `fas-re/sysex-evaluation/multidevice/core/PACKAGE29-REPORT.md` — the gates that landed after
  the report (P1–P7 above).
- `docs/CATALOG-SCHEMA.md` — the catalog contract (`support_status`, `support`,
  `editor_supplementary`).
- `docs/RELEASING.md` — how the version is injected from a tag (never bumped in a PR).

Line citations are to this repository's `src/` at the 0.5.0 campaign HEAD and to ForgeFX's
`server/src/drivers/gen3.ts` / `server/src/devices.ts` as checked out for the audit.
