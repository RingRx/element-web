/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The speaker: implements the session's Player. Each transmission gets a WebCodecs Opus decoder and
 * a jitter buffer; decoded frames are scheduled back to back, PLAYOUT_DELAY_S behind the first, so
 * network jitter does not make gaps. A lost frame is left silent. Browser APIs only.
 */

import type { TxStart } from "../protocol/control";
import type { Player } from "../session/session";
import { Jitter } from "./jitter";

const SAMPLE_RATE = 48000;
const PLAYOUT_DELAY_S = 0.08;
const FRAME_S = 0.02;

interface Stream {
    decoder: AudioDecoder;
    jitter: Jitter;
    at: number; // when the next frame plays (AudioContext time)
    sources: AudioBufferSourceNode[];
    timestamp: number;
}

/** Whether this browser can decode PTT audio. */
export async function playoutSupported(): Promise<boolean> {
    if (typeof AudioDecoder === "undefined") return false;
    const { supported } = await AudioDecoder.isConfigSupported({
        codec: "opus",
        sampleRate: SAMPLE_RATE,
        numberOfChannels: 1,
    });
    return !!supported;
}

export class Playout implements Player {
    private ctx?: AudioContext;
    private gain?: GainNode;
    private streams = new Map<number, Stream>();
    private volume = 1;

    private context(): AudioContext {
        if (!this.ctx) {
            this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" });
            this.gain = this.ctx.createGain();
            this.gain.gain.value = this.volume;
            this.gain.connect(this.ctx.destination);
        }
        void this.ctx.resume();
        return this.ctx;
    }

    /** The AudioContext, for the cues (one output for everything PTT plays). */
    public output(): { ctx: AudioContext; out: AudioNode } {
        const ctx = this.context();
        return { ctx, out: this.gain! };
    }

    public setVolume(v: number): void {
        this.volume = v;
        if (this.gain) this.gain.gain.value = v;
    }

    public start(tx: number, _info: TxStart): void {
        this.stop(tx);
        const ctx = this.context();
        const stream: Stream = {
            jitter: new Jitter(3),
            at: ctx.currentTime + PLAYOUT_DELAY_S,
            sources: [],
            timestamp: 0,
            decoder: new AudioDecoder({
                output: (data) => this.play(stream, data),
                error: () => this.stop(tx),
            }),
        };
        stream.decoder.configure({ codec: "opus", sampleRate: SAMPLE_RATE, numberOfChannels: 1 });
        this.streams.set(tx, stream);
    }

    public frame(tx: number, seq: number, payload: Uint8Array): void {
        const s = this.streams.get(tx);
        if (!s) return;
        for (const out of s.jitter.push(seq, payload)) this.decode(s, out.payload);
    }

    public end(tx: number): void {
        const s = this.streams.get(tx);
        if (!s) return;
        for (const out of s.jitter.flush()) this.decode(s, out.payload);
        void s.decoder.flush().catch(() => {});
        // The stream is forgotten once its last buffer has played.
        const done = Math.max(0, s.at - (this.ctx?.currentTime ?? 0)) * 1000 + 200;
        setTimeout(() => {
            if (this.streams.get(tx) === s) {
                this.closeDecoder(s);
                this.streams.delete(tx);
            }
        }, done);
    }

    public stop(tx: number): void {
        const s = this.streams.get(tx);
        if (!s) return;
        for (const src of s.sources) {
            try {
                src.stop();
            } catch {
                // not started yet, or already over
            }
        }
        this.closeDecoder(s);
        this.streams.delete(tx);
    }

    public close(): void {
        for (const tx of this.streams.keys()) this.stop(tx);
        void this.ctx?.close().catch(() => {});
        this.ctx = this.gain = undefined;
    }

    private closeDecoder(s: Stream): void {
        try {
            if (s.decoder.state !== "closed") s.decoder.close();
        } catch {
            // already closed
        }
    }

    private decode(s: Stream, payload: Uint8Array | null): void {
        if (!payload) {
            s.at += FRAME_S; // lost: a 20 ms gap
            s.timestamp += 20000;
            return;
        }
        if (s.decoder.state !== "configured") return;
        s.decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: s.timestamp, data: payload }));
        s.timestamp += 20000;
    }

    private play(s: Stream, data: AudioData): void {
        const ctx = this.ctx;
        if (!ctx || !this.streams.size) {
            data.close();
            return;
        }
        const buffer = ctx.createBuffer(1, data.numberOfFrames, data.sampleRate);
        const pcm = new Float32Array(data.numberOfFrames);
        data.copyTo(pcm, { planeIndex: 0, format: "f32-planar" });
        data.close();
        buffer.copyToChannel(pcm, 0);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(this.gain!);
        // Late (the network stalled): start again a little behind now, rather than in the past.
        if (s.at < ctx.currentTime) s.at = ctx.currentTime + PLAYOUT_DELAY_S / 2;
        src.start(s.at);
        s.at += buffer.duration;
        s.sources.push(src);
        src.onended = () => {
            s.sources = s.sources.filter((x) => x !== src);
        };
    }
}
