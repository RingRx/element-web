/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The microphone: getUserMedia → an AudioWorklet that hands over the samples → 20 ms frames of 960
 * samples at 48 kHz → the VAD → WebCodecs' Opus encoder (SPEC §4: one Opus packet per frame, mono,
 * 24 kb/s, in-band FEC). Browser APIs only, no packages (client-fork-strategy.md §4).
 *
 * The microphone opens on the first press and stays open for MIC_IDLE_MS after the last one, so a
 * quick reply does not lose its first words to a new getUserMedia.
 */

import { Vad } from "./vad";

export const SAMPLE_RATE = 48000;
export const FRAME_SAMPLES = 960;
const MIC_IDLE_MS = 30000;

/** The worklet's code, loaded from a Blob so that the build needs no change. */
/**
 * The capture worklet (res/media/ringrx-ptt-tap.worklet.js, copied into the webapp's media/ folder).
 * It is loaded from the app's own origin: the page's Content-Security-Policy (script-src 'self')
 * refuses a worklet from a blob: or data: URL.
 */
export const WORKLET_PATH = "media/ringrx-ptt-tap.worklet.js";

export interface CaptureSink {
    /** One Opus packet; voice: the VAD heard speech in it. */
    packet(packet: Uint8Array, voice: boolean): void;
    /** The VAD says a tap-VAD press is over. */
    vadClose(): void;
}

/** Whether this browser can capture and encode PTT audio. */
export async function captureSupported(): Promise<boolean> {
    if (typeof AudioEncoder === "undefined" || typeof AudioWorkletNode === "undefined") return false;
    if (!navigator.mediaDevices?.getUserMedia) return false;
    const { supported } = await AudioEncoder.isConfigSupported(encoderConfig());
    return !!supported;
}

function encoderConfig(): AudioEncoderConfig {
    return {
        codec: "opus",
        sampleRate: SAMPLE_RATE,
        numberOfChannels: 1,
        bitrate: 24000,
        opus: { frameDuration: 20000, complexity: 5, useinbandfec: true, usedtx: false },
    };
}

export class Capture {
    private ctx?: AudioContext;
    private stream?: MediaStream;
    private node?: AudioWorkletNode;
    private encoder?: AudioEncoder;
    private pending = new Float32Array(FRAME_SAMPLES);
    private filled = 0;
    private voiceQueue: boolean[] = [];
    private sink?: CaptureSink;
    private vadMode = false;
    private timestamp = 0;
    private idleTimer?: ReturnType<typeof setTimeout>;
    private opening?: Promise<void>;
    public readonly vad = new Vad();

    /** Opens the microphone if it is not open (asks the user the first time). */
    public open(): Promise<void> {
        if (this.ctx) return Promise.resolve();
        this.opening ??= this.doOpen().finally(() => (this.opening = undefined));
        return this.opening;
    }

    private async doOpen(): Promise<void> {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        const ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" });
        try {
            await ctx.audioWorklet.addModule(new URL(WORKLET_PATH, document.baseURI).toString());
        } catch (e) {
            // Do not leave the microphone on (the browser shows it in use).
            for (const track of stream.getTracks()) track.stop();
            void ctx.close();
            throw e;
        }
        const node = new AudioWorkletNode(ctx, "ringrx-ptt-tap", { numberOfInputs: 1, numberOfOutputs: 0 });
        ctx.createMediaStreamSource(stream).connect(node);
        node.port.onmessage = (e: MessageEvent<Float32Array>) => this.samples(e.data);
        const encoder = new AudioEncoder({
            output: (chunk) => {
                const bytes = new Uint8Array(chunk.byteLength);
                chunk.copyTo(bytes);
                const voice = this.voiceQueue.shift() ?? false;
                this.sink?.packet(bytes, voice);
            },
            error: () => this.close(),
        });
        encoder.configure(encoderConfig());
        this.stream = stream;
        this.ctx = ctx;
        this.node = node;
        this.encoder = encoder;
    }

    /** Starts sending to sink. vadMode: the VAD may close the press (tap-VAD). */
    public start(sink: CaptureSink, vadMode = false): void {
        clearTimeout(this.idleTimer);
        this.sink = sink;
        this.vadMode = vadMode;
        this.filled = 0;
        this.voiceQueue = [];
        this.vad.reset();
        void this.ctx?.resume();
    }

    /**
     * Stops sending, once the packets still in the encoder have gone out (the last words); the
     * microphone closes after a while unless a new press starts.
     */
    public async stop(): Promise<void> {
        const sink = this.sink;
        this.filled = 0;
        try {
            if (sink && this.encoder?.state === "configured") await this.encoder.flush();
        } catch {
            // closed meanwhile
        }
        if (this.sink === sink) this.sink = undefined;
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => this.close(), MIC_IDLE_MS);
    }

    public close(): void {
        clearTimeout(this.idleTimer);
        this.sink = undefined;
        this.node?.disconnect();
        for (const t of this.stream?.getTracks() ?? []) t.stop();
        void this.ctx?.close().catch(() => {});
        try {
            if (this.encoder?.state !== "closed") this.encoder?.close();
        } catch {
            // already closed
        }
        this.ctx = this.stream = this.node = this.encoder = undefined;
    }

    private samples(chunk: Float32Array): void {
        if (!this.sink || !this.encoder) return;
        let at = 0;
        while (at < chunk.length) {
            const n = Math.min(chunk.length - at, FRAME_SAMPLES - this.filled);
            this.pending.set(chunk.subarray(at, at + n), this.filled);
            this.filled += n;
            at += n;
            if (this.filled === FRAME_SAMPLES) {
                this.frame(this.pending.slice());
                this.filled = 0;
            }
        }
    }

    private frame(pcm: Float32Array<ArrayBuffer>): void {
        const voice = this.vad.push(pcm);
        this.voiceQueue.push(voice);
        this.encoder!.encode(
            new AudioData({
                format: "f32",
                sampleRate: SAMPLE_RATE,
                numberOfFrames: FRAME_SAMPLES,
                numberOfChannels: 1,
                timestamp: this.timestamp,
                data: pcm,
            }),
        );
        this.timestamp += 20000;
        if (this.vadMode && this.vad.shouldClose()) this.sink?.vadClose();
    }
}
