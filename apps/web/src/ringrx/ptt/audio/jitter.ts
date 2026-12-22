/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The jitter buffer of one transmission: frames come in arrival order; they leave in seq order.
 * A missing frame is waited for while later ones hold at most `depth` frames; then it is given up
 * (the decoder fills the gap). A frame older than one already given out is dropped.
 */

export interface Out {
    seq: number;
    payload: Uint8Array | null; // null: lost
}

export class Jitter {
    private next = 0;
    private held = new Map<number, Uint8Array>();
    private started = false;

    public constructor(private readonly depth = 3) {}

    /** Adds a frame and gives what can now be played, in order. */
    public push(seq: number, payload: Uint8Array): Out[] {
        if (!this.started) {
            this.started = true;
            this.next = seq; // a replay may not start at 0; live audio does
        }
        if (seq < this.next || this.held.has(seq)) return [];
        this.held.set(seq, payload);
        return this.drain(false);
    }

    /** The transmission ended: everything held goes, gaps given up. */
    public flush(): Out[] {
        return this.drain(true);
    }

    private drain(all: boolean): Out[] {
        const out: Out[] = [];
        for (;;) {
            const p = this.held.get(this.next);
            if (p) {
                this.held.delete(this.next);
                out.push({ seq: this.next++, payload: p });
                continue;
            }
            if (this.held.size === 0) break;
            if (!all && this.held.size < this.depth) break;
            out.push({ seq: this.next++, payload: null });
        }
        return out;
    }
}
