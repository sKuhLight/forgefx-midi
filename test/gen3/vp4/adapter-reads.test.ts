/**
 * VP4 — the READ-side shared-core ops exposed through the device adapter
 * (package 27). Everything here is read-only; every case is offline.
 *
 * WHAT THIS SUITE PINS
 *  1. WIRING — `VP4_DESCRIPTOR.reader.readPresetStructure` exists, and the
 *     III/FM3/FM9 readers did NOT grow it (this package only adds VP4 wiring).
 *  2. STRUCTURE READ — the sent frame is the captured 18-byte GET; a
 *     documented SHAPE (synthetic 192-byte record, NOT a fabricated capture)
 *     decodes to the mapped reader view; an absent/malformed reply is a
 *     DispatchError, never a partial structure.
 *  3. READ ENVELOPE at model 0x14 — the request is byte-identical to the
 *     shared-core builder; write actions (0x01/0x02/0x1B/0x03) are refused by
 *     construction; a NON-EMPTY payload is refused as write-class (VP4 fn-1
 *     selects READ vs WRITE on `len`), so every frame this adapter emits has
 *     `len == 0`; the tc=0x1f structure register is NOT accepted by the
 *     envelope (the two paths cannot claim each other's frames).
 *  4. DEFINITION WALK — GATED, not a read: the AM4-shaped 0x7DC/0x7EB query
 *     carries a 4/8-byte payload that is write-class on VP4. The walk refuses
 *     model 0x14 BEFORE sending; the zero-payload block descriptor stays
 *     read-class. Replies stay GATED for VP4 and the status table says so.
 *  5. PRESET-DUMP READ framing (fn=0x03 → 0x77/0x78/0x79) — validated for
 *     model 0x14 through the shared reader. The dump BODY stays gated: there
 *     is no 0x14 preset-body profile, and `getProfile` refuses.
 *  6. NO WRITE PATH — the allowlist is unchanged, the read module never
 *     imports a write builder, and the gate list still names every
 *     unresolved item (VP4-F7 above all).
 */
