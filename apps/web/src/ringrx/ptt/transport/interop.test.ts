/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The client against the real PTT server, over WebSocket. Skipped unless PTT_DEV_SERVER names a
 * development build of the edge with fixed rooms, which gives stand-ins for Matrix OpenID tokens at
 * /token?user=… and accepts them (not part of any deployment).
 */

import { get } from "node:http";
import { describe, expect, it } from "vitest";

import { Session, type Player } from "../session/session";
import { makeConnector } from "./transport";

// oxlint-disable-next-line node/no-process-env -- the test's only setting: which server to use
const SERVER = process.env.PTT_DEV_SERVER;
const WARD = "!ward:hs.test";

/** A stand-in OpenID token from the development server (the tests' fetch is a mock). */
function token(user: string): Promise<string> {
    return new Promise((resolve, reject) => {
        get(`http://${SERVER}/token?user=${encodeURIComponent(user)}`, (res) => {
            let body = "";
            res.on("data", (c) => (body += c));
            res.on("end", () => resolve(body));
        }).on("error", reject);
    });
}

class Recorder implements Player {
    public frames: number[] = [];
    public started: string[] = [];
    public ended = 0;
    public start(_tx: number, info: { speaker: string }): void {
        this.started.push(info.speaker);
    }
    public frame(_tx: number, seq: number): void {
        this.frames.push(seq);
    }
    public end(): void {
        this.ended++;
    }
    public stop(): void {}
}

function person(user: string) {
    const player = new Recorder();
    const cues: string[] = [];
    const session = new Session({
        connect: makeConnector({ WebSocket: globalThis.WebSocket }),
        credentials: async () => ({
            token: await token(user),
            ws: `ws://${SERVER}/_ringrx/ptt/v1/ws`,
        }),
        deviceId: `dev-${user}`,
        platform: "web",
        app: "interop",
        clock: {
            now: Date.now,
            setTimeout: (f, ms) => setTimeout(f, ms),
            clearTimeout: (h) => clearTimeout(h as never),
        },
        player,
        cue: (k) => cues.push(k),
    });
    return { session, player, cues };
}

async function until(what: string, cond: () => boolean, ms = 5000): Promise<void> {
    const end = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > end) throw new Error(`timed out: ${what}`);
        await new Promise((r) => setTimeout(r, 20));
    }
}

describe.skipIf(!SERVER)("against the PTT server", () => {
    it("alice talks, bob hears every frame; carol is busy meanwhile", async () => {
        const alice = person("@alice:hs.test");
        const bob = person("@bob:hs.test");
        const carol = person("@carol:hs.test");
        for (const p of [alice, bob, carol]) p.session.start();
        await until("connected", () => [alice, bob, carol].every((p) => p.session.getState().status === "connected"));
        expect([...alice.session.getState().rooms.keys()].sort()).toEqual(["!other:hs.test", WARD]);

        alice.session.select(WARD);
        carol.session.select(WARD);
        await until(
            "selected",
            () => alice.session.getState().selected === WARD && carol.session.getState().selected === WARD,
        );

        expect(alice.session.pressTalk()).toBe(true);
        for (let i = 0; i < 10; i++) {
            alice.session.audio(new Uint8Array([0x78, i, 0xaa]), true);
            if (i === 0) await until("granted", () => alice.cues.includes("granted"));
            if (i === 3) {
                carol.session.pressTalk();
                carol.session.audio(new Uint8Array([0x78, 0]), true);
                await until("carol busy", () => carol.session.getState().talking?.state === "busy");
                expect(carol.session.getState().talking?.by).toBe("@alice:hs.test");
                carol.session.releaseTalk();
            }
            await new Promise((r) => setTimeout(r, 20));
        }
        alice.session.releaseTalk();

        await until("bob heard it all", () => bob.player.ended === 1);
        expect(bob.player.started).toEqual(["@alice:hs.test"]);
        expect(bob.player.frames).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        expect(carol.player.frames).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        expect(alice.player.frames).toEqual([]); // not her own voice
        for (const p of [alice, bob, carol]) p.session.stop();
    }, 20000);
});
