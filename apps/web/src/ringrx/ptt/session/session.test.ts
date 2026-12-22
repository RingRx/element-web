/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { describe, expect, it } from "vitest";

import { decodeControl, type ClientMessage, type RoomInfo, type ServerMessage } from "../protocol/control";
import { FLAG_END, FLAG_START, FLAG_VAD_CLOSED, FLAG_VOICE, decodeUp, type Down } from "../protocol/frames";
import { Session, type Clock, type Credentials, type Player, type TransportEvents } from "./session";

class FakeClock implements Clock {
    public t = 1_000_000;
    private timers: { at: number; fn: () => void; id: number }[] = [];
    private next = 1;
    public now = (): number => this.t;
    public setTimeout = (fn: () => void, ms: number): unknown => {
        const id = this.next++;
        this.timers.push({ at: this.t + ms, fn, id });
        return id;
    };
    public clearTimeout = (h: unknown): void => {
        this.timers = this.timers.filter((x) => x.id !== h);
    };
    public advance(ms: number): void {
        const end = this.t + ms;
        for (;;) {
            this.timers.sort((a, b) => a.at - b.at);
            const due = this.timers[0];
            if (!due || due.at > end) break;
            this.timers.shift();
            this.t = due.at;
            due.fn();
        }
        this.t = end;
    }
}

class FakeServer {
    public sent: ClientMessage[] = [];
    public frames: ReturnType<typeof decodeUp>[] = [];
    public events?: TransportEvents;
    public closed = false;
    public connects: { creds: Credentials }[] = [];

    public connect = async (creds: Credentials, events: TransportEvents) => {
        this.connects.push({ creds });
        this.events = events;
        this.closed = false;
        return {
            kind: "websocket" as const,
            // Through the codec, as the wire does: a message the server would refuse fails here.
            send: (msg: ClientMessage) => this.sent.push(decodeControl(JSON.stringify(msg), "c2s")),
            sendFrame: (f: Uint8Array) => this.frames.push(decodeUp(f)),
            close: () => {
                this.closed = true;
            },
        };
    };

    public push(msg: ServerMessage): void {
        this.events!.control(decodeControl(JSON.stringify(msg), "s2c"));
    }
    public frame(tx: number, seq: number, flags = 0, payload = [1, 2, 3]): void {
        this.events!.frame({ tx, seq, flags, payload: new Uint8Array(payload) } as Down);
    }
    public of<T extends ClientMessage["t"]>(t: T): Extract<ClientMessage, { t: T }>[] {
        return this.sent.filter((m) => m.t === t) as Extract<ClientMessage, { t: T }>[];
    }
}

class FakePlayer implements Player {
    public log: string[] = [];
    public start(tx: number): void {
        this.log.push(`start ${tx}`);
    }
    public frame(tx: number, seq: number): void {
        this.log.push(`frame ${tx}/${seq}`);
    }
    public end(tx: number): void {
        this.log.push(`end ${tx}`);
    }
    public stop(tx: number): void {
        this.log.push(`stop ${tx}`);
    }
}

const ALICE = "@alice:hs.test";
const WARD = "!ward:hs.test";
const OTHER = "!other:hs.test";

