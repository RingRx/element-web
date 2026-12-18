/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { MatrixClientPeg } from "../../MatrixClientPeg";
import { ModuleApi } from "../../modules/Api";
import { smsEnabled } from "./flag";
import { guardSends } from "./guard";
import { isSmsRoom } from "./matrix";
import { startNames } from "./names";
import { RingRxSmsMessage } from "./ui/RingRxSmsMessage";

let registered = false;

/** The event that Element is about to show. The client can change (another sign-in). */
function findEvent(roomId: string, eventId: string): MatrixEvent | undefined {
    const room = MatrixClientPeg.get()?.getRoom(roomId);
    return room?.findEventById(eventId) ?? room?.getPendingEvents().find((event) => event.getId() === eventId);
}

/** Starts the module for a client that is about to start. Does nothing with the flag off. */
export function smsInit(client: MatrixClient): void {
    if (!smsEnabled()) return;
    guardSends(client);
    startNames(client);
    if (registered) return;
    registered = true;
    // Element's own extension point for messages.
    ModuleApi.instance.customComponents.registerMessageRenderer(
        ({ type, content, roomId, eventId }) =>
            type === "m.room.message" &&
            typeof (content as { msgtype?: unknown }).msgtype === "string" && // deleted: Element's own tile
            isSmsRoom(MatrixClientPeg.get()?.getRoom(roomId)) &&
            findEvent(roomId, eventId) !== undefined,
        ({ mxEvent: { roomId, eventId } }, original) =>
            React.createElement(RingRxSmsMessage, { mxEvent: findEvent(roomId, eventId)!, original: original?.() }),
        { allowEditingEvent: false }, // a text that was sent cannot be changed
    );
}
