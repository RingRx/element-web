/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A meeting with the customer from a text room (sms-bridge.md decision #17). The call button asks
 * once; on Start, a RingRx Meet meeting open to guests and locked (the customer waits in the lobby
 * until staff admit them), the caller joins as host, the card is posted for colleagues, and the
 * guest link goes to the customer as a text from the room's number.
 */

import React, { type JSX } from "react";
import { EventType, MsgType, type Room } from "matrix-js-sdk/src/matrix";

import Modal from "../../../Modal";
import BaseDialog from "../../../components/views/dialogs/BaseDialog";
import ErrorDialog from "../../../components/views/dialogs/ErrorDialog";
import DialogButtons from "../../../components/views/elements/DialogButtons";
import { type SpaceLookup, startMeeting } from "../../meet";
import { allowTextOnce } from "../guard";
import { customerName, smsRoom } from "../matrix";
import { privateName } from "../names";

/** The text the customer gets. */
export function meetingInvite(url: string): string {
    return `Join our video meeting: ${url}`;
}

/** The call button of a text room. Asks first; never throws. */
export function openSmsMeeting(room: Room, spaces?: SpaceLookup): void {
    const sms = smsRoom(room);
    if (!sms) return;
    const customer = customerName(room, sms, privateName);
    if (sms.optedOut) {
        Modal.createDialog(ErrorDialog, {
            title: "Can't text the meeting link",
            description: `${customer} has opted out of texts, so the meeting link can't be sent.`,
        });
        return;
    }
    Modal.createDialog(SmsMeetingDialog, { room, spaces, customer, group: sms.group });
}

/** Starts the meeting; the guest link goes to the customer as a text. */
function startWithCustomer(room: Room, spaces: SpaceLookup | undefined, group: string | null): void {
    void startMeeting(room, spaces, {
        guest: true,
        // The guest sees the meeting's name: the group, else the caller's name (the Engine's default).
        title: group || undefined,
        onStarted: async (meeting) => {
            if (!meeting.guest_url) throw new Error("no guest link");
            const body = meetingInvite(meeting.guest_url);
            allowTextOnce(room.roomId, body);
            await room.client.sendEvent(room.roomId, EventType.RoomMessage, { msgtype: MsgType.Text, body });
        },
    });
}

/**
 * The question. Start starts the meeting in its own click, not after the dialog closes: the
 * meeting's window must open in the click, or the browser blocks it as a popup. (Modal gives a
 * dialog its own onFinished, so a callback passed in props is never called.)
 */
export function SmsMeetingDialog({
    room,
    spaces,
    customer,
    group,
    onFinished,
}: {
    room: Room;
    spaces?: SpaceLookup;
    customer: string;
    group: string | null;
    onFinished: () => void;
}): JSX.Element {
    return (
        <BaseDialog title="Video meeting" onFinished={onFinished}>
            <p>
                Start a video meeting with {customer} and text them the link? They wait in the lobby until you let them
                in.
            </p>
            <DialogButtons
                primaryButton="Start"
                onPrimaryButtonClick={() => {
                    startWithCustomer(room, spaces, group);
                    onFinished();
                }}
                onCancel={onFinished}
            />
        </BaseDialog>
    );
}
