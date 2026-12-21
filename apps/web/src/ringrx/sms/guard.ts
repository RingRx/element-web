/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The last check of everything that this client sends to an SMS room. It sits on client.sendEvent,
 * which every way to send goes through (the composers, files, forwarding, widgets), so a new one in
 * Element is covered too.
 *
 * It looks at the switch when the message is sent. At each Element upgrade, check that nothing slow
 * stands between Enter and sendMessage in SendMessageComposer: a switch turned in that time would
 * count. Today only the labs feature feature_msc4095_url_preview_bundle (off) does that.
 */

import { type IContent, type MatrixClient } from "matrix-js-sdk/src/matrix";

import { isNoteMode } from "./mode";
import { smsRoom } from "./matrix";
import { isFile, isWords, toNote, toText } from "./protocol";

/** Per room, one message that the user confirmed as a text in a dialog: the meeting link. */
const confirmedTexts = new Map<string, string>();

/**
 * Lets one message with exactly this body go to the customer as a text, even with the switch on
 * note: the user said "text them the link" in a dialog. Not after STOP. Used once.
 */
export function allowTextOnce(roomId: string, body: string): void {
    confirmedTexts.set(roomId, body);
}

/** What to send to a room for a message. Throws when it must not be sent. */
export function checkMessage(client: MatrixClient, roomId: string, content: IContent): IContent {
    const sms = smsRoom(client.getRoom(roomId));
    if (!sms) return content;
    if (content["m.relates_to"]?.rel_type === "m.replace") throw new Error("a text that was sent cannot be changed");
    const note = sms.optedOut || isNoteMode(roomId);
    // MMS_LAUNCH: only `note` counts. A file is never a note: the bridge would send it.
    if (isFile(content.msgtype) && (note || !sms.mms)) throw new Error("files cannot be sent in this conversation");
    if (!isWords(content.msgtype)) return content; // a note, a meeting card: the bridge sends neither
    if (content.msgtype === "m.text" && confirmedTexts.get(roomId) === content.body) {
        confirmedTexts.delete(roomId);
        if (!sms.optedOut) return toText(content);
    }
    return note ? toNote(content) : toText(content);
}

const guarded = new WeakSet<MatrixClient>();

/** Puts the check on a client. */
export function guardSends(client: MatrixClient): void {
    if (guarded.has(client)) return;
    guarded.add(client);
    const send = client.sendEvent.bind(client) as (...args: unknown[]) => ReturnType<MatrixClient["sendEvent"]>;
    // (roomId, threadId | null, type, content, txnId?) or (roomId, type, content, txnId?)
    client.sendEvent = (async (...args: unknown[]) => {
        const at = args[1] === null || (typeof args[1] === "string" && args[1].startsWith("$")) ? 2 : 1;
        if (args[at] === "m.room.message") {
            args[at + 1] = checkMessage(client, args[0] as string, args[at + 1] as IContent);
        }
        return send(...args);
    }) as MatrixClient["sendEvent"];
}
