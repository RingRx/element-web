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

import { EventType, MsgType, type Room } from "matrix-js-sdk/src/matrix";

import Modal from "../../../Modal";
import ErrorDialog from "../../../components/views/dialogs/ErrorDialog";
import QuestionDialog from "../../../components/views/dialogs/QuestionDialog";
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
    Modal.createDialog(QuestionDialog, {
        title: "Video meeting",
        description: `Start a video meeting with ${customer} and text them the link? They wait in the lobby until you let them in.`,
        button: "Start",
        // Called from the click on Start, so the meeting's window may still open.
        onFinished: (ok?: boolean) => {
            if (!ok) return;
            void startMeeting(room, spaces, {
                guest: true,
                // The guest sees the meeting's name: the group, else the caller's name (the Engine's default).
                title: sms.group || undefined,
                onStarted: async (meeting) => {
                    if (!meeting.guest_url) throw new Error("no guest link");
                    const body = meetingInvite(meeting.guest_url);
                    allowTextOnce(room.roomId, body);
                    await room.client.sendEvent(room.roomId, EventType.RoomMessage, { msgtype: MsgType.Text, body });
                },
            });
        },
    });
}
