/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The transports (SPEC §2): WebTransport (control on the first bidirectional stream, live audio in
 * datagrams, replays on unidirectional streams) and WebSocket (text = control, binary = frames).
 * Browser APIs only; the constructors are passed in so tests can give fakes. A message or frame
 * that cannot be read is dropped (SPEC §5); a broken control stream closes the session.
 */

import { ControlError, decodeControl, encodeControl, type ClientMessage } from "../protocol/control";
import { Deframer, controlText, frameControl } from "../protocol/framing";
import { FrameError, decodeDown } from "../protocol/frames";
import type { Connector, Credentials, Transport, TransportEvents } from "../session/session";

/** A handshake that takes longer than this falls back to WebSocket (SPEC §2). */
export const WT_TIMEOUT_MS = 3000;
/** Audio is dropped, not queued, when the socket is this far behind. */
const WS_MAX_BUFFERED = 64 * 1024;

type Log = (msg: string, err?: unknown) => void;

function readControl(text: string, events: TransportEvents, log?: Log): void {
    try {
        events.control(decodeControl(text, "s2c"));
    } catch (err) {
        if (!(err instanceof ControlError)) throw err;
        log?.("control message dropped", err);
    }
}

function readFrame(bytes: Uint8Array, events: TransportEvents, log?: Log): void {
    try {
        events.frame(decodeDown(bytes));
    } catch (err) {
        if (!(err instanceof FrameError)) throw err;
        log?.("frame dropped", err);
    }
}

// ---- WebSocket ----

export type WebSocketCtor = new (url: string) => WebSocket;

export function openWebSocket(
    url: string,
    events: TransportEvents,
    Ctor: WebSocketCtor = WebSocket,
    log?: Log,
): Promise<Transport> {
    return new Promise((resolve, reject) => {
        const ws = new Ctor(url);
        ws.binaryType = "arraybuffer";
        let open = false;
        let closed = false;
        const close = (reason: string): void => {
            if (closed) return;
            closed = true;
            if (open) events.closed(reason);
            else reject(new Error(reason));
        };
        ws.onopen = () => {
            open = true;
            resolve({
                kind: "websocket",
                send: (msg: ClientMessage) => ws.send(encodeControl(msg)),
                sendFrame: (frame: Uint8Array) => {
                    if (ws.readyState === 1 && ws.bufferedAmount < WS_MAX_BUFFERED)
                        ws.send(frame as Uint8Array<ArrayBuffer>);
                },
                close: () => {
                    closed = true;
                    ws.close(1000);
                },
            });
        };
        ws.onmessage = (e: MessageEvent) => {
            if (typeof e.data === "string") readControl(e.data, events, log);
            else readFrame(new Uint8Array(e.data as ArrayBuffer), events, log);
        };
        ws.onerror = () => close("websocket error");
        ws.onclose = (e: CloseEvent) => close(`websocket closed (${e.code})`);
    });
}

// ---- WebTransport ----

/** The part of the browser's WebTransport that is used. */
export interface WebTransportLike {
    ready: Promise<unknown>;
    closed: Promise<unknown>;
    datagrams: { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> };
    incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
    createBidirectionalStream(): Promise<{
        readable: ReadableStream<Uint8Array>;
        writable: WritableStream<Uint8Array>;
    }>;
    close(info?: { closeCode?: number; reason?: string }): void;
}
export type WebTransportCtor = new (url: string, options?: Record<string, unknown>) => WebTransportLike;

async function drain<T>(stream: ReadableStream<T>, each: (chunk: T) => void): Promise<void> {
    const reader = stream.getReader();
    for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        each(value);
    }
}

export async function openWebTransport(
    url: string,
    events: TransportEvents,
    Ctor: WebTransportCtor,
    timeoutMs = WT_TIMEOUT_MS,
    log?: Log,
): Promise<Transport> {
    const wt = new Ctor(url, { requireUnreliable: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            wt.ready,
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error("webtransport handshake timed out")), timeoutMs);
            }),
        ]);
    } catch (err) {
        try {
            wt.close();
        } catch {
            // already gone
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }

    let closed = false;
    const finish = (reason: string): void => {
        if (closed) return;
        closed = true;
        events.closed(reason);
        try {
            wt.close();
        } catch {
            // already gone
        }
    };
    void wt.closed.then(
        () => finish("webtransport closed"),
        (err) => finish(`webtransport closed: ${String((err as Error)?.message ?? err)}`),
    );

    const control = await wt.createBidirectionalStream();
    const controlWriter = control.writable.getWriter();
    const datagramWriter = wt.datagrams.writable.getWriter();

    const deframer = new Deframer(4, (record) => readControl(controlText(record), events, log));
    void drain(control.readable, (chunk) => deframer.push(chunk)).then(
        () => finish("control stream ended"),
        (err) => finish(`control stream: ${String((err as Error)?.message ?? err)}`),
    );
    void drain(wt.datagrams.readable, (d) => readFrame(d, events, log)).catch(() => {});
    void drain(wt.incomingUnidirectionalStreams, (stream) => {
        const replay = new Deframer(2, (record) => readFrame(record, events, log));
        void drain(stream, (chunk) => replay.push(chunk)).catch(() => {});
    }).catch(() => {});

    return {
        kind: "webtransport",
        send: (msg: ClientMessage) => {
            controlWriter
                .write(frameControl(encodeControl(msg)))
                .catch((err) => finish(`control write: ${String(err)}`));
        },
        sendFrame: (frame: Uint8Array) => {
            // A datagram that cannot go is lost, as on the wire.
            datagramWriter.write(frame).catch(() => {});
        },
        close: () => {
            closed = true;
            void controlWriter.close().catch(() => {});
            try {
                wt.close({ closeCode: 0, reason: "bye" });
            } catch {
                // already gone
            }
        },
    };
}

// ---- choosing one ----

export interface ConnectorOptions {
    WebSocket?: WebSocketCtor;
    WebTransport?: WebTransportCtor;
    now?: () => number;
    log?: Log;
}

/**
 * WebTransport when the browser has it and an address is configured, else WebSocket (SPEC §2).
 * After a WebTransport failure, WebSocket is used straight away for 5 minutes.
 */
export function makeConnector(options: ConnectorOptions = {}): Connector {
    const WT = options.WebTransport ?? (globalThis as { WebTransport?: WebTransportCtor }).WebTransport;
    const now = options.now ?? Date.now;
    let wtFailedAt = -Infinity;
    return async (creds: Credentials, events: TransportEvents) => {
        if (WT && creds.wt && now() - wtFailedAt > 5 * 60000) {
            try {
                return await openWebTransport(creds.wt, events, WT, WT_TIMEOUT_MS, options.log);
            } catch (err) {
                wtFailedAt = now();
                options.log?.("webtransport failed; using websocket", err);
            }
        }
        return openWebSocket(creds.ws, events, options.WebSocket, options.log);
    };
}
