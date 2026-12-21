/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SdkConfig from "../../../SdkConfig";
import { ROOM, STATE, enable, makeRoom } from "../fixtures";
import { checkMessage } from "../guard";
import { resetSmsModes, setNoteMode } from "../mode";
import { SmsMeetingDialog, meetingInvite, openSmsMeeting } from "./RingRxSmsMeet";

const createDialog = vi.hoisted(() => vi.fn());
const startMeeting = vi.hoisted(() => vi.fn());
vi.mock("../../../Modal", () => ({ default: { createDialog } }));
vi.mock("../../../components/views/dialogs/ErrorDialog", () => ({ default: "ErrorDialog" }));
vi.mock("../../meet", () => ({ startMeeting }));

describe("a meeting with the customer", () => {
    beforeEach(() => enable());
    afterEach(() => {
        SdkConfig.reset();
        resetSmsModes();
        localStorage.clear();
        vi.clearAllMocks();
    });

    // What the dialog's buttons do, without drawing it.
    const confirm = (ok: boolean): void => {
        const props = createDialog.mock.calls[0][1];
        if (ok) SmsMeetingDialog({ ...props, onFinished: vi.fn() }).props.children[1].props.onPrimaryButtonClick();
    };

    it("asks first, and starts nothing on Cancel", () => {
        openSmsMeeting(makeRoom());
        expect(createDialog).toHaveBeenCalledWith(SmsMeetingDialog, expect.objectContaining({ customer: "Ann Lee, (555) 222-3333" }));
        confirm(false);
        expect(startMeeting).not.toHaveBeenCalled();
    });

    it("on Start, a guest meeting whose link goes to the customer as a text, even in note mode", async () => {
        setNoteMode(ROOM, true);
        const room = makeRoom();
        const sendEvent = vi.fn().mockResolvedValue({ event_id: "$x" });
        (room.client as unknown as { sendEvent: unknown }).sendEvent = sendEvent;
        openSmsMeeting(room);
        confirm(true);
        const options = startMeeting.mock.calls[0][2];
        expect(options.guest).toBe(true);

        await options.onStarted({ guest_url: "https://m.example/joinme?t=a" });

        const [roomId, , content] = sendEvent.mock.calls[0];
        expect(roomId).toBe(room.roomId);
        expect(content).toEqual({ msgtype: "m.text", body: meetingInvite("https://m.example/joinme?t=a") });
        // what the send guard does with it: a text, once
        expect(checkMessage(room.client, ROOM, content as never).msgtype).toBe("m.text");
    });

    it("names the meeting after the group in a group's room", () => {
        openSmsMeeting(makeRoom({ state: { ...STATE, group: { id: 7, name: "Front Desk", extension: "200" } } }));
        confirm(true);
        expect(startMeeting.mock.calls[0][2].title).toBe("Front Desk");
    });

    it("explains, and starts nothing, when the customer opted out of texts", () => {
        openSmsMeeting(makeRoom({ state: { ...STATE, opted_out: true } }));
        expect(createDialog).toHaveBeenCalledWith("ErrorDialog", expect.anything());
        expect(startMeeting).not.toHaveBeenCalled();
    });
});
