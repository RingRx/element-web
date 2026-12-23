// @vitest-environment happy-dom
/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { act, fireEvent, render, screen } from "test-utils-rtl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventType, MatrixEvent, Room, type MatrixClient } from "matrix-js-sdk/src/matrix";

import { stubClient } from "../../../test/test-utils";
import MatrixClientContext from "../../../contexts/MatrixClientContext";
import { SDKContext } from "../../../contexts/SDKContext";
import { SDKContextClass } from "../../../contexts/SDKContextClass";
import type { ControllerState } from "../controller";
import type { RoomInfo } from "../protocol/control";
import { MEMBER_EVENT, PTT_EVENT } from "../matrix/matrix";
import { RingRxPttButton } from "./RingRxPttButton";
import { RingRxPttCard } from "./RingRxPttCard";

const ME = "@jane:rrx.test";
const BOB = "@bob:rrx.test";
const ROOM = "!ward:rrx.test";

// The controller, faked: the UI only reads its state and calls it.
const fake = vi.hoisted(() => {
    const listeners = new Set<() => void>();
    const f = {
        state: undefined as unknown as ControllerState,
        press: vi.fn(),
        release: vi.fn(),
        toggle: vi.fn(),
        participation: vi.fn(),
        session: { liftAutoSquelch: vi.fn(), moderate: vi.fn() },
        subscribe: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        getState: () => f.state,
        set(patch: Partial<ControllerState>) {
            f.state = { ...f.state, ...patch };
            for (const fn of listeners) fn();
        },
    };
    return f;
});
vi.mock("../controller", () => ({ currentController: () => fake }));

let client: MatrixClient;
let room: Room;
let ts = 1;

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

function info(extra: Partial<RoomInfo> = {}): RoomInfo {
    return {
        room: ROOM,
        floor: "single",
        rx: "normal",
        participation: "in_alert",
        can_talk: true,
        allow_vad_close: true,
        ...extra,
    };
}

function connected(extra: Partial<ControllerState> = {}): ControllerState {
    return {
        status: "connected",
        rooms: new Map([[ROOM, info()]]),
        presence: new Map(),
        waiting: 0,
        unsupported: false,
        micDenied: false,
        audioFailed: false,
        vadOpen: false,
        selected: ROOM,
        ...extra,
    };
}

beforeEach(() => {
    client = stubClient();
    vi.mocked(client.getSafeUserId).mockReturnValue(ME);
    vi.mocked(client.getUserId).mockReturnValue(ME);
    vi.mocked(client.getDomain).mockReturnValue("rrx.test");
    room = new Room(ROOM, client, ME);
    room.currentState.setStateEvents([
        state(EventType.RoomCreate, "", { room_version: "11", creator: ME }),
        state(EventType.RoomPowerLevels, "", { users: { [ME]: 100 }, state_default: 50 }),
        state(EventType.RoomMember, ME, { membership: "join", displayname: "Jane" }, ME),
        state(EventType.RoomMember, BOB, { membership: "join", displayname: "Bob" }, BOB),
    ]);
    vi.mocked(client.getRoom).mockReturnValue(room);
    fake.state = connected();
    for (const f of [fake.press, fake.release, fake.toggle, fake.participation]) f.mockReset();
});

afterEach(() => vi.clearAllMocks());

const turnOn = (): void =>
    room.currentState.setStateEvents([state(PTT_EVENT, "", { enabled: true, participation_default: "in_alert" })]);

