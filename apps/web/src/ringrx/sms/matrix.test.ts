/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventStatus, type MatrixEvent, type RoomMember } from "matrix-js-sdk/src/matrix";

import SdkConfig from "../../SdkConfig";
import { BOT, GHOST, ME, enable, makeRoom, message, status } from "./fixtures";
import { canRemoveFromSms, customerName, removeFromSms, smsRoom, smsStatus } from "./matrix";

describe("matrix", () => {
    beforeEach(() => enable());
    afterEach(() => SdkConfig.reset());

    describe("smsRoom", () => {
        it("reads the state that the bot set", () => {
            expect(smsRoom(makeRoom())).toEqual({
                remote: "+15552223333",
                did: "+15550001111",
                group: null,
                ghost: GHOST,
                mms: false,
                optedOut: false,
            });
        });

        it("is null without the flag, without the state, and for state of anyone else", () => {
            expect(smsRoom(makeRoom({ state: null }))).toBeNull();
            expect(smsRoom(makeRoom({ sender: ME }))).toBeNull();
            expect(smsRoom(makeRoom({ sender: "@ringrx-sms:evil.test" }))).toBeNull();
            expect(smsRoom(null)).toBeNull();
            enable(false);
            expect(smsRoom(makeRoom())).toBeNull();
        });
    });

    it("names the customer from the room", () => {
        const room = makeRoom();
        expect(customerName(room, smsRoom(room)!)).toBe("Ann Lee, (555) 222-3333");
    });

    describe("smsStatus", () => {
        const text = { msgtype: "m.text", body: "hi" };
        const of = (children: MatrixEvent[], event = message(text)): ReturnType<typeof smsStatus> =>
            smsStatus(makeRoom({ children }), event);

        it("uses the reports of the bot only", () => {
            expect(of([status("delivered", 2)])?.kind).toBe("delivered");
            expect(of([status("delivered", 2, undefined, ME)])?.kind).toBe("pending");
        });

        it("leaves a message that is not on the server to Element", () => {
            const local = message(text);
            local.setStatus(EventStatus.SENDING);
            expect(of([], local)).toBeNull();
        });

        it("is only for what goes to the customer", () => {
            const sent = [status("sent", 1)];
            expect(of(sent, message(text, GHOST))).toBeNull();
            expect(of(sent, message({ msgtype: "com.ringrx.sms.note", body: "x" }))).toBeNull();
            expect(of(sent, message({ msgtype: "com.ringrx.meet", body: "x" }))).toBeNull();
            expect(of(sent, message({ msgtype: "m.notice", body: "x" }, BOT))).toBeNull();
            // a text sent from the portal, which the bot posts
            const elsewhere = { "msgtype": "m.text", "body": "Bob: hi", "com.ringrx.sms.sent": { text: "hi" } };
            expect(of(sent, message(elsewhere, BOT))?.kind).toBe("sent");
            expect(smsStatus(makeRoom({ state: null, children: sent }), message(text))).toBeNull();
        });
    });

    describe("removing a colleague", () => {
        const member = (userId: string, membership = "join"): RoomMember => ({ userId, membership }) as RoomMember;

        it("is for colleagues who are in the conversation", () => {
            const room = makeRoom();
            expect(canRemoveFromSms(room, member("@bob:rrx.test"))).toBe(true);
            expect(canRemoveFromSms(room, member("@bob:rrx.test", "invite"))).toBe(true);
            expect(canRemoveFromSms(room, member("@bob:rrx.test", "leave"))).toBe(false);
            for (const id of [ME, GHOST, BOT, "@ringrx:rrx.test", "@bob:other.test"]) {
                expect(canRemoveFromSms(room, member(id))).toBe(false);
            }
            expect(canRemoveFromSms(makeRoom({ state: null }), member("@bob:rrx.test"))).toBe(false);
        });

        it("asks the bot, unencrypted", async () => {
            const room = makeRoom();
            await removeFromSms(room, "@bob:rrx.test");
            expect(room.client.http.authedRequest).toHaveBeenCalledWith(
                "PUT",
                "/rooms/!sms%3Arrx.test/send/com.ringrx.sms.request/txn%2F1",
                undefined,
                { action: "remove", user_id: "@bob:rrx.test" },
                { prefix: "/_matrix/client/v3" },
            );
        });
    });
});
