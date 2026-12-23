// @vitest-environment happy-dom
/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventType, MatrixEvent, Room, type MatrixClient } from "matrix-js-sdk/src/matrix";

import { stubClient } from "../../../test/test-utils";
import {
    MEMBER_EVENT,
    PTT_EVENT,
    SQUELCH_EVENT,
    disablePtt,
    enablePtt,
    isPerson,
    mayConfigure,
    mayModerate,
    participationOf,
    pttSettings,
    readSettings,
    roster,
    setParticipation,
    setSquelch,
    squelchOf,
    transmissionOf,
    updateSettings,
} from "./matrix";

const ME = "@jane:rrx.test";
const BOB = "@bob:rrx.test";
const AGENT = "@ringrx:rrx.test";
const ROOM = "!ward:rrx.test";

let client: MatrixClient;
let room: Room;
let ts = 1000;

function state(type: string, stateKey: string, content: Record<string, unknown>, sender = ME): MatrixEvent {
    return new MatrixEvent({
        type,
        state_key: stateKey,
        sender,
        content,
        room_id: ROOM,
        event_id: `$${ts}`,
        origin_server_ts: ts++,
    });
}

function join(user: string): MatrixEvent {
    return state(EventType.RoomMember, user, { membership: "join" }, user);
}

beforeEach(() => {
    client = stubClient();
    vi.mocked(client.getSafeUserId).mockReturnValue(ME);
    vi.mocked(client.getDomain).mockReturnValue("rrx.test");
    room = new Room(ROOM, client, ME);
    room.currentState.setStateEvents([
        state(EventType.RoomCreate, "", { room_version: "11", creator: ME }),
        state(EventType.RoomPowerLevels, "", { users: { [ME]: 100 }, state_default: 50, users_default: 0 }),
        join(ME),
        join(BOB),
        join(AGENT),
    ]);
});