function room(id: string, extra: Partial<RoomInfo> = {}): RoomInfo {
    return {
        room: id,
        floor: "single",
        rx: "normal",
        participation: "in_alert",
        can_talk: true,
        max_talk_s: 60,
        ...extra,
    };
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function setup(rooms: RoomInfo[] = [room(WARD, { selected: true }), room(OTHER)]) {
    const clock = new FakeClock();
    const server = new FakeServer();
    const player = new FakePlayer();
    const cues: string[] = [];
    let n = 0;
    const session = new Session({
        connect: server.connect,
        credentials: async () => ({ token: `oid-token${++n}`, ws: "wss://x/_ringrx/ptt/v1/ws" }),
        deviceId: "dev1",
        platform: "web",
        app: "test",
        clock,
        player,
        cue: (k) => cues.push(k),
    });
    session.start();
    await flush();
    server.push({
        t: "welcome",
        v: "1.0",
        session: "s1",
        user: ALICE,
        resume: { ticket: "r1.t1", expires_at: 1 },
        rooms,
    });
    return { clock, server, player, session, cues };
}

describe("a PTT session", () => {
    it("says hello with the connect token, and keeps the rooms of welcome", async () => {
        const { server, session } = await setup();
        expect(server.of("hello")).toEqual([
            {
                t: "hello",
                v: "1.0",
                auth: { openid_token: "oid-token1" },
                device_id: "dev1",
                platform: "web",
                app: "test",
            },
        ]);
        const st = session.getState();
        expect(st.status).toBe("connected");
        expect(st.user).toBe(ALICE);
        expect([...st.rooms.keys()]).toEqual([WARD, OTHER]);
        expect(st.selected).toBe(WARD);
    });

    it("pings every 20 s", async () => {
        const { server, clock } = await setup();
        clock.advance(41000);
        expect(server.of("ping").map((p) => p.n)).toEqual([1, 2]);
    });

    it("talks: START then frames, the grant, then END; VAD close marks the end", async () => {
        const { server, session, cues } = await setup();
        expect(session.pressTalk()).toBe(true);
        session.audio(new Uint8Array([9]), true);
        session.audio(new Uint8Array([9]), false);
        server.push({ t: "floor", press: 1, results: [{ room: WARD, result: "granted" }] });
        session.audio(new Uint8Array([9]), true);
        session.releaseTalk(true);
        expect(server.frames.map((f) => [f.press, f.seq, f.flags])).toEqual([
            [1, 0, FLAG_START | FLAG_VOICE],
            [1, 1, 0],
            [1, 2, FLAG_VOICE],
            [1, 3, FLAG_END | FLAG_VAD_CLOSED],
        ]);
        expect(cues).toEqual(["granted"]);
        // The next press has a new number.
        session.pressTalk();
        session.audio(new Uint8Array([9]), true);
        expect(server.frames.at(-1)!.press).toBe(2);
    });

    it("stops sending when the floor is busy, and says who holds it", async () => {
        const { server, session, cues } = await setup();
        session.pressTalk();
        session.audio(new Uint8Array([9]), true);
        server.push({ t: "floor", press: 1, results: [{ room: WARD, result: "busy", by: "@bob:hs.test" }] });
        session.audio(new Uint8Array([9]), true);
        expect(server.frames).toHaveLength(1);
        expect(session.talkStopped()).toBe(true);
        expect(session.getState().talking).toMatchObject({ state: "busy", by: "@bob:hs.test" });
        expect(cues).toEqual(["busy"]);
        session.releaseTalk();
        expect(server.frames).toHaveLength(1); // no END for a press that was refused
    });

    it("in a strict_grant room, holds the audio until the grant", async () => {
        const { server, session } = await setup([room(WARD, { selected: true, strict_grant: true })]);
        session.pressTalk();
        session.audio(new Uint8Array([1]), true);
        session.audio(new Uint8Array([2]), true);
        session.audio(new Uint8Array([3]), true);
        expect(server.frames.map((f) => f.seq)).toEqual([0]);
        server.push({ t: "floor", press: 1, results: [{ room: WARD, result: "granted" }] });
        expect(server.frames.map((f) => f.seq)).toEqual([0, 1, 2]);
    });

    it("talks straight into another room through a voice target, keeping the selection", async () => {
        const { server, session, clock } = await setup();
        session.setTarget(3, [OTHER]);
        expect(server.of("target_set")).toEqual([{ t: "target_set", id: 3, rooms: [OTHER] }]);
        expect(session.pressTalk(3)).toBe(true);
        session.audio(new Uint8Array([1]), true);
        session.releaseTalk();
        expect(server.frames.map((f) => [f.target, f.seq])).toEqual([
            [3, 0],
            [3, 1],
        ]);
        expect(session.getState().selected).toBe(WARD);
        // A target to a room the user may not talk in, or unknown: no.
        expect(session.pressTalk(9)).toBe(false);
        // After a reconnect, the new session gets the targets again.
        server.events!.closed("network");
        clock.advance(1000);
        await flush();
        server.push({
            t: "welcome",
            v: "1.0",
            user: ALICE,
            resume: { ticket: "r1.t2" },
            rooms: [room(WARD, { selected: true }), room(OTHER)],
        });
        expect(server.of("target_set")).toHaveLength(2);
        session.setTarget(3, []);
        expect(server.of("target_clear")).toEqual([{ t: "target_clear", id: 3 }]);
    });

    it("cannot talk in a room without the right, or before a selection", async () => {
        const { session, server } = await setup([room(WARD), room(OTHER, { can_talk: false })]);
        expect(session.pressTalk()).toBe(false);
        session.select(OTHER);
        expect(server.of("select")).toEqual([{ t: "select", room: OTHER }]);
        // Not yet: the server has not answered (SPEC §5.1).
        expect(session.getState().selected).toBeUndefined();
        server.push({ t: "room", ...room(OTHER, { can_talk: false, selected: true }) });
        expect(session.getState().selected).toBe(OTHER);
        expect(session.pressTalk()).toBe(false);
    });

    it("plays a transmission live and sends one receipt", async () => {
        const { server, player } = await setup();
        server.push({
            t: "tx_start",
            tx: 7,
            id: "01TX7",
            room: WARD,
            speaker: "@bob:hs.test",
            route: "room",
            rx: "normal",
            selected: true,
        });
        server.frame(7, 0);
        server.frame(7, 2);
        server.frame(7, 1); // late: the player gets it in order
        server.frame(7, 3, FLAG_END, []);
        server.push({ t: "tx_end", tx: 7, reason: "end" });
        // In arrival order: reordering is the player's jitter buffer.
        expect(player.log).toEqual(["start 7", "frame 7/0", "frame 7/2", "frame 7/1", "end 7"]);
        server.frame(7, 1); // again (a replay overlapping the live frames): not given twice
        expect(player.log.filter((l) => l === "frame 7/1")).toHaveLength(1);
        expect(server.of("receipt")).toEqual([{ t: "receipt", id: "01TX7", outcome: "live" }]);
    });

    it("plays one at a time, the selected room first; the other waits and is delayed", async () => {
        const { server, player, session } = await setup();
        server.push({
            t: "tx_start",
            tx: 1,
            id: "01A",
            room: OTHER,
            speaker: "@c:hs.test",
            route: "room",
            rx: "normal",
        });
        server.frame(1, 0);
        server.push({
            t: "tx_start",
            tx: 2,
            id: "01B",
            room: WARD,
            speaker: "@b:hs.test",
            route: "room",
            rx: "normal",
        });
        server.frame(2, 0);
        expect(session.getState().hearing?.tx).toBe(1); // first come
        expect(session.getState().waiting).toBe(1);
        server.frame(1, 1, FLAG_END, []);
        // 2 goes on, from its first frame.
        expect(player.log).toEqual(["start 1", "frame 1/0", "end 1", "start 2", "frame 2/0"]);
        expect(server.of("receipt")).toEqual([
            { t: "receipt", id: "01A", outcome: "live" },
            { t: "receipt", id: "01B", outcome: "live" },
        ]);
    });

    it("plays nothing while talking; what came in waits, and goes stale after max_defer_s", async () => {
        const { server, player, session, clock } = await setup();
        server.push({
            t: "tx_start",
            tx: 3,
            id: "01C",
            room: OTHER,
            speaker: "@c:hs.test",
            route: "room",
            rx: "normal",
        });
        server.frame(3, 0);
        expect(player.log).toEqual(["start 3", "frame 3/0"]);
        session.pressTalk();
        expect(player.log.at(-1)).toBe("stop 3");
        server.frame(3, 1);
        server.push({
            t: "tx_start",
            tx: 4,
            id: "01D",
            room: OTHER,
            speaker: "@c:hs.test",
            route: "room",
            rx: "normal",
        });
        server.frame(4, 0, FLAG_END);
        session.releaseTalk();
        // 3 goes on where it stopped: frame 1, not frame 0 again.
        expect(player.log).toEqual(["start 3", "frame 3/0", "stop 3", "start 3", "frame 3/1"]);
        expect(server.of("receipt")[0]).toEqual({ t: "receipt", id: "01C", outcome: "live" });
        // 4 waits behind 3, which never ends; after 20 s it is stale.
        clock.advance(21000);
        expect(server.of("receipt")).toEqual([
            { t: "receipt", id: "01C", outcome: "live" },
            { t: "receipt", id: "01D", outcome: "skipped_stale" },
        ]);
    });

    it("keeps a frame that overtook its tx_start (datagrams and the control stream race), for a while", async () => {
        const { server, player, clock } = await setup();
        server.frame(5, 0); // before tx_start, as a datagram can arrive
        server.push({
            t: "tx_start",
            tx: 5,
            id: "01F",
            room: WARD,
            speaker: "@b:hs.test",
            route: "room",
            rx: "normal",
        });
        server.frame(5, 1, FLAG_END);
        expect(player.log).toEqual(["start 5", "frame 5/0", "frame 5/1", "end 5"]);
        // One whose tx_start never comes is dropped after 1 s.
        server.frame(6, 0);
        clock.advance(1500);
        server.push({
            t: "tx_start",
            tx: 6,
            id: "01G",
            room: WARD,
            speaker: "@b:hs.test",
            route: "room",
            rx: "normal",
        });
        expect(player.log.slice(4)).toEqual([]);
    });

    it("asks for the queued frames of a replayed transmission", async () => {
        const { server, player } = await setup();
        server.push({
            t: "tx_start",
            tx: 9,
            id: "01E",
            room: WARD,
            speaker: "@b:hs.test",
            route: "room",
            rx: "normal",
            replay: true,
        });
        expect(server.of("replay")).toEqual([{ t: "replay", tx: 9, from_seq: 0 }]);
        server.frame(9, 0, 0x20);
        server.frame(9, 1, 0x20 | FLAG_END, []);
        expect(player.log).toEqual(["start 9", "frame 9/0", "end 9"]);
        expect(server.of("receipt")).toEqual([{ t: "receipt", id: "01E", outcome: "delayed" }]);
    });

    it("reconnects with the resume ticket, and with a new OpenID token when it fails", async () => {
        const { server, session, clock } = await setup();
        server.events!.closed("network");
        expect(session.getState().status).toBe("reconnecting");
        clock.advance(1000);
        await flush();
        expect(server.of("hello").at(-1)!.auth).toEqual({ resume_ticket: "r1.t1" });
        server.push({ t: "error", code: "auth_expired", fatal: true });
        clock.advance(2000);
        await flush();
        expect(server.of("hello").at(-1)!.auth).toEqual({ openid_token: "oid-token2" });
        expect(server.connects).toHaveLength(3);
    });

    it("stops for good on errors that would repeat", async () => {
        const { server, session, clock } = await setup();
        server.push({ t: "error", code: "not_enabled", fatal: true });
        expect(session.getState().status).toBe("failed");
        clock.advance(60000);
        await flush();
        expect(server.connects).toHaveLength(1);
    });

    it("keeps presence, notices and room changes", async () => {
        const { server, session } = await setup();
        server.push({ t: "presence", room: WARD, live: [ALICE, "@b:hs.test"], on_air: ["@b:hs.test"] });
        server.push({ t: "notice", kind: "auto_squelch", room: WARD, until: 5, self_lift: true });
        server.push({ t: "room_gone", room: OTHER });
        const st = session.getState();
        expect(st.presence.get(WARD)).toEqual({ live: [ALICE, "@b:hs.test"], onAir: ["@b:hs.test"] });
        expect(st.notice).toEqual({ kind: "auto_squelch", room: WARD, until: 5, by: undefined, selfLift: true });
        expect(st.rooms.has(OTHER)).toBe(false);
        session.liftAutoSquelch(WARD);
        expect(server.of("lift_auto_squelch")).toEqual([{ t: "lift_auto_squelch", room: WARD }]);
    });

    it("says bye when stopped", async () => {
        const { server, session } = await setup();
        session.stop();
        expect(server.of("bye")).toHaveLength(1);
        expect(server.closed).toBe(true);
        expect(session.getState().status).toBe("off");
    });
});