describe("the talk button", () => {
    it("is not there in a room without PTT", () => {
        const { container } = render(<RingRxPttButton roomId={ROOM} />);
        expect(container).toBeEmptyDOMElement();
    });

    it("talks while held, and lets go anywhere", () => {
        turnOn();
        render(<RingRxPttButton roomId={ROOM} />);
        const button = screen.getByRole("button", { name: /Hold to talk/ });
        fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
        expect(fake.press).toHaveBeenCalledWith(ROOM);
        fireEvent.pointerUp(window);
        expect(fake.release).toHaveBeenCalled();
    });

    it("Shift+click is hands-free", () => {
        turnOn();
        render(<RingRxPttButton roomId={ROOM} />);
        fireEvent.pointerDown(screen.getByRole("button"), { button: 0, pointerId: 1, shiftKey: true });
        expect(fake.toggle).toHaveBeenCalledWith(ROOM);
        expect(fake.press).not.toHaveBeenCalled();
    });

    it("shows on air, busy with who holds the floor, and who is talking", () => {
        turnOn();
        render(<RingRxPttButton roomId={ROOM} />);
        act(() => fake.set({ talking: { room: ROOM, press: 1, state: "granted" } }));
        expect(screen.getByRole("button")).toHaveTextContent("On air");
        act(() => fake.set({ talking: { room: ROOM, press: 1, state: "busy", by: BOB } }));
        expect(screen.getByRole("button", { name: "Busy: Bob" })).toBeInTheDocument();
        act(() =>
            fake.set({ talking: undefined, hearing: { tx: 1, id: "01", room: ROOM, speaker: BOB, replay: false } }),
        );
        expect(screen.getByRole("button", { name: "Bob is talking" })).toHaveTextContent("Bob");
    });

    it("tells a blocked microphone apart from audio that could not start, and lets the user retry that", () => {
        turnOn();
        fake.state = connected({ micDenied: true });
        const { unmount } = render(<RingRxPttButton roomId={ROOM} />);
        fireEvent.pointerDown(screen.getByRole("button", { name: /microphone is blocked/ }), {
            button: 0,
            pointerId: 1,
        });
        expect(fake.press).not.toHaveBeenCalled();
        unmount();

        fake.state = connected({ audioFailed: true });
        render(<RingRxPttButton roomId={ROOM} />);
        const button = screen.getByRole("button", { name: /audio could not start/ });
        fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
        expect(fake.press).toHaveBeenCalledWith(ROOM);
    });

    it("cannot talk when muted, and says until when", () => {
        turnOn();
        fake.state = connected({ rooms: new Map([[ROOM, info({ squelch: { mode: "talk", until: null } })]]) });
        render(<RingRxPttButton roomId={ROOM} />);
        const button = screen.getByRole("button", { name: "Muted by a moderator" });
        fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
        expect(fake.press).not.toHaveBeenCalled();
    });

    it("offers to join when the user is out", async () => {
        turnOn();
        fake.state = connected({ rooms: new Map() });
        render(<RingRxPttButton roomId={ROOM} />);
        fireEvent.click(screen.getByRole("button", { name: "Join this room's push-to-talk channel" }));
        expect(fake.participation).toHaveBeenCalledWith(ROOM, "in_alert");
        expect(client.sendStateEvent).toHaveBeenCalledWith(ROOM, MEMBER_EVENT, { state: "in_alert" }, ME);
    });
});

describe("the card", () => {
    const card = (): ReturnType<typeof render> =>
        render(
            <MatrixClientContext.Provider value={client}>
                <SDKContext.Provider value={SDKContextClass.instance}>
                    <RingRxPttCard room={room} onClose={() => {}} />
                </SDKContext.Provider>
            </MatrixClientContext.Provider>,
        );

    it("lets an admin turn PTT on", async () => {
        card();
        fireEvent.click(screen.getByRole("button", { name: "Turn on push-to-talk" }));
        await act(async () => {});
        const types = vi.mocked(client.sendStateEvent).mock.calls.map((c) => c[1]);
        expect(types).toEqual([EventType.RoomPowerLevels, PTT_EVENT]);
    });

    it("tells others that an admin can turn it on", () => {
        vi.mocked(client.getSafeUserId).mockReturnValue(BOB);
        card();
        expect(screen.getByText("A room admin can turn it on.")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Turn on push-to-talk" })).toBeNull();
    });

    it("lists the people, who is talking, and changes my participation", () => {
        turnOn();
        fake.state = connected({ presence: new Map([[ROOM, { live: [BOB], onAir: [BOB] }]]) });
        card();
        expect(screen.getByText("People · 2 in")).toBeInTheDocument();
        expect(screen.getByText("Bob · talking")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("radio", { name: /In, quiet/ }));
        expect(fake.participation).toHaveBeenCalledWith(ROOM, "in_quiet");
        expect(client.sendStateEvent).toHaveBeenCalledWith(ROOM, MEMBER_EVENT, { state: "in_quiet" }, ME);
        // A moderator can cut Bob, who is on air.
        fireEvent.click(screen.getByRole("button", { name: "Cut" }));
        expect(fake.session.moderate).toHaveBeenCalledWith(ROOM, "cut", BOB);
    });
});