describe("PTT in Matrix", () => {
    it("reads the settings with the server's defaults and limits", () => {
        expect(pttSettings(room)).toBeNull(); // no event: off
        room.currentState.setStateEvents([state(PTT_EVENT, "", { enabled: true, max_talk_s: 1000, floor: "loud" })]);
        expect(pttSettings(room)).toMatchObject({
            enabled: true,
            max_talk_s: 300,
            floor: "single",
            participation_default: "out",
        });
        room.currentState.setStateEvents([state(PTT_EVENT, "", { enabled: false })]);
        expect(pttSettings(room)).toBeNull();
        expect(readSettings(undefined).allow_vad_close).toBe(true);
    });

    it("knows who may configure and moderate", () => {
        expect(mayConfigure(room, client)).toBe(true);
        expect(mayModerate(room, client)).toBe(true);
        vi.mocked(client.getSafeUserId).mockReturnValue(BOB);
        expect(mayConfigure(room, client)).toBe(false);
        expect(mayModerate(room, client)).toBe(false);
    });

    it("takes a member's own participation only when it is newer than their join", () => {
        const settings = readSettings({ enabled: true, participation_default: "in_quiet" });
        expect(participationOf(room, BOB, settings)).toBe("in_quiet");
        room.currentState.setStateEvents([state(MEMBER_EVENT, BOB, { state: "out" }, BOB)]);
        expect(participationOf(room, BOB, settings)).toBe("out");
        // Rejoined after it: the default again.
        room.currentState.setStateEvents([join(BOB)]);
        expect(participationOf(room, BOB, settings)).toBe("in_quiet");
    });

    it("lists people, not the agent, with their squelches", () => {
        room.currentState.setStateEvents([
            state(SQUELCH_EVENT, `squelch:${BOB}`, { user: BOB, mode: "talk", until: Date.now() + 60000 }),
        ]);
        const settings = readSettings({ enabled: true, participation_default: "in_alert" });
        const r = roster(room, settings);
        expect(r.map((x) => x.userId).sort()).toEqual([BOB, ME]);
        expect(r.find((x) => x.userId === BOB)!.squelch).toMatchObject({ mode: "talk", auto: false, by: ME });
        expect(isPerson(AGENT)).toBe(false);
        expect(isPerson("@ringrx-sms:rrx.test")).toBe(false);
        expect(isPerson("@_sms_1:rrx.test")).toBe(false);
    });

    it("ignores a squelch that is over or lifted", () => {
        room.currentState.setStateEvents([
            state(SQUELCH_EVENT, `squelch:${BOB}`, { user: BOB, mode: "talk", until: 5 }),
        ]);
        expect(squelchOf(room, BOB, 10)).toBeNull();
        room.currentState.setStateEvents([
            state(SQUELCH_EVENT, `squelch:${BOB}`, { user: BOB, mode: "none", until: null }),
        ]);
        expect(squelchOf(room, BOB)).toBeNull();
    });

    it("writes participation and squelches with the right state keys", async () => {
        await setParticipation(client, ROOM, "in_quiet");
        await setSquelch(client, ROOM, BOB, "all", null, "abuse");
        expect(vi.mocked(client.sendStateEvent).mock.calls).toEqual([
            [ROOM, MEMBER_EVENT, { state: "in_quiet" }, ME],
            [ROOM, SQUELCH_EVENT, { user: BOB, mode: "all", until: null, reason: "abuse" }, `squelch:${BOB}`],
        ]);
    });

    it("turns PTT on: power levels first (the agent may squelch), then the settings", async () => {
        await enablePtt(client, room, { participation_default: "in_alert" });
        const [pl, settings] = vi.mocked(client.sendStateEvent).mock.calls;
        expect(pl[1]).toBe(EventType.RoomPowerLevels);
        expect(pl[2]).toMatchObject({
            users: { [ME]: 100, [AGENT]: 50 },
            events: { [PTT_EVENT]: 50, [MEMBER_EVENT]: 0, [SQUELCH_EVENT]: 50 },
            state_default: 50,
        });
        expect(settings[1]).toBe(PTT_EVENT);
        expect(settings[2]).toMatchObject({ enabled: true, participation_default: "in_alert", floor: "single" });
    });

    it("keeps the settings that it does not know when it changes, turns off or turns on PTT", async () => {
        const stuck_mic = { cuts: 6, window_s: 120, silent_s: 30 };
        room.currentState.setStateEvents([state(PTT_EVENT, "", { enabled: true, max_talk_s: 60, stuck_mic })]);
        const send = vi.mocked(client.sendStateEvent);
        for (const [change, expected] of [
            [() => updateSettings(client, room, { max_talk_s: 120 }), { enabled: true, max_talk_s: 120, stuck_mic }],
            [() => disablePtt(client, room), { enabled: false, max_talk_s: 60, stuck_mic }],
            [() => enablePtt(client, room), { enabled: true, max_talk_s: 60, stuck_mic }],
        ] as const) {
            send.mockClear();
            await change();
            expect(send).toHaveBeenLastCalledWith(ROOM, PTT_EVENT, expect.objectContaining(expected), "");
        }
    });

    it("reads a recording's transmission", () => {
        const ev = new MatrixEvent({
            type: "m.room.message",
            sender: AGENT,
            content: {
                "msgtype": "m.audio",
                "body": "Push-to-talk recording",
                "com.ringrx.ptt.transmission": {
                    id: "01X",
                    speaker: BOB,
                    started_at: 1000,
                    ended_at: 5200,
                    end_reason: "cut_timer",
                    outcome: { in: 3, heard: 1, delayed: 1, woken: 0, missed: 1 },
                    missed: [ME],
                },
            },
        });
        expect(transmissionOf(ev)).toEqual({
            id: "01X",
            speaker: BOB,
            startedAt: 1000,
            endedAt: 5200,
            endReason: "cut_timer",
            cutBy: undefined,
            outcome: { in: 3, heard: 1, delayed: 1, woken: 0, missed: 1 },
            missed: [ME],
        });
        expect(transmissionOf(new MatrixEvent({ type: "m.room.message", content: { msgtype: "m.audio" } }))).toBeNull();
    });
});