import {
  VP4_DESCRIPTOR,
  FM3_DESCRIPTOR,
  FM9_DESCRIPTOR,
  AXEFX3_DESCRIPTOR,
  buildVp4ReadRequest,
  buildVp4DefinitionRequests,
  walkVp4Definitions,
  mapVp4StructureBlob,
  readVp4PresetStructure,
  VP4_READ_ACTIONS,
  VP4_READ_OPS,
  VP4_READ_GATES,
  VP4_DEFINITION_REGISTERS,
  VP4_DEFINITION_PARSERS,
} from '../../../src/devices/gen3/index.js';
import { VP4_CONFIG } from '../../../src/devices/gen3/configs/vp4.js';
import {
  buildVp4GetStructureBlob,
  isVp4StructureBlobReply,
  parseVp4StructureBlob,
  VP4_MODEL_ID,
  VP4_STRUCTURE_EFFECT_ID,
  VP4_STRUCTURE_PARAM_ID,
  TC_STRUCTURE_BLOB,
} from '../../../src/gen3/vp4/index.js';
import {
  buildAm4ReadFrame,
  parseAm4ReadFrame,
  AM4_READ_ACTION_LONG,
  AM4_READ_MODEL_AM4,
  VP4_READ_MODEL_VP4,
  Vp4WriteClassFrameError,
} from '../../../src/am4/readFrame.js';
import type { Am4ReadTransport } from '../../../src/am4/readFrame.js';
import {
  AM4_PARAM_COUNT_PID_HIGH,
  AM4_PARAM_DEFINITION_PID_HIGH,
  AM4_PARAM_LABEL_PID_HIGH,
  buildReadBlockDescriptor,
  buildReadParamDefinition,
  buildReadParamLabel,
  parseParamDefinition,
} from '../../../src/am4/definitionWalk.js';
import { buildRequestPresetDump } from '../../../src/gen3/axe-fx-iii/index.js';
import { getProfile, decodeGen3PresetDump } from '../../../src/devices/gen3/presetBody.js';
import { encode14 } from '../../../src/shared/septet16.js';
import { packValueChunked } from '../../../src/shared/packValue.js';
import { fractalChecksum } from '../../../src/shared/checksum.js';
import type { DispatchCtx } from '../../../src/core/protocol-generic/types.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[vp4/adapter-reads] ${msg}`);
}
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`[vp4/adapter-reads] ${what}: ${a} !== expected ${e}`);
}
function hex(bytes: readonly number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ── documented SHAPE helpers (synthetic, NOT a captured fixture) ──────
// The 192-byte record layout mirrors the byte offsets decoded from the two
// fw 4.03 captures (see `src/gen3/vp4/structureBlob.ts`). This repo carries no
// VP4 `.syx` fixture, so the record below is constructed in-test: it proves the
// parser/round-trip, not that a real unit answered.

function writeName(raw: Uint8Array, offset: number, name: string): void {
  for (let i = 0; i < name.length; i++) raw[offset + i] = name.charCodeAt(i) & 0x7f;
  raw[offset + name.length] = 0;
}
function writeU32LE(raw: Uint8Array, offset: number, value: number): void {
  raw[offset] = value & 0xff;
  raw[offset + 1] = (value >> 8) & 0xff;
  raw[offset + 2] = (value >> 16) & 0xff;
  raw[offset + 3] = (value >> 24) & 0xff;
}

/** A 192-byte structure record with the documented field offsets. */
function buildRawRecord(chain: readonly number[]): Uint8Array {
  assert(chain.length === 4, 'a 4-slot chain record needs 4 effect ids');
  const raw = new Uint8Array(192);
  raw[0] = 0x60; // status: after the first structural edit
  raw[4] = 0x01; // structural toggle (deliberately ignored by the parse)
  raw[8] = 1; // current scene, 0-based → display 2
  writeU32LE(raw, 12, 0x3f800000); // live telemetry float — must be EXCLUDED
  writeName(raw, 16, 'Y1: Virtual Pedalboard');
  writeName(raw, 48, 'Rhythm');
  writeName(raw, 80, 'Lead');
  writeName(raw, 112, 'Clean');
  writeName(raw, 144, 'Ambient');
  for (let i = 0; i < 4; i++) writeU32LE(raw, 176 + i * 4, chain[i]!);
  return raw;
}

/** Assemble a fn=0x01 reply frame around a raw payload. */
function replyFrame(eid: number, pid: number, action: number, payload: Uint8Array): number[] {
  const body = [
    0xf0, 0x00, 0x01, 0x74, VP4_MODEL_ID, 0x01,
    ...encode14(eid),
    ...encode14(pid),
    ...encode14(action),
    ...encode14(0),
    ...encode14(payload.length),
    ...Array.from(packValueChunked(payload)),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

/** A full 238-byte eid206 pid0 tc=0x1f structure reply. */
function buildStructureReply(chain: readonly number[]): number[] {
  const raw = buildRawRecord(chain);
  return replyFrame(VP4_STRUCTURE_EFFECT_ID, VP4_STRUCTURE_PARAM_ID, TC_STRUCTURE_BLOB, raw);
}

// ── a minimal connection bus (records sends, replays a script) ────────

interface Bus {
  ctx: DispatchCtx;
  sent: number[][];
}

/**
 * `script` maps an outbound frame to the inbound frames it triggers. Matching
 * `receiveSysExMatching` waiters are resolved as soon as an emitted frame
 * satisfies their predicate (the reader subscribes BEFORE sending, which is
 * exactly what this models).
 */
function makeBus(script?: (sent: readonly number[]) => number[][]): Bus {
  const sent: number[][] = [];
  const handlers = new Set<(b: number[]) => void>();
  const waiters: Array<{ predicate: (b: number[]) => boolean; resolve: (b: number[]) => void }> = [];
  const emit = (frame: number[]): void => {
    for (const h of [...handlers]) h([...frame]);
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i]!;
      if (w.predicate(frame)) {
        waiters.splice(i, 1);
        w.resolve([...frame]);
      }
    }
  };
  const conn = {
    send: (bytes: number[]) => {
      const copy = [...bytes];
      sent.push(copy);
      for (const frame of script?.(copy) ?? []) emit(frame);
    },
    receiveSysEx: (timeoutMs = 50) =>
      new Promise<number[]>((_resolve, reject) => {
        setTimeout(() => reject(new Error(`no reply within ${timeoutMs}ms`)), 0);
      }),
    receiveSysExMatching: (predicate: (b: number[]) => boolean, timeoutMs = 50) =>
      new Promise<number[]>((resolve, reject) => {
        waiters.push({ predicate, resolve });
        setTimeout(() => {
          const idx = waiters.findIndex((w) => w.resolve === resolve);
          if (idx >= 0) {
            waiters.splice(idx, 1);
            reject(new Error(`no matching reply within ${timeoutMs}ms`));
          }
        }, timeoutMs);
      }),
    onMessage: (handler: (bytes: number[]) => void) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    hasInput: true,
    close: () => {},
  };
  return { ctx: { conn, descriptor: VP4_DESCRIPTOR } as unknown as DispatchCtx, sent };
}

// ── the walk transport (request/response, no socket) ─────────────────

function makeWalkTransport(): { transport: Am4ReadTransport; sent: number[][] } {
  const sent: number[][] = [];
  const transport: Am4ReadTransport = {
    request: async (query: Uint8Array) => {
      const frame = Array.from(query);
      sent.push(frame);
      const parsed = parseAm4ReadFrame(frame);
      assert(parsed !== null, 'the walk sent a frame its own envelope cannot parse as a read');
      const { pidLow, pidHigh } = parsed!;
      if (pidHigh === AM4_PARAM_COUNT_PID_HIGH) {
        const payload = new Uint8Array(54);
        new DataView(payload.buffer).setUint16(2, 2, true); // the block holds 2 params
        return Uint8Array.from(replyFrame(pidLow, pidHigh, AM4_READ_ACTION_LONG, payload));
      }
      if (pidHigh === AM4_PARAM_DEFINITION_PID_HIGH) {
        const payload = new Uint8Array(40);
        const dv = new DataView(payload.buffer);
        dv.setUint16(4, 0x0a, true); // tcHi
        dv.setUint16(6, 0x00, true); // tcLo → tc 0xa0 (typecode class 10 = label-capable)
        dv.setFloat32(0x0c, 0, true); // min
        dv.setFloat32(0x10, 2, true); // max → three label ordinals (0..2)
        dv.setFloat32(0x18, 0, true); // def
        dv.setFloat32(0x1c, 0, true); // step
        dv.setUint32(0x20, 3, true); // hasStrings
        return Uint8Array.from(replyFrame(pidLow, pidHigh, AM4_READ_ACTION_LONG, payload));
      }
      if (pidHigh === AM4_PARAM_LABEL_PID_HIGH) {
        const payload = new Uint8Array(40);
        const label = 'Off';
        for (let i = 0; i < label.length; i++) payload[8 + i] = label.charCodeAt(i);
        return Uint8Array.from(replyFrame(pidLow, pidHigh, AM4_READ_ACTION_LONG, payload));
      }
      return null;
    },
  };
  return { transport, sent };
}

// ── cases ────────────────────────────────────────────────────────────

const cases: Array<() => Promise<void> | void> = [];

// 1. Wiring: VP4 exposes the structure read; the other gen-3 devices do not.
cases.push(() => {
  assert(typeof VP4_DESCRIPTOR.reader.readPresetStructure === 'function', 'VP4 reader must expose readPresetStructure');
  for (const [name, d] of [
    ['AXEFX3', AXEFX3_DESCRIPTOR],
    ['FM3', FM3_DESCRIPTOR],
    ['FM9', FM9_DESCRIPTOR],
  ] as const) {
    assert(
      !('readPresetStructure' in d.reader),
      `${name} reader grew readPresetStructure — this package must only add VP4 read wiring`,
    );
  }
  assert(VP4_DESCRIPTOR.id === 'vp4', 'VP4 descriptor id drifted');
  assert(VP4_DESCRIPTOR.capabilities.support_tier === 'community-beta', 'VP4 must stay community-beta');
  // Additive-only proof: the three sibling readers keep EXACTLY the surface
  // they had before this package, and VP4's differs by the one new method.
  const baseSurface = [
    'checkOverwriteTarget',
    'dumpActivePresetBinary',
    'dumpStoredPresetBinary',
    'getParam',
    'getParams',
    'getPreset',
  ];
  eq(Object.keys(AXEFX3_DESCRIPTOR.reader).sort(), baseSurface, 'III reader surface unchanged');
  eq(Object.keys(FM3_DESCRIPTOR.reader).sort(), baseSurface, 'FM3 reader surface unchanged');
  eq(Object.keys(FM9_DESCRIPTOR.reader).sort(), baseSurface, 'FM9 reader surface unchanged');
  eq(Object.keys(VP4_DESCRIPTOR.reader).sort(), [...baseSurface, 'readPresetStructure'].sort(), 'VP4 reader = the shared surface + the one read');
});

// 2. The structure read sends exactly the captured 18-byte GET.
cases.push(async () => {
  const bus = makeBus(() => [buildStructureReply([70, 118, 90, 0])]);
  await VP4_DESCRIPTOR.reader.readPresetStructure!(bus.ctx);
  eq(bus.sent.length, 1, 'exactly one frame on the wire');
  eq(hex(bus.sent[0]!), 'f000017414014e0100001f000000000040f7', 'structure GET bytes');
  eq(bus.sent[0], buildVp4GetStructureBlob(), 'structure GET == shared-core builder');
});

// 3. The documented SHAPE decodes to the mapped reader view.
cases.push(async () => {
  const chain = [70, 118, 90, 0];
  const bus = makeBus(() => [buildStructureReply(chain)]);
  const view = await VP4_DESCRIPTOR.reader.readPresetStructure!(bus.ctx);
  eq(view.preset_name, 'Y1: Virtual Pedalboard', 'preset name');
  eq([...view.scene_names], ['Rhythm', 'Lead', 'Clean', 'Ambient'], 'scene names');
  eq(view.current_scene, 2, 'current scene is 1-based for display');
  eq(view.current_scene_wire, 1, 'current scene wire value is 0-based');
  eq(view.status_flag, 0x60, 'status flag is surfaced raw');
  eq(view.register, { effect_id: 206, param_id: 0, typecode: 0x1f }, 'register identity');
  eq(view.chain[3], null, 'effectId 0 is an empty slot');
  eq(view.chain[0]!.effect_id, 70, 'slot 1 effect id');
  // The structure blob names a slot from the shared gen-3 block table WITHOUT
  // the "(instance)" suffix the dump decoder adds: firstId 70 = "Delay", so a
  // first-instance id reads "Delay" here and "Delay 1" from effectName().
  eq(view.chain[0]!.name, 'Delay', 'slot 1 name comes from the shared gen-3 block table');
  eq(view.chain[1]!.name, 'Drive', 'slot 2 name');
});

// 4. The view carries the caveats (beta, no in-repo capture, F7 open, raw status).
cases.push(async () => {
  const bus = makeBus(() => [buildStructureReply([70, 0, 0, 0])]);
  const view = await VP4_DESCRIPTOR.reader.readPresetStructure!(bus.ctx);
  const text = view.read_warnings.join(' ');
  assert(/community beta/i.test(text), 'warnings must say the server-issued read is community beta');
  assert(/no VP4 \.syx fixture/i.test(text), 'warnings must say there is no in-repo VP4 capture');
  assert(/VP4-F7/.test(text), 'warnings must keep the VP4-F7 bit-order gate visible');
  assert(/status_flag is surfaced RAW/i.test(text), 'warnings must say the status word is raw');
  assert(!/calibrat(ed|ion) to/i.test(text), 'warnings must not claim a calibration');
});

// 5. No reply → DispatchError('no_ack'), never a partial structure.
cases.push(async () => {
  const bus = makeBus();
  let err: unknown;
  try {
    await VP4_DESCRIPTOR.reader.readPresetStructure!(bus.ctx);
  } catch (e) {
    err = e;
  }
  assert(err !== undefined, 'an absent reply must throw');
  eq((err as { code?: string }).code, 'no_ack', 'error code');
  const msg = err instanceof Error ? err.message : String(err);
  assert(/eid206 pid0 tc=0x1f/.test(msg), `error must name the register: ${msg}`);
  assert(/reconnect_midi/.test(msg), `error must offer the recovery hint: ${msg}`);
});

// 6. A malformed reply (bad checksum) is refused by the parser.
cases.push(async () => {
  const bad = buildStructureReply([70, 118, 90, 94]);
  bad[bad.length - 2] = (bad[bad.length - 2]! + 1) & 0x7f;
  const bus = makeBus(() => [bad]);
  let err: unknown;
  try {
    await VP4_DESCRIPTOR.reader.readPresetStructure!(bus.ctx);
  } catch (e) {
    err = e;
  }
  assert(err !== undefined, 'a bad-checksum reply must throw');
  eq((err as { code?: string }).code, 'no_ack', 'malformed reply error code');
  assert(/did not parse/.test(err instanceof Error ? err.message : ''), 'error must say the reply did not parse');
});

// 7. The reply predicate selects the register; the envelope does not own tc=0x1f.
cases.push(() => {
  const reply = buildStructureReply([70, 118, 90, 94]);
  assert(isVp4StructureBlobReply(reply), 'predicate must accept the structure reply');
  const otherModel = [...reply];
  otherModel[4] = AM4_READ_MODEL_AM4; // AM4 model byte, same register
  assert(!isVp4StructureBlobReply(otherModel), 'predicate must reject a non-VP4 model byte');
  const otherTc = [...reply];
  otherTc[10] = 0x0d;
  assert(!isVp4StructureBlobReply(otherTc), 'predicate must reject a different typecode');
  eq(parseAm4ReadFrame(reply), null, 'the fn-0x01 read envelope must NOT decode the tc=0x1f register');
  // And the structure parser is the one that owns it.
  eq(parseVp4StructureBlob(reply).chain[0]!.effectId, 70, 'structure parser owns the register');
});

// 8. Read envelope at model 0x14 == the shared-core builder, byte for byte.
cases.push(() => {
  const viaAdapter = buildVp4ReadRequest({
    effectId: 12,
    paramId: AM4_PARAM_COUNT_PID_HIGH,
    typecode: AM4_READ_ACTION_LONG,
  });
  const viaShared = buildAm4ReadFrame(VP4_READ_MODEL_VP4, 12, AM4_PARAM_COUNT_PID_HIGH, AM4_READ_ACTION_LONG);
  eq(viaAdapter, viaShared, 'adapter request == shared envelope at model 0x14');
  eq(viaAdapter[4], VP4_MODEL_ID, 'model byte is 0x14');
  eq(viaAdapter[5], 0x01, 'fn byte is 0x01');
  eq([viaAdapter[10], viaAdapter[11]], [0x0d, 0x00], 'action is the 14-bit 0x0D long read');
  const decoded = parseAm4ReadFrame(Array.from(viaAdapter));
  assert(decoded !== null, 'the envelope parses its own request as a read');
  eq(decoded!.payload.length, 0, 'a descriptor GET carries no payload');
});

// 9. The envelope cannot build a VP4 write (0x01/0x02/0x1B/0x03 all refuse).
cases.push(() => {
  for (const writeTc of [0x01, 0x02, 0x1b, 0x03, 0x26]) {
    let threw = false;
    try {
      buildVp4ReadRequest({ effectId: 12, paramId: 3, typecode: writeTc });
    } catch {
      threw = true;
    }
    assert(threw, `typecode 0x${writeTc.toString(16)} must be refused by the read envelope`);
  }
  eq([...VP4_READ_ACTIONS].sort((a, b) => a - b), [0x0d, 0x12], 'the envelope can only build the two read actions');
});

// 10. M1 — the definition/label requests are WRITE-class on VP4 and are refused.
//     The AM4 plane keeps them (its discriminator is the action byte, not len).
cases.push(() => {
  const req = buildVp4DefinitionRequests();
  // The zero-payload block descriptor is the VP4 read branch (len == 0) and stays buildable.
  eq(req.blockDescriptor(3), buildReadBlockDescriptor(3, VP4_READ_MODEL_VP4), 'block-descriptor request');
  const descriptor = req.blockDescriptor(3);
  eq([descriptor[14], descriptor[15]], [0, 0], 'block descriptor is a len == 0 GET');
  // The 4/8-byte query payload lands in the VP4 `len` field (write branch) — refused.
  for (const [label, build] of [
    ['paramDefinition', () => req.paramDefinition(3, 1)],
    ['paramLabel', () => req.paramLabel(3, 1, 0)],
    ['buildVp4ReadRequest(payload)', () => buildVp4ReadRequest({ effectId: 12, paramId: 3, typecode: 0x0d, payload: Uint8Array.of(0, 0, 0, 0) })],
    ['buildReadParamDefinition(0x14)', () => buildReadParamDefinition(3, 1, VP4_READ_MODEL_VP4)],
    ['buildReadParamLabel(0x14)', () => buildReadParamLabel(3, 1, 0, VP4_READ_MODEL_VP4)],
  ] as const) {
    let err: unknown;
    try {
      build();
    } catch (e) {
      err = e;
    }
    assert(err instanceof Vp4WriteClassFrameError, `${label} must throw Vp4WriteClassFrameError`);
    assert(/WRITE/.test((err as Error).message), `${label}: the refusal must state the write class`);
  }
  eq(VP4_DEFINITION_REGISTERS, { blockDescriptor: 0x07dd, paramDefinition: 0x7dc, paramLabel: 0x7eb }, 'pseudo-registers');
  // The AM4 definition fetch is unchanged: a non-empty payload is a READ there.
  const am4Def = buildReadParamDefinition(3, 1, AM4_READ_MODEL_AM4);
  const decodedAm4 = parseAm4ReadFrame(am4Def);
  assert(decodedAm4 !== null, 'the AM4 definition request still parses as a read');
  eq(decodedAm4!.payload.length, 4, 'the AM4 query payload is carried (len == 4 on the AM4 plane)');
});

// 10b. Every frame the VP4 read surface can emit is the len == 0 read branch.
cases.push(() => {
  const frames: Array<[string, readonly number[]]> = [
    ['buildVp4ReadRequest', buildVp4ReadRequest({ effectId: 12, paramId: AM4_PARAM_COUNT_PID_HIGH, typecode: 0x0d })],
    ['structure GET', buildVp4GetStructureBlob()],
    ['block descriptor', buildVp4DefinitionRequests().blockDescriptor(3)],
  ];
  for (const [label, frame] of frames) {
    eq([frame[14], frame[15]], [0, 0], `${label}: the VP4 14-bit len tag must be 0`);
  }
});

// 10c. M1b — a model-0x14 reply with len != 0 is a write echo, never a read reply.
cases.push(() => {
  // Take a valid AM4 4-byte-payload read, retarget it to 0x14 and re-checksum:
  // that is exactly the frame class the old walk could mint/accept.
  const am4 = buildAm4ReadFrame(AM4_READ_MODEL_AM4, 3, AM4_PARAM_DEFINITION_PID_HIGH, AM4_READ_ACTION_LONG, Uint8Array.of(1, 0, 0, 0));
  const echo = [...am4];
  echo[4] = VP4_READ_MODEL_VP4;
  echo[echo.length - 2] = fractalChecksum(echo.slice(0, echo.length - 2));
  eq(parseAm4ReadFrame(echo), null, 'a 0x14 reply with len != 0 must be rejected as a read reply');
  assert(parseAm4ReadFrame(am4) !== null, 'the same AM4 reply stays a valid read');
});

// 11. M1 — the VP4 walk refuses BEFORE sending (no frame, no write-class request).
cases.push(async () => {
  const { transport, sent } = makeWalkTransport();
  let err: unknown;
  try {
    await walkVp4Definitions(transport, { blocks: [12] });
  } catch (e) {
    err = e;
  }
  assert(err instanceof Vp4WriteClassFrameError, 'the VP4 walk must refuse with the write-class error');
  eq(sent.length, 0, 'the walk must refuse before a single frame is sent');
  eq(VP4_READ_OPS['definition-walk'].reply, 'gated', 'the walk reply decode is GATED for VP4');
  eq(VP4_READ_OPS['definition-walk'].request, 'gated', 'the walk REQUEST is gated too (write-class payload)');
});

// 12. The walk pins the refusal (a caller-supplied model cannot re-point it) and
//     the parsers stay shared with the AM4 path.
cases.push(async () => {
  const { transport, sent } = makeWalkTransport();
  let err: unknown;
  try {
    await walkVp4Definitions(transport, { blocks: [4], model: 0x10 } as never);
  } catch (e) {
    err = e;
  }
  assert(err instanceof Vp4WriteClassFrameError, 'the adapter still refuses when a caller supplies another model');
  eq(sent.length, 0, 'the adapter refusal is before the wire');
  eq(VP4_DEFINITION_PARSERS.paramDefinition, parseParamDefinition, 'parsers are the shared ones');
});

// 13. Stored-preset dump READ framing is live on VP4 (fn=0x03 → 0x77/0x78/0x79).
cases.push(async () => {
  const location = 6;
  const request = buildRequestPresetDump(location, VP4_MODEL_ID);
  const head = [0xf0, 0x00, 0x01, 0x74, VP4_MODEL_ID, 0x77, 0, 0, 0, 0, 0, 0, 0];
  head.push(fractalChecksum(head), 0xf7);
  const body = [...[0xf0, 0x00, 0x01, 0x74, VP4_MODEL_ID, 0x78], 1, 2, 3];
  body.push(fractalChecksum(body), 0xf7);
  const tail = [...[0xf0, 0x00, 0x01, 0x74, VP4_MODEL_ID, 0x79], 0];
  tail.push(fractalChecksum(tail), 0xf7);
  const bus = makeBus((sent) => (hex(sent) === hex(request) ? [head, body, tail] : []));
  const dump = await VP4_DESCRIPTOR.reader.dumpStoredPresetBinary!(location, bus.ctx);
  eq(hex(bus.sent[0]!), hex(request), 'the dump request is the model-0x14 fn=0x03 frame');
  eq(bus.sent[0]![4], VP4_MODEL_ID, 'dump request model byte');
  eq(bus.sent[0]![5], 0x03, 'dump request function');
  eq(dump.format, 'fractal-gen3-stored-preset-dump', 'dump format');
  eq(dump.source, `stored preset location ${location}`, 'dump source names the location');
  eq(dump.frame_count, 3, 'head + one body + tail were collected');
  eq(dump.byte_length, head.length + body.length + tail.length, 'byte length is the concatenation');
});

// 14. The dump BODY stays gated: no 0x14 preset-body profile exists.
cases.push(() => {
  let err: unknown;
  try {
    getProfile(VP4_MODEL_ID);
  } catch (e) {
    err = e;
  }
  assert(err !== undefined, 'getProfile(0x14) must refuse');
  assert(/no preset-body calibration for model 0x14/.test(err instanceof Error ? err.message : ''), 'refusal must name the missing 0x14 body layout');
  let decodeErr: unknown;
  try {
    decodeGen3PresetDump(new Uint8Array(64), VP4_MODEL_ID);
  } catch (e) {
    decodeErr = e;
  }
  assert(decodeErr !== undefined, 'decodeGen3PresetDump(bytes, 0x14) must refuse, not guess a layout');
});

// 15. Writes stay gated and the read module cannot reach a write builder.
cases.push(() => {
  eq(VP4_CONFIG.writes_gated, true, 'VP4 writes stay gated');
  eq([...(VP4_CONFIG.write_allowlist ?? [])], ['set_param', 'set_params', 'set_bypass', 'save_preset'], 'write allowlist unchanged');
  const here = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(join(here, '..', '..', '..', 'src', 'devices', 'gen3', 'vp4Reads.ts'), 'utf8');
  for (const forbidden of ['buildVp4SetParam', 'buildVp4SetBypass', 'buildVp4Save', 'buildSetParameter', 'buildStorePreset', "am4/setParam"]) {
    assert(!source.includes(forbidden), `the VP4 read module must not reference a write builder: ${forbidden}`);
  }
  assert(source.includes("from '../../am4/readFrame.js'"), 'the read envelope import is explicit');
  assert(source.includes("from '../../am4/definitionWalk.js'"), 'the definition walk import is explicit');
});

// 16. The status table + gate list stay explicit (nothing promoted silently).
cases.push(() => {
  eq(VP4_READ_OPS['structure-blob'].request, 'validated', 'structure-blob request is validated');
  eq(VP4_READ_OPS['structure-blob'].reply, 'capture-decoded', 'structure-blob reply is capture-decoded');
  eq(VP4_READ_OPS['read-envelope'].reply, 'gated', 'read-envelope reply is gated');
  eq(VP4_READ_OPS['read-envelope'].request, 'validated', 'read-envelope request is validated');
  eq(VP4_READ_OPS['definition-walk'].reply, 'gated', 'definition-walk reply is gated');
  eq(VP4_READ_OPS['definition-walk'].request, 'gated', 'definition-walk request is gated (write-class payload)');
  const gates = VP4_READ_GATES.join(' ');
  for (const required of ['VP4-F7', 'WRITES', 'PRESET BODY', 'DISCRETE SET', 'TELEMETRY', 'CAB/IR', 'FIRMWARE IMAGE', 'DEFINITION-WALK REPLIES']) {
    assert(gates.includes(required), `the gate list must keep "${required}"`);
  }
  // The truly-missing list must not be promoted into this surface.
  for (const id of ['set_block', 'switch_scene', 'switch_preset', 'rename'] as const) {
    assert(
      (VP4_CONFIG.write_allowlist ?? []).includes('set_param') && !(VP4_CONFIG.write_allowlist ?? []).includes(id),
      `${id} must stay gated on VP4`,
    );
  }
});

// 17. The mapped view is a pure function of the decoded blob.
cases.push(() => {
  const blob = parseVp4StructureBlob(buildStructureReply([70, 118, 90, 94]));
  const view = mapVp4StructureBlob(blob);
  eq(view.chain.map((s) => s?.effect_id ?? null), [70, 118, 90, 94], 'chain mapping');
  eq(view.preset_name, blob.presetName, 'name mapping');
  eq(view.current_scene, blob.currentSceneDisplay, 'scene mapping');
  // No parameter VALUE and no calibration field may appear on the view.
  const keys = Object.keys(view).sort();
  eq(keys, ['chain', 'current_scene', 'current_scene_wire', 'preset_name', 'read_warnings', 'register', 'scene_names', 'status_flag'], 'view surface is structure-only');
});

export const VP4_ADAPTER_READS_CASE_COUNT = cases.length;

export async function runVp4AdapterReadTests(): Promise<void> {
  const failed: string[] = [];
  for (const run of cases) {
    try {
      await run();
    } catch (err) {
      failed.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (failed.length > 0) throw new Error(failed.join('\n'));
  console.log(
    `  vp4/adapter-reads: ${cases.length} cases PASS (structure-blob read + fn-0x01 read envelope + definition walk at model 0x14 + dump framing; writes/base codec untouched)`,
  );
}
