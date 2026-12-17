/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { act, render, screen } from "test-utils-rtl";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MatrixEvent, Room, type MatrixClient } from "matrix-js-sdk/src/matrix";

import SdkConfig from "../../../SdkConfig";
import MatrixClientContext from "../../../contexts/MatrixClientContext";
import { stubClient } from "test-utils";
import { isNoteMode, resetSmsModes } from "../mode";
import { SMS_NOTE_MSGTYPE } from "../protocol";
import { RingRxSmsBar } from "./RingRxSmsComposer";
import { RingRxSmsMessage } from "./RingRxSmsMessage";

const ROOM = "!sms:rrx.test";
const BOT = "@ringrx-sms:rrx.test";
const GHOST = "@_sms_abc:rrx.test";

describe("SMS rooms", () => {
    let client: MatrixClient;
    let room: Room;

    const setState = (optedOut: boolean): void => {
        room.currentState.setStateEvents([
            new MatrixEvent({
                type: "com.ringrx.sms",
                state_key: "",
                event_id: `$state${optedOut}`,
                room_id: ROOM,
                sender: BOT,
                content: { remote: "+15552223333", did: "+15550001111", ghost: GHOST, mms: false, opted_out: optedOut },
            }),
        ]);
    };

    beforeEach(() => {
        SdkConfig.put({ ringrx: { sms: true } } as never);
        client = stubClient();
        client.getDomain = () => "rrx.test";
        room = new Room(ROOM, client, client.getSafeUserId());
        client.getRoom = () => room;
        setState(false);
    });

    afterEach(() => {
        SdkConfig.reset();
        resetSmsModes();
        localStorage.clear();
    });

    const note = (): HTMLElement => screen.getByRole("radio", { name: "Internal note" });
    const text = (): HTMLElement => screen.getByRole("radio", { name: "Text to customer" });

    it("switches between a text and a note", async () => {
        render(<RingRxSmsBar room={room} />);
        expect(text()).toHaveAttribute("aria-checked", "true");
        expect(screen.getByText("Goes by text to (555) 222-3333 from (555) 000-1111")).toBeInTheDocument();
        await userEvent.click(note());
        expect(note()).toHaveAttribute("aria-checked", "true");
        expect(isNoteMode(ROOM)).toBe(true);
        await userEvent.click(text());
        expect(isNoteMode(ROOM)).toBe(false);
    });

    it("answers a note with a note, and stays there", () => {
        const reply = new MatrixEvent({ type: "m.room.message", content: { msgtype: SMS_NOTE_MSGTYPE, body: "x" } });
        const { rerender } = render(<RingRxSmsBar room={room} replyToEvent={reply} />);
        expect(note()).toHaveAttribute("aria-checked", "true");
        rerender(<RingRxSmsBar room={room} />);
        expect(note()).toHaveAttribute("aria-checked", "true");
    });

    it("allows only notes after STOP, and does not go back by itself after START", () => {
        render(<RingRxSmsBar room={room} />);
        act(() => setState(true));
        expect(text()).toBeDisabled();
        expect(note()).toHaveAttribute("aria-checked", "true");
        act(() => setState(false));
        expect(text()).toBeEnabled();
        expect(note()).toHaveAttribute("aria-checked", "true");
    });

    it("shows nothing in other rooms", () => {
        const other = new Room("!other:rrx.test", client, client.getSafeUserId());
        const { container } = render(<RingRxSmsBar room={other} />);
        expect(container).toBeEmptyDOMElement();
    });

    it("shows the status of a text as the bot's reports arrive", async () => {
        const message = new MatrixEvent({
            type: "m.room.message",
            event_id: "$text",
            room_id: ROOM,
            sender: client.getSafeUserId(),
            origin_server_ts: Date.now(),
            content: { msgtype: "m.text", body: "hi" },
        });
        const report = (id: string, status: string, ts: number, reason?: string): MatrixEvent =>
            new MatrixEvent({
                type: "com.ringrx.sms.status",
                event_id: id,
                room_id: ROOM,
                sender: BOT,
                origin_server_ts: ts,
                content: { status, reason, "m.relates_to": { rel_type: "m.reference", event_id: "$text" } },
            });
        await room.addLiveEvents([message], { addToState: false });
        render(
            <MatrixClientContext.Provider value={client}>
                <RingRxSmsMessage mxEvent={message} original={<>hi</>} />
                <blockquote className="mx_ReplyChain">
                    <RingRxSmsMessage mxEvent={message} original={<>quoted</>} />
                </blockquote>
            </MatrixClientContext.Provider>,
        );
        expect(screen.getByText("quoted")).toBeInTheDocument();
        expect(screen.getByText("Sending…")).toBeInTheDocument(); // one time: not in the quote
        await act(() => room.addLiveEvents([report("$1", "sent", 1)], { addToState: false }));
        expect(await screen.findByText("Sent")).toBeInTheDocument();
        await act(() => room.addLiveEvents([report("$2", "failed", 2, "late")], { addToState: false }));
        expect(await screen.findByText(/^Not sent: it could not be sent in time/)).toBeInTheDocument();
    });
});
