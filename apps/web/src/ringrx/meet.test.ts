/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { EventType, MatrixError, Method, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import SdkConfig from "../SdkConfig";
import {
    MEET_MSGTYPE,
    type Meeting,
    type SpaceLookup,
    joinMeeting,
    meetEnabled,
    meetingTitle,
    meetingContent,
    openMeeting,
    parseMeeting,
    startErrorText,
    startMeeting,
} from "./meet";

const createDialog = vi.fn();
vi.mock("../Modal", () => ({ default: { createDialog: (...args: unknown[]) => createDialog(...args) } }));
vi.mock("../components/views/dialogs/ErrorDialog", () => ({ default: "ErrorDialog" }));
const dmUserFor = vi.fn<(roomId: string) => string | undefined>();
vi.mock("../utils/DMRoomMap", () => ({
    default: { shared: () => ({ getUserIdForRoomId: (roomId: string) => dmUserFor(roomId) }) },
}));

const MEETING: Meeting = {
    room_id: "123456789",
    name: "Bea Smith huddle",
    meeting_id: "123-456-789",
    join_url: "https://portal.dev.example.com/joinme/123456789",
    phone: ["+18005551212"],
    expires_at: 2_000_000_000,
};
const SIGNED_IN = `${MEETING.join_url}#handoff=CODE&u=bea%40dev.example.com`;
const ENGINE = {
    baseUrl: "https://dev.example.com",
    prefix: "/synapse",
    inhibitLogoutEmit: true,
    localTimeoutMs: 15000,
};

const NAMES: Record<string, string> = {
    "@bea:dev.example.com": "Bea Smith",
    "@cal:dev.example.com": "Cal Jones",
};

function makeRoom(name = "General"): Room {
    const client = {
        getDomain: () => "dev.example.com",
        getSafeUserId: () => "@bea:dev.example.com",
        getUser: () => null,
        http: { authedRequest: vi.fn().mockResolvedValue({ ...MEETING, open_url: SIGNED_IN }) },
        sendEvent: vi.fn().mockResolvedValue({ event_id: "$card" }),
    } as unknown as MatrixClient;
    return {
        roomId: "!room:dev.example.com",
        name,
        client,
        getMember: (userId: string) => (NAMES[userId] ? { name: NAMES[userId] } : null),
    } as unknown as Room;
}

function spaces(active: string, ...parents: Array<[string, string]>): SpaceLookup {
    return {
        activeSpace: active,
        getParents: () => parents.map(([roomId, name]) => ({ roomId, name }) as Room),
    };
}

function pendingWindow(): Window {
    return {
        opener: {},
        closed: false,
        close: vi.fn(),
        location: { replace: vi.fn() },
        document: { title: "", body: { textContent: "" } },
    } as unknown as Window;
}

describe("ringrx meet", () => {
    let open: MockInstance<typeof window.open>;

    beforeEach(() => {
        createDialog.mockReset();
        dmUserFor.mockReset();
        open = vi.spyOn(window, "open").mockReturnValue(null);
    });

    afterEach(() => {
        SdkConfig.reset();
        open.mockRestore();
        delete (window as unknown as { electron?: unknown }).electron;
    });

    it("is off unless config.json turns it on", () => {
        expect(meetEnabled()).toBe(false);
        SdkConfig.put({ ringrx: { escrow: true } } as never);
        expect(meetEnabled()).toBe(false);
        SdkConfig.put({ ringrx: { meet: true } } as never);
        expect(meetEnabled()).toBe(true);
    });

    describe("parseMeeting", () => {
        it("reads a card's meeting", () => {
            expect(parseMeeting(MEETING)).toEqual(MEETING);
        });

        it("refuses a link that is not https", () => {
            expect(parseMeeting({ ...MEETING, join_url: "javascript:alert(1)" })).toBeNull();
            expect(parseMeeting({ ...MEETING, join_url: "http://portal.dev.example.com/joinme/1" })).toBeNull();
            expect(parseMeeting({ ...MEETING, join_url: "not a url" })).toBeNull();
            expect(parseMeeting(undefined)).toBeNull();
        });

        it("drops fields of the wrong type", () => {
            expect(parseMeeting({ join_url: MEETING.join_url, phone: ["+1", 2], expires_at: "soon" })).toEqual({
                room_id: "",
                name: "",
                meeting_id: "",
                join_url: MEETING.join_url,
                phone: ["+1"],
                expires_at: 0,
            });
        });
    });

    it("makes a card with a plain-text link for other clients", () => {
        const content = meetingContent(MEETING);
        expect(content.msgtype).toBe(MEET_MSGTYPE);
        expect(content.body).toBe(
            `Started a meeting. Join: ${MEETING.join_url}\nDial in: +18005551212, meeting ID 123-456-789`,
        );
        expect(content.formatted_body).toContain(`<a href="${MEETING.join_url}">Join the meeting</a>`);
        expect(content[MEET_MSGTYPE]).toEqual(MEETING);
    });

    it("escapes the link in the HTML body", () => {
        const content = meetingContent({ ...MEETING, phone: [], join_url: 'https://x.example/a"><b>' });
        expect(content.formatted_body).toBe(
            'Started a meeting. <a href="https://x.example/a&#34;&#62;&#60;b&#62;">Join the meeting</a>',
        );
    });

    describe("startMeeting", () => {
        it("asks the Engine, opens the signed-in link in the window opened on the click, and posts the card", async () => {
            const pending = pendingWindow();
            open.mockReturnValue(pending);
            const room = makeRoom();

            await startMeeting(room);

            expect(open).toHaveBeenCalledWith("", "_blank");
            expect(pending.opener).toBeNull();
            expect(room.client.http.authedRequest).toHaveBeenCalledWith(
                Method.Post,
                "/meet/start",
                undefined,
                { title: "General" },
                ENGINE,
            );
            expect(pending.location.replace).toHaveBeenCalledWith(SIGNED_IN);
            expect(room.client.sendEvent).toHaveBeenCalledWith(
                room.roomId,
                EventType.RoomMessage,
                meetingContent(MEETING),
            );
        });

        it("in the desktop app, opens the link in the system browser once the Engine answers", async () => {
            (window as unknown as { electron?: unknown }).electron = {};
            const room = makeRoom();

            await startMeeting(room);

            expect(open).toHaveBeenCalledTimes(1);
            expect(open).toHaveBeenCalledWith(SIGNED_IN, "_blank", "noopener,noreferrer");
        });

        it("closes the window and explains when meetings are off for the user", async () => {
            const pending = pendingWindow();
            open.mockReturnValue(pending);
            const room = makeRoom();
            vi.mocked(room.client.http.authedRequest).mockRejectedValue(
                new MatrixError({ errcode: "M_FORBIDDEN", error: "not_enabled" }, 403),
            );

            await startMeeting(room);

            expect(pending.close).toHaveBeenCalled();
            expect(room.client.sendEvent).not.toHaveBeenCalled();
            expect(createDialog).toHaveBeenCalledWith("ErrorDialog", {
                title: "Couldn't start the meeting",
                description: startErrorText(new MatrixError({}, 403)),
            });
        });

        it("starts one meeting for a double click", async () => {
            const room = makeRoom();
            await Promise.all([startMeeting(room), startMeeting(room)]);
            expect(room.client.http.authedRequest).toHaveBeenCalledTimes(1);
        });

        it("keeps the meeting open when the card cannot be posted", async () => {
            const room = makeRoom();
            vi.mocked(room.client.sendEvent).mockRejectedValue(new Error("offline"));
            await expect(startMeeting(room)).resolves.toBeUndefined();
            expect(open).toHaveBeenLastCalledWith(SIGNED_IN, "_blank", "noopener,noreferrer");
        });

        it("never posts the signed-in link", async () => {
            const room = makeRoom();
            await startMeeting(room);
            const content = vi.mocked(room.client.sendEvent).mock.calls[0][2] as unknown as Record<string, unknown>;
            expect(JSON.stringify(content)).not.toContain("handoff");
            expect(content[MEET_MSGTYPE]).toEqual(MEETING);
        });

        it("with a guest: asks for one, keeps the guest link out of the card, and hands it over after the card", async () => {
            const room = makeRoom();
            const GUEST = "https://meet.example/joinme?t=abc";
            vi.mocked(room.client.http.authedRequest).mockResolvedValue({ ...MEETING, guest_url: GUEST });
            const onStarted = vi.fn().mockResolvedValue(undefined);

            await startMeeting(room, undefined, { guest: true, title: "Front Desk", onStarted });

            expect(room.client.http.authedRequest).toHaveBeenCalledWith(
                Method.Post,
                "/meet/start",
                undefined,
                { title: "Front Desk", guest: true },
                ENGINE,
            );
            const card = vi.mocked(room.client.sendEvent).mock.calls[0][2] as unknown as Record<string, unknown>;
            expect(JSON.stringify(card)).not.toContain(GUEST);
            expect(onStarted).toHaveBeenCalledWith(expect.objectContaining({ guest_url: GUEST }));
        });

        it("keeps the meeting open when the guest link cannot be handed over", async () => {
            const room = makeRoom();
            await expect(
                startMeeting(room, undefined, { guest: true, onStarted: () => Promise.reject(new Error("x")) }),
            ).resolves.toBeUndefined();
            expect(open).toHaveBeenLastCalledWith(SIGNED_IN, "_blank", "noopener,noreferrer");
        });

        it("opens the plain link when the Engine gives no signed-in one", async () => {
            const room = makeRoom();
            vi.mocked(room.client.http.authedRequest).mockResolvedValue({ ...MEETING, open_url: null });
            await startMeeting(room);
            expect(open).toHaveBeenCalledWith(MEETING.join_url, "_blank", "noopener,noreferrer");
        });
    });

    describe("meetingTitle", () => {
        it("names a DM after the caller and the other person", () => {
            dmUserFor.mockReturnValue("@cal:dev.example.com");
            expect(meetingTitle(makeRoom("Cal Jones"))).toBe("Bea Smith & Cal Jones");
        });

        it("names a room after its space and itself, preferring the space being viewed", () => {
            const lookup = spaces("!siply", ["!other", "Other"], ["!siply", "Siply"]);
            expect(meetingTitle(makeRoom(), lookup)).toBe("Siply - General");
            expect(meetingTitle(makeRoom(), spaces("!home", ["!other", "Other"]))).toBe("Other - General");
        });

        it("names a room outside any space after itself", () => {
            expect(meetingTitle(makeRoom(), spaces("!home"))).toBe("General");
            expect(meetingTitle(makeRoom())).toBe("General");
        });

        it("goes to the Engine with the meeting", async () => {
            dmUserFor.mockReturnValue("@cal:dev.example.com");
            const room = makeRoom("Cal Jones");
            await startMeeting(room);
            expect(vi.mocked(room.client.http.authedRequest).mock.calls[0][3]).toEqual({
                title: "Bea Smith & Cal Jones",
            });
        });
    });

    describe("joinMeeting", () => {
        it("opens the card's link signed in for this user", async () => {
            const pending = pendingWindow();
            open.mockReturnValue(pending);
            const client = makeRoom().client;
            vi.mocked(client.http.authedRequest).mockResolvedValue({ url: SIGNED_IN });

            await joinMeeting(client, MEETING.join_url);

            expect(open).toHaveBeenCalledWith("", "_blank");
            expect(client.http.authedRequest).toHaveBeenCalledWith(
                Method.Post,
                "/portal_handoff",
                undefined,
                { url: MEETING.join_url },
                ENGINE,
            );
            expect(pending.location.replace).toHaveBeenCalledWith(SIGNED_IN);
        });

        it("opens the plain link when the Engine refuses it", async () => {
            const pending = pendingWindow();
            open.mockReturnValue(pending);
            const client = makeRoom().client;
            vi.mocked(client.http.authedRequest).mockRejectedValue(
                new MatrixError({ errcode: "M_INVALID_PARAM", error: "not_portal_link" }, 422),
            );

            await joinMeeting(client, MEETING.join_url);

            expect(pending.location.replace).toHaveBeenCalledWith(MEETING.join_url);
        });
    });

    it("names each refusal", () => {
        expect(startErrorText(new MatrixError({}, 403))).toMatch(/aren't turned on/);
        expect(startErrorText(new MatrixError({}, 429))).toMatch(/last hour/);
        expect(startErrorText(new Error("network"))).toMatch(/could not be started/);
    });

    it("opens a card's link in a new window without access to this one", () => {
        openMeeting(MEETING.join_url);
        expect(open).toHaveBeenCalledWith(MEETING.join_url, "_blank", "noopener,noreferrer");
    });
});
