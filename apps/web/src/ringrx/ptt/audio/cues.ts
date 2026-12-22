/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Short tones, as radios give: the floor is yours, it is busy, it was taken away, time is nearly
 * up. Made with oscillators, so there are no sound files to ship.
 */

export type Cue = "granted" | "busy" | "refused" | "revoked" | "warn";

const TONES: Record<Cue, [freq: number, ms: number][]> = {
    granted: [[880, 60]],
    busy: [
        [440, 120],
        [0, 60],
        [440, 120],
    ],
    refused: [[330, 200]],
    revoked: [
        [660, 80],
        [440, 160],
    ],
    warn: [
        [990, 50],
        [0, 50],
        [990, 50],
    ],
};

export function playCue(ctx: AudioContext, out: AudioNode, cue: Cue): void {
    let at = ctx.currentTime + 0.01;
    for (const [freq, ms] of TONES[cue]) {
        const s = ms / 1000;
        if (freq > 0) {
            const osc = ctx.createOscillator();
            const env = ctx.createGain();
            osc.frequency.value = freq;
            env.gain.setValueAtTime(0, at);
            env.gain.linearRampToValueAtTime(0.15, at + 0.005);
            env.gain.setValueAtTime(0.15, at + s - 0.01);
            env.gain.linearRampToValueAtTime(0, at + s);
            osc.connect(env).connect(out);
            osc.start(at);
            osc.stop(at + s);
        }
        at += s;
    }
}
