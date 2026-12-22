/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Conformance (SPEC §11): every trace in testdata/, the same files the server's Go codec is checked
 * against. testdata/SOURCE.md names the commit they were copied from; copy them again when the
 * protocol changes.
 */

import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { ControlError, decodeControl, encodeControl, knownType } from "./control";
import { Deframer, FramingError, controlText, frameControl } from "./framing";
import {
    FLAG_END,
    FLAG_REPLAY,
    FLAG_START,
    FrameError,
    decodeDown,
    decodeUp,
    encodeDown,
    encodeUp,
    flagBits,
    flagList,
} from "./frames";
import { refMaker } from "./refs";

interface Step {
    conn: string;
    dir: "c2s" | "s2c";
    chan: "control" | "datagram" | "replay";
    json?: Record<string, unknown>;
    hex?: string;
    frame?: {
        type: "up" | "down";
        target?: number;
        press?: number;
        tx?: number;
        seq: number;
        flags: string[];
        payload: string;
    };
}

const DIR = new URL("./testdata/", import.meta.url);
const traces = readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(new URL(f, DIR), "utf8")) as { name: string; spec: string; steps: Step[] });

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string): Uint8Array => new Uint8Array((s.match(/../g) ?? []).map((x) => parseInt(x, 16)));

/** SPEC §11: false, 0, "", null, [] and {} count as absent; members in any order. */
function normalize(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(normalize);
    if (v && typeof v === "object") {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(v).sort()) {
            const x = normalize((v as Record<string, unknown>)[k]);
            const empty =
                x === false ||
                x === 0 ||
                x === "" ||
                x === null ||
                x === undefined ||
                (Array.isArray(x) && x.length === 0) ||
                (typeof x === "object" && x !== null && !Array.isArray(x) && Object.keys(x).length === 0);
            if (!empty) out[k] = x;
        }
        return out;
    }
    return v;
}

describe("the PTT protocol", () => {
    it("has the traces, at the spec version they were made for", () => {
        expect(traces.length).toBe(16);
        expect(traces.filter((t) => t.spec !== "1.0-d3").map((t) => t.name)).toEqual([]);
    });

    describe.each(traces.map((t) => [t.name, t] as const))("trace %s", (_name, trace) => {
        it.each(trace.steps.map((s, i) => [i, s] as const))("step %i", (_i, step) => {
            if (step.chan === "control") {
                const msg = decodeControl(step.json!, step.dir as never);
                expect(normalize(JSON.parse(encodeControl(msg)))).toEqual(normalize(step.json));
                // The other direction refuses it.
                const other = step.dir === "c2s" ? "s2c" : "c2s";
                if (!knownType(String(step.json!.t), other)) {
                    expect(() => decodeControl(step.json!, other as never)).toThrow(ControlError);
                }
                // Framed on a stream and read back, it is the same message.
                const records: Uint8Array[] = [];
                const d = new Deframer(4, (r) => records.push(r));
                const framed = frameControl(encodeControl(msg));
                d.push(framed.subarray(0, 3));
                d.push(framed.subarray(3));
                expect(records.map(controlText)).toEqual([encodeControl(msg)]);
                return;
            }
            const f = step.frame!;
            const bytes = unhex(step.hex!);
            const flags = flagBits(f.flags);
            expect(flagList(flags)).toEqual(f.flags);
            expect(step.chan === "replay").toBe((flags & FLAG_REPLAY) !== 0);
            if (f.type === "up") {
                const want = {
                    target: f.target ?? 0,
                    press: f.press ?? 0,
                    seq: f.seq,
                    flags,
                    payload: unhex(f.payload),
                };
                expect(hex(encodeUp(want))).toBe(step.hex);
                const got = decodeUp(bytes);
                expect({ ...got, payload: hex(got.payload) }).toEqual({ ...want, payload: f.payload });
            } else {
                const want = { tx: f.tx ?? 0, seq: f.seq, flags, payload: unhex(f.payload) };
                expect(hex(encodeDown(want))).toBe(step.hex);
                const got = decodeDown(bytes);
                expect({ ...got, payload: hex(got.payload) }).toEqual({ ...want, payload: f.payload });
            }
        });
    });

    it("refuses broken frames", () => {
        const ok = { target: 0, press: 1, seq: 0, flags: FLAG_START, payload: new Uint8Array([1]) };
        expect(() => encodeUp({ ...ok, seq: 1 })).toThrow(FrameError); // START only at seq 0
        expect(() => encodeUp({ ...ok, target: 32 })).toThrow(FrameError);
        expect(() => encodeUp({ ...ok, flags: FLAG_START | 0x80 })).toThrow(FrameError);
        expect(() => encodeUp({ ...ok, flags: FLAG_START, payload: new Uint8Array() })).toThrow(FrameError);
        expect(() => encodeDown({ tx: 1, seq: 0, flags: FLAG_START, payload: new Uint8Array([1]) })).toThrow(
            FrameError,
        );
        expect(() => encodeDown({ tx: 0, seq: 0, flags: FLAG_END, payload: new Uint8Array() })).toThrow(FrameError);
        expect(() => encodeUp({ ...ok, payload: new Uint8Array(1200) })).toThrow(FrameError);
        // A non-minimal varint (press 1 as 0x81 0x00).
        expect(() => decodeUp(new Uint8Array([1, 0, 0x81, 0x00, 0, FLAG_START, 7]))).toThrow(FrameError);
        // Large values round-trip.
        const big = { tx: 0xffffffff, seq: 300, flags: FLAG_END, payload: new Uint8Array() };
        expect(decodeDown(encodeDown(big))).toEqual(big);
    });

    it("refuses broken control messages and keeps only known members", () => {
        expect(() => decodeControl("{", "s2c")).toThrow(ControlError);
        expect(() => decodeControl({ t: "nope" }, "s2c")).toThrow(ControlError);
        expect(() => decodeControl({ t: "select", room: "!r" }, "s2c")).toThrow(ControlError); // wrong direction
        expect(() =>
            decodeControl({ t: "room", room: "!r", floor: "loud", rx: "normal", participation: "out" }, "s2c"),
        ).toThrow(ControlError);
        expect(() => decodeControl({ t: "floor", results: [{ room: "!r", result: "refused" }] }, "s2c")).toThrow(
            ControlError,
        );
        expect(() => decodeControl({ t: "tx_end", reason: "end", tx: "7" }, "s2c")).toThrow(ControlError);
        const m = decodeControl({ t: "pong", n: 3, future: true }, "s2c");
        expect(m).toEqual({ t: "pong", n: 3 });
    });

    it("refuses a control length out of range on a stream", () => {
        const d = new Deframer(4, () => {});
        expect(() => d.push(new Uint8Array([0, 1, 0, 1]))).toThrow(FramingError); // 65537
        expect(() => frameControl("x")).toThrow(FramingError);
    });

    it("splits replay streams", () => {
        const got: string[] = [];
        const d = new Deframer(2, (r) => got.push(hex(r)));
        d.push(new Uint8Array([0, 2, 0xaa]));
        expect(got).toEqual([]);
        d.push(new Uint8Array([0xbb, 0, 1, 0xcc]));
        expect(got).toEqual(["aabb", "cc"]);
        expect(d.pending).toBe(0);
    });

    it("makes the same references as the server", async () => {
        // From pttproto.Ref with the key 00 01 … 1f.
        const ref = await refMaker("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
        expect(await ref("!ward4:hs.example.test")).toBe("_SaOcHNCZ1ph6RWh");
    });
});
