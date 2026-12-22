/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { describe, expect, it } from "vitest";

import { Jitter } from "./jitter";
import { Vad } from "./vad";

const frame = (amplitude: number, noise = 0): Float32Array => {
    const f = new Float32Array(960);
    for (let i = 0; i < f.length; i++)
        f[i] = amplitude * Math.sin((2 * Math.PI * 300 * i) / 48000) + noise * (Math.random() - 0.5);
    return f;
};
const p = (n: number): Uint8Array => new Uint8Array([n]);

describe("the jitter buffer", () => {
    it("gives frames in order, waiting a little for a late one", () => {
        const j = new Jitter(3);
        expect(j.push(0, p(0)).map((o) => o.seq)).toEqual([0]);
        expect(j.push(2, p(2))).toEqual([]);
        expect(j.push(1, p(1)).map((o) => o.seq)).toEqual([1, 2]);
        expect(j.push(1, p(1))).toEqual([]); // again: dropped
    });

    it("gives up a lost frame once later ones fill the depth", () => {
        const j = new Jitter(2);
        j.push(0, p(0));
        expect(j.push(2, p(2))).toEqual([]);
        expect(j.push(3, p(3))).toEqual([
            { seq: 1, payload: null },
            { seq: 2, payload: p(2) },
            { seq: 3, payload: p(3) },
        ]);
        expect(j.push(1, p(1))).toEqual([]); // too late
    });

    it("starts where a replay starts, and flushes at the end", () => {
        const j = new Jitter(5);
        expect(j.push(40, p(40)).map((o) => o.seq)).toEqual([40]);
        j.push(42, p(42));
        expect(j.flush()).toEqual([
            { seq: 41, payload: null },
            { seq: 42, payload: p(42) },
        ]);
    });
});

describe("the VAD", () => {
    it("hears speech over a quiet room, keeps the ends of words, and closes after the tail", () => {
        const vad = new Vad({ hangoverFrames: 4, silenceTailMs: 200 });
        for (let i = 0; i < 50; i++) expect(vad.push(frame(0.001, 0.0005))).toBe(false);
        expect(vad.push(frame(0.3))).toBe(true);
        expect(vad.shouldClose()).toBe(false);
        const after = Array.from({ length: 6 }, () => vad.push(frame(0.001)));
        expect(after).toEqual([true, true, true, true, false, false]);
        for (let i = 0; i < 9; i++) vad.push(frame(0.001));
        expect(vad.shouldClose()).toBe(true);
    });

    it("closes a press with no speech at all", () => {
        const vad = new Vad({ noSpeechMs: 400 });
        for (let i = 0; i < 19; i++) vad.push(frame(0));
        expect(vad.shouldClose()).toBe(false);
        vad.push(frame(0));
        expect(vad.shouldClose()).toBe(true);
    });

    it("follows a noisy room, so its hum is not speech", () => {
        const vad = new Vad();
        const hum = (): Float32Array => frame(0.02); // about -37 dBFS, steady
        let voiced = 0;
        for (let i = 0; i < 600; i++) voiced += vad.push(hum()) ? 1 : 0;
        expect(voiced).toBeLessThan(600); // about 9 s to learn a hum 23 dB over silence
        // After it settles, the hum is not speech; a voice over it is.
        expect(Array.from({ length: 20 }, () => vad.push(hum())).filter(Boolean).length).toBe(0);
        expect(vad.push(frame(0.4))).toBe(true);
    });
});
