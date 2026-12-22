/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { describe, expect, it } from "vitest";

import { decodeControl, type ServerMessage } from "../protocol/control";
import { Deframer, controlText, frameControl } from "../protocol/framing";
import { FLAG_END, FLAG_REPLAY, encodeDown, type Down } from "../protocol/frames";
import type { TransportEvents } from "../session/session";
import { makeConnector, openWebTransport, type WebTransportLike } from "./transport";

function recorder() {
    const got = { control: [] as ServerMessage[], frames: [] as Down[], closed: [] as string[] };
    const events: TransportEvents = {
        control: (m) => got.control.push(m),
        frame: (f) => got.frames.push(f),
        closed: (r) => got.closed.push(r),
    };
    return { got, events };
}

/** A WebTransport whose server side the test drives. */
class FakeWT implements WebTransportLike {
    public ready: Promise<unknown>;
    public closed: Promise<unknown>;
    public datagrams: { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> };
    public incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
    public sentControl: string[] = [];
    public sentDatagrams: Uint8Array[] = [];
    public toClientControl!: ReadableStreamDefaultController<Uint8Array>;
    public toClientDatagram!: ReadableStreamDefaultController<Uint8Array>;
    public newUni!: ReadableStreamDefaultController<ReadableStream<Uint8Array>>;
    public url: string;
    private closeIt!: () => void;

    public constructor(url: string, hang = false) {
        this.url = url;
        this.ready = hang ? new Promise(() => {}) : Promise.resolve();
        this.closed = new Promise((r) => (this.closeIt = () => r(undefined)));
        this.datagrams = {
            readable: new ReadableStream({ start: (c) => void (this.toClientDatagram = c) }),
            writable: new WritableStream({ write: (d) => void this.sentDatagrams.push(d) }),
        };
        this.incomingUnidirectionalStreams = new ReadableStream({ start: (c) => void (this.newUni = c) });
    }

    public async createBidirectionalStream() {
        const deframer = new Deframer(4, (r) => this.sentControl.push(controlText(r)));
        return {
            readable: new ReadableStream<Uint8Array>({ start: (c) => void (this.toClientControl = c) }),
            writable: new WritableStream<Uint8Array>({ write: (chunk) => deframer.push(chunk) }),
        };
    }

    public close(): void {
        this.closeIt();
    }

    public serverControl(msg: object): void {
        const framed = frameControl(JSON.stringify(msg));
        // In two pieces, as a stream may deliver it.
        this.toClientControl.enqueue(framed.subarray(0, 5));
        this.toClientControl.enqueue(framed.subarray(5));
    }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("the WebTransport transport", () => {
    it("frames control on the stream, audio in datagrams, replays on their own streams", async () => {
        const made: FakeWT[] = [];
        const { got, events } = recorder();
        const t = await openWebTransport(
            "https://ptt-dev.example.test/_ringrx/ptt/v1/wt",
            events,
            class extends FakeWT {
                public constructor(url: string) {
                    super(url);
                    made.push(this);
                }
            },
        );
        const wt = made[0];
        expect(t.kind).toBe("webtransport");
        t.send({ t: "ping", n: 1 });
        t.sendFrame(new Uint8Array([1, 0, 1, 0, 1, 9]));
        await tick();
        expect(wt.sentControl.map((s) => decodeControl(s, "c2s"))).toEqual([{ t: "ping", n: 1 }]);
        expect(wt.sentDatagrams).toEqual([new Uint8Array([1, 0, 1, 0, 1, 9])]);

        wt.serverControl({ t: "pong", n: 1, extra: "ignored" });
        wt.toClientDatagram.enqueue(encodeDown({ tx: 3, seq: 0, flags: 0, payload: new Uint8Array([7]) }));
        wt.toClientDatagram.enqueue(new Uint8Array([9, 9])); // not a frame: dropped
        const replay = new ReadableStream<Uint8Array>({
            start: (c) => {
                for (const f of [
                    encodeDown({ tx: 3, seq: 0, flags: FLAG_REPLAY, payload: new Uint8Array([7]) }),
                    encodeDown({ tx: 3, seq: 1, flags: FLAG_REPLAY | FLAG_END, payload: new Uint8Array() }),
                ]) {
                    c.enqueue(new Uint8Array([0, f.length]));
                    c.enqueue(f);
                }
                c.close();
            },
        });
        wt.newUni.enqueue(replay);
        await tick();
        await tick();
        expect(got.control).toEqual([{ t: "pong", n: 1 }]);
        expect(got.frames.map((f) => [f.tx, f.seq, f.flags])).toEqual([
            [3, 0, 0],
            [3, 0, FLAG_REPLAY],
            [3, 1, FLAG_REPLAY | FLAG_END],
        ]);

        wt.close();
        await tick();
        expect(got.closed).toHaveLength(1);
    });

    it("falls back to WebSocket when the handshake hangs, and keeps to it for a while", async () => {
        const opened: string[] = [];
        let now = 0;
        class HangingWT extends FakeWT {
            public constructor(url: string) {
                super(url, true);
                opened.push(`wt ${url}`);
            }
        }
        class FakeWS {
            public binaryType = "";
            public readyState = 1;
            public bufferedAmount = 0;
            public onopen?: () => void;
            public onmessage?: (e: unknown) => void;
            public onerror?: () => void;
            public onclose?: (e: unknown) => void;
            public constructor(url: string) {
                opened.push(`ws ${url}`);
                setTimeout(() => this.onopen?.(), 0);
            }
            public send(): void {}
            public close(): void {}
        }
        const connect = makeConnector({
            WebTransport: HangingWT,
            WebSocket: FakeWS as never,
            now: () => now,
        });
        const creds = { token: "oid", ws: "wss://ptt/ws", wt: "https://ptt-dev/wt" };
        const { events } = recorder();
        const first = await connect(creds, events);
        expect(first.kind).toBe("websocket");
        now += 60000;
        await connect(creds, events);
        expect(opened).toEqual(["wt https://ptt-dev/wt", "ws wss://ptt/ws", "ws wss://ptt/ws"]);
    }, 10000);
});
