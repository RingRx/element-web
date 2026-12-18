/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * How an SMS room is called in the room list and the room header: the customer is the title, and the
 * line below says what kind it is (Direct, or Group and the group). A group SMS also has the group
 * badge on its avatar in the list (RingRxSmsListAvatar), as in the softphone.
 */

import React, { type JSX, useSyncExternalStore } from "react";
import { type Room } from "matrix-js-sdk/src/matrix";

import { titleOf } from "../matrix";
import { onSmsNamesChange, privateName, smsNamesVersion } from "../names";

/** Renders the caller again when the user's private names change. */
export function useSmsNames(): void {
    useSyncExternalStore(onSmsNamesChange, smsNamesVersion);
}

/** The title, or the room's name for a room that is not an SMS room. */
export function smsListName(room: Room): string {
    return titleOf(room, privateName)?.title ?? room.name;
}

/** The second line of a room in the list: the message preview, after what this is. */
export function smsListDetail(room: Room, preview: string | undefined): string | undefined {
    const detail = titleOf(room, privateName)?.detail;
    return detail && preview ? `${detail} • ${preview}` : (detail ?? preview);
}

/** The line below the name in the room header. */
export function RingRxSmsHeaderDetail({ room }: { room: Room }): JSX.Element | null {
    useSmsNames();
    const detail = titleOf(room, privateName)?.detail;
    if (!detail) return null;
    return (
        <div
            className="mx_RingRxSmsHeaderDetail mx_RoomHeader_truncated"
            style={{ font: "var(--cpd-font-body-sm-regular)", color: "var(--cpd-color-text-secondary)" }}
        >
            {detail}
        </div>
    );
}
