/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { render, screen } from "test-utils-rtl";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MatrixEvent, Room, type MatrixClient } from "matrix-js-sdk/src/matrix";

import SdkConfig from "../../../SdkConfig";
import MatrixClientContext from "../../../contexts/MatrixClientContext";
import { stubClient } from "test-utils";
import { isGroupSms } from "../matrix";
import { smsAvatarProps, smsListAvatar } from "./RingRxSmsListAvatar";

const BOT = "@ringrx-sms:rrx.test";
const GHOST = "@_sms_abc:rrx.test";
const PHONE = "mxc://rrx.test/phone";

describe("the group badge of an SMS room", () => {
    let client: MatrixClient;

    const smsRoom = (content: Record<string, unknown>, name = "", sender = BOT): Room => {
        const room = new Room(`!${Math.random()}:rrx.test`, client, client.getSafeUserId());
        room.name = name;
        room.currentState.setStateEvents([
            new MatrixEvent({
                type: "com.ringrx.sms",
                state_key: "",
                event_id: `$${Math.random()}`,
                room_id: room.roomId,
                sender,
                content: { remote: "+15552223333", did: "+15550001111", ghost: GHOST, ...content },
            }),
        ]);
        return room;
    };

    beforeEach(() => {
        SdkConfig.put({ ringrx: { sms: true } } as never);
        client = stubClient();
        client.getDomain = () => "rrx.test";
    });

    afterEach(() => SdkConfig.reset());

    it("knows a group SMS by its group, or by the name that the bridge gave it", () => {
        expect(isGroupSms(smsRoom({ group: { name: "Front Desk" } }))).toBe(true);
        expect(isGroupSms(smsRoom({}, "Front Desk, (555) 000-1111 • Group SMS • (555) 222-3333"))).toBe(true);
        expect(isGroupSms(smsRoom({}, "(555) 222-3333 • Direct SMS"))).toBe(false);
        expect(isGroupSms(smsRoom({ group: { name: "Front Desk" } }, "", "@someone:rrx.test"))).toBe(false);
        expect(isGroupSms(new Room("!plain:rrx.test", client, client.getSafeUserId()))).toBe(false);
    });

    it("shows the customer in a group SMS, and the room elsewhere", () => {
        const group = smsRoom({ group: { name: "Front Desk" } }, "Front Desk • Group SMS • (555) 222-3333");
        group.currentState.setStateEvents([
            new MatrixEvent({
                type: "m.room.member",
                state_key: GHOST,
                event_id: "$ghost",
                room_id: group.roomId,
                sender: GHOST,
                content: { membership: "join", displayname: "(555) 222-3333", avatar_url: PHONE },
            }),
        ]);
        expect(smsAvatarProps(group)).toEqual({
            oobData: { name: "(555) 222-3333", avatarUrl: PHONE, roomId: group.roomId },
        });
        // Without the customer's picture: their initials
        const bare = smsRoom({ group: { name: "Front Desk" } }, "Front Desk • Group SMS • Ann Lee");
        expect(smsAvatarProps(bare).oobData).toEqual({ name: "Ann Lee", avatarUrl: undefined, roomId: bare.roomId });

        const direct = smsRoom({}, "(555) 222-3333 • Direct SMS");
        expect(smsAvatarProps(direct, { name: "x" })).toEqual({ room: direct, oobData: { name: "x" } });
    });

    it("draws the badge on a group SMS only", () => {
        render(
            <MatrixClientContext.Provider value={client}>
                {smsListAvatar(smsRoom({ group: { name: "Front Desk" } }))}
            </MatrixClientContext.Provider>,
        );
        expect(screen.getByRole("img", { name: "Group SMS" })).toBeInTheDocument();
        expect(smsListAvatar(smsRoom({}, "(555) 222-3333 • Direct SMS"))).toBeNull();
    });
});
