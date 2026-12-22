/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Length framing on streams (SPEC §2.1, §2.2): control messages with a uint32 length on the
 * control stream; audio frames with a uint16 length on a replay stream. No imports.
 */

export const CONTROL_MIN = 2;
export const CONTROL_MAX = 65536;

export class FramingError extends Error {}

/** One control message (JSON text) with its uint32 big-endian length. */
export function frameControl(json: string): Uint8Array {
    const body = new TextEncoder().encode(json);
    if (body.length < CONTROL_MIN || body.length > CONTROL_MAX) throw new FramingError("control message size");
    const out = new Uint8Array(4 + body.length);
    new DataView(out.buffer).setUint32(0, body.length);
    out.set(body, 4);
    return out;
}

/**
 * Splits a byte stream into length-prefixed records. Feed it chunks as they come; it calls back
 * with each whole record. width is 4 (control) or 2 (replay).
 */
export class Deframer {
    private buf = new Uint8Array(0);

    public constructor(
        private readonly width: 2 | 4,
        private readonly onRecord: (record: Uint8Array) => void,
    ) {}

    public push(chunk: Uint8Array): void {
        const joined = new Uint8Array(this.buf.length + chunk.length);
        joined.set(this.buf);
        joined.set(chunk, this.buf.length);
        let at = 0;
        const view = new DataView(joined.buffer);
        while (joined.length - at >= this.width) {
            const length = this.width === 4 ? view.getUint32(at) : view.getUint16(at);
            if (this.width === 4 && (length < CONTROL_MIN || length > CONTROL_MAX)) {
                throw new FramingError("control message size");
            }
            if (joined.length - at - this.width < length) break;
            this.onRecord(joined.slice(at + this.width, at + this.width + length));
            at += this.width + length;
        }
        this.buf = joined.slice(at);
    }

    /** Bytes waiting for the rest of a record (0 at a clean end of stream). */
    public get pending(): number {
        return this.buf.length;
    }
}

/** Decodes a control record to its JSON text. */
export function controlText(record: Uint8Array): string {
    return new TextDecoder("utf-8", { fatal: true }).decode(record);
}
