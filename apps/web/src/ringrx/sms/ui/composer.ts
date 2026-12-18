/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * What the composer of an SMS room says and offers.
 */

import { type Room } from "matrix-js-sdk/src/matrix";

import { customerName, smsRoom } from "../matrix";
import { privateName } from "../names";
import { isNoteMode } from "../mode";

/** The composer's placeholder in an SMS room, or null. */
export function smsPlaceholder(room: Room): string | null {
    const sms = smsRoom(room);
    if (!sms) return null;
    return sms.optedOut || isNoteMode(room.roomId)
        ? "Internal note (the customer won't see this)…"
        : `Text message to ${customerName(room, sms, privateName)}…`;
}

/** The send button's label in an SMS room, or undefined. */
export function smsSendLabel(room: Room): string | undefined {
    const sms = smsRoom(room);
    if (!sms) return undefined;
    return sms.optedOut || isNoteMode(room.roomId) ? "Add internal note" : "Send text message";
}

/** Whether files must not be sent to this room now. As checkMessage in guard.ts. */
export function smsRefusesFiles(room: Room | null | undefined): boolean {
    const sms = smsRoom(room);
    if (!sms || !room) return false;
    return !sms.mms || sms.optedOut || isNoteMode(room.roomId);
}

/** Tells the user why a pasted or dropped file was not sent. */
export async function explainNoFiles(room: Room): Promise<void> {
    const { default: Modal } = await import("../../../Modal");
    const { default: ErrorDialog } = await import("../../../components/views/dialogs/ErrorDialog");
    Modal.createDialog(ErrorDialog, {
        title: "The file was not sent",
        description: smsRoom(room)?.mms
            ? "Files can't be added to internal notes. Switch to “Text to customer” to send one."
            : "Picture messages are not available yet in text conversations.",
    });
}
