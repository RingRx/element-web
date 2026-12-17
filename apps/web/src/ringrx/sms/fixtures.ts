/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Made-up rooms and events, for the tests of this module. */

import { vi } from "vitest";
import { MatrixEvent, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import SdkConfig from "../../SdkConfig";

export const ME = "@jane:rrx.test";
export const BOT = "@ringrx-sms:rrx.test";
export const GHOST = "@_sms_abc:rrx.test";
export const ROOM = "!sms:rrx.test";

export interface RoomOptions {
    state?: Record<string, unknown> | null;
    sender?: string;
    children?: MatrixEvent[];
    ghostName?: string;
}

export const STATE = {
    account_id: 1,
    did: "+15550001111",
    remote: "+15552223333",
    ghost: GHOST,
    mms: false,
    opted_out: false,
};

export function makeRoom({
    state = STATE,
    sender = BOT,
    children = [],
    ghostName = "Ann Lee",
}: RoomOptions = {}): Room {
    const request = vi.fn().mockResolvedValue({});
    const client = {
        getDomain: () => "rrx.test",
        getSafeUserId: () => ME,
        makeTxnId: () => "txn/1",
        http: { authedRequest: request },
    } as unknown as MatrixClient;
    const room = {
        roomId: ROOM,
        client,
        getMyMembership: () => "join",
        getMember: (id: string) => (id === GHOST ? { rawDisplayName: ghostName } : null),
        relations: { getChildEventsForEvent: () => ({ getRelations: () => children }) },
        currentState: {
            getStateEvents: (type: string) =>
                state && type === "com.ringrx.sms" ? new MatrixEvent({ type, sender, content: state }) : null,
        },
    } as unknown as Room;
    (client as unknown as { getRoom: unknown }).getRoom = () => room;
    return room;
}

export function message(content: Record<string, unknown>, sender = ME, ts = Date.now()): MatrixEvent {
    return new MatrixEvent({
        type: "m.room.message",
        event_id: "$text",
        room_id: ROOM,
        sender,
        content,
        origin_server_ts: ts,
    });
}

export function status(value: string, ts: number, reason?: string, sender = BOT): MatrixEvent {
    return new MatrixEvent({
        type: "com.ringrx.sms.status",
        sender,
        origin_server_ts: ts,
        content: { status: value, reason },
    });
}

export function enable(on = true): void {
    SdkConfig.put({ ringrx: { sms: on } } as never);
}
