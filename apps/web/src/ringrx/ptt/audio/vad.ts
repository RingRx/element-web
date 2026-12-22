/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Voice activity detection on 20 ms frames: energy above a noise floor that follows the room, with a
 * hangover so the ends of words are kept. No model and no package (ptt-implementation-plan.md §4.3).
 * It sets the VOICE flag of each frame, and closes a tap-VAD press (ptt-desktop-hotkeys.md §4.2):
 * after silenceTailMs of silence, or when no speech came in the first noSpeechMs.
 */

export interface VadOptions {
    /** Speech is this many dB over the noise floor. */
    marginDb?: number;
    /** Below this level (dBFS) nothing is speech, however quiet the room. */
    minDb?: number;
    /** Frames that stay "voice" after the level falls. */
    hangoverFrames?: number;
    silenceTailMs?: number;
    noSpeechMs?: number;
}

export const FRAME_MS = 20;

export class Vad {
    private floorDb = -60;
    private hang = 0;
    private frames = 0;
    private spoke = false;
    private silentMs = 0;
    private readonly margin: number;
    private readonly min: number;
    private readonly hangover: number;
    private readonly tail: number;
    private readonly noSpeech: number;

    public constructor(o: VadOptions = {}) {
        this.margin = o.marginDb ?? 12;
        this.min = o.minDb ?? -50;
        this.hangover = o.hangoverFrames ?? 8;
        this.tail = o.silenceTailMs ?? 1200;
        this.noSpeech = o.noSpeechMs ?? 3000;
    }

    /** The level of a frame in dBFS. */
    public static levelDb(pcm: Float32Array): number {
        let sum = 0;
        for (const x of pcm) sum += x * x;
        const rms = Math.sqrt(sum / Math.max(1, pcm.length));
        return rms > 0 ? 20 * Math.log10(rms) : -120;
    }

    /** One 20 ms frame. Gives whether it holds speech. */
    public push(pcm: Float32Array): boolean {
        const db = Vad.levelDb(pcm);
        this.frames++;
        const loud = db > Math.max(this.min, this.floorDb + this.margin);
        // The noise floor drops at once to a quieter frame and rises slowly (fast in quiet frames,
        // 2.5 dB/s in loud ones), so a steady hum becomes the floor and speech does not.
        if (db < this.floorDb) this.floorDb = db;
        else this.floorDb = Math.min(db, this.floorDb + (loud ? 0.05 : 0.5));
        let voice: boolean;
        if (loud) {
            this.hang = this.hangover;
            this.spoke = true;
            voice = true;
        } else {
            voice = this.hang > 0;
            if (this.hang > 0) this.hang--;
        }
        this.silentMs = voice ? 0 : this.silentMs + FRAME_MS;
        return voice;
    }

    /** Whether a tap-VAD press should close now. */
    public shouldClose(): boolean {
        if (!this.spoke) return this.frames * FRAME_MS >= this.noSpeech;
        return this.silentMs >= this.tail;
    }

    /** How long there has been no speech: since the last word, or since the start without one. */
    public quietMs(): number {
        return this.spoke ? this.silentMs : this.frames * FRAME_MS;
    }

    /** For a new press. The noise floor is kept. */
    public reset(): void {
        this.hang = 0;
        this.frames = 0;
        this.spoke = false;
        this.silentMs = 0;
    }
}
