/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Audio frames (SPEC §4): UP (client → server) and DOWN (server → client). No imports, as every
 * file of protocol/: another client can take the folder as it is. The reference is the Go codec
 * (ringrx_matrix_services ptt-server/proto/go/pttproto/frames.go); both are checked against the
 * same traces (testdata/).
 */

export const TYPE_UP = 0x01;
export const TYPE_DOWN = 0x02;

export const FLAG_START = 0x01; // UP only
export const FLAG_END = 0x02;
export const FLAG_FEC = 0x04;
export const FLAG_VOICE = 0x08;
export const FLAG_VAD_CLOSED = 0x10; // UP only, with END
export const FLAG_REPLAY = 0x20; // DOWN only
export const FLAG_CUT = 0x40; // DOWN only, with END

const UP_FLAGS = FLAG_START | FLAG_END | FLAG_FEC | FLAG_VOICE | FLAG_VAD_CLOSED;
const DOWN_FLAGS = FLAG_END | FLAG_FEC | FLAG_VOICE | FLAG_REPLAY | FLAG_CUT;

export const TARGET_SELECTED = 0;
export const TARGET_FIRST = 1;
export const TARGET_LAST = 30;
export const TARGET_LOOPBACK = 31;

/** The largest frame on any transport (SPEC §4.3). */
export const MAX_FRAME = 1200;

/** Flag names in bit order, as the traces write them. */
export const FLAG_NAMES: ReadonlyArray<[number, string]> = [
    [FLAG_START, "START"],
    [FLAG_END, "END"],
    [FLAG_FEC, "FEC"],
    [FLAG_VOICE, "VOICE"],
    [FLAG_VAD_CLOSED, "VAD_CLOSED"],
    [FLAG_REPLAY, "REPLAY"],
    [FLAG_CUT, "CUT"],
];

export interface Up {
    target: number;
    press: number;
    seq: number;
    flags: number;
    payload: Uint8Array; // one Opus packet
}

export interface Down {
    tx: number;
    seq: number;
    flags: number;
    payload: Uint8Array;
}

export class FrameError extends Error {}

function validateUp(u: Up): void {
    if (!Number.isInteger(u.target) || u.target < 0 || u.target > TARGET_LOOPBACK)
        throw new FrameError("target out of range");
    if (u.flags & ~UP_FLAGS & 0xff || u.flags > 0xff) throw new FrameError("invalid flags");
    if ((u.seq === 0) !== ((u.flags & FLAG_START) !== 0))
        throw new FrameError("START must be set exactly when seq is 0");
    if (u.flags & FLAG_VAD_CLOSED && !(u.flags & FLAG_END)) throw new FrameError("VAD_CLOSED without END");
    if (u.payload.length === 0 && !(u.flags & FLAG_END)) throw new FrameError("empty payload without END");
}

function validateDown(d: Down): void {
    if (d.flags & ~DOWN_FLAGS & 0xff || d.flags > 0xff) throw new FrameError("invalid flags");
    if (d.flags & FLAG_CUT && !(d.flags & FLAG_END)) throw new FrameError("CUT without END");
    if (d.tx === 0) throw new FrameError("tx must be >= 1");
    if (d.payload.length === 0 && !(d.flags & FLAG_END)) throw new FrameError("empty payload without END");
}

/** An unsigned LEB128 varint of a 32-bit value, as Go's binary.AppendUvarint. */
function putUvarint(out: number[], value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new FrameError("varint out of range");
    let v = value;
    while (v >= 0x80) {
        out.push((v % 0x80) | 0x80);
        v = Math.floor(v / 0x80);
    }
    out.push(v);
}

/** Reads a minimal uvarint that fits in 32 bits; gives the value and the next offset. */
function readUvarint(b: Uint8Array, at: number): [number, number] {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < 5; i++) {
        if (at + i >= b.length) throw new FrameError("bad varint");
        const byte = b[at + i];
        value += (byte & 0x7f) * scale;
        if (!(byte & 0x80)) {
            // Minimal: no trailing zero byte (except the value 0 itself).
            if (i > 0 && byte === 0) throw new FrameError("bad varint");
            if (value > 0xffffffff) throw new FrameError("bad varint");
            return [value, at + i + 1];
        }
        scale *= 0x80;
    }
    throw new FrameError("bad varint");
}

function finish(head: number[], payload: Uint8Array): Uint8Array {
    const out = new Uint8Array(head.length + payload.length);
    out.set(head);
    out.set(payload, head.length);
    if (out.length > MAX_FRAME) throw new FrameError("frame larger than MAX_FRAME");
    return out;
}

export function encodeUp(u: Up): Uint8Array {
    validateUp(u);
    const head = [TYPE_UP, u.target];
    putUvarint(head, u.press);
    putUvarint(head, u.seq);
    head.push(u.flags);
    return finish(head, u.payload);
}

export function encodeDown(d: Down): Uint8Array {
    validateDown(d);
    const head = [TYPE_DOWN];
    putUvarint(head, d.tx);
    putUvarint(head, d.seq);
    head.push(d.flags);
    return finish(head, d.payload);
}

/** Decodes an UP frame. The payload is a view of b. */
export function decodeUp(b: Uint8Array): Up {
    if (b.length > MAX_FRAME) throw new FrameError("frame larger than MAX_FRAME");
    if (b.length < 2) throw new FrameError("frame too short");
    if (b[0] !== TYPE_UP) throw new FrameError("wrong frame type");
    const [press, a] = readUvarint(b, 2);
    const [seq, c] = readUvarint(b, a);
    if (c >= b.length) throw new FrameError("frame too short");
    const u = { target: b[1], press, seq, flags: b[c], payload: b.subarray(c + 1) };
    validateUp(u);
    return u;
}

/** Decodes a DOWN frame. The payload is a view of b. */
export function decodeDown(b: Uint8Array): Down {
    if (b.length > MAX_FRAME) throw new FrameError("frame larger than MAX_FRAME");
    if (b.length < 1) throw new FrameError("frame too short");
    if (b[0] !== TYPE_DOWN) throw new FrameError("wrong frame type");
    const [tx, a] = readUvarint(b, 1);
    const [seq, c] = readUvarint(b, a);
    if (c >= b.length) throw new FrameError("frame too short");
    const d = { tx, seq, flags: b[c], payload: b.subarray(c + 1) };
    validateDown(d);
    return d;
}

export function flagList(flags: number): string[] {
    return FLAG_NAMES.filter(([bit]) => flags & bit).map(([, name]) => name);
}

export function flagBits(names: string[]): number {
    let bits = 0;
    for (const name of names) {
        const found = FLAG_NAMES.find(([, n]) => n === name);
        if (!found) throw new FrameError(`unknown flag ${name}`);
        bits |= found[0];
    }
    return bits;
}
