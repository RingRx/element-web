/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MatrixEvent, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";
import { EventShieldColour, EventShieldReason, type EventEncryptionInfo } from "matrix-js-sdk/src/crypto-api";

import SdkConfig from "../../SdkConfig";
import { shieldToShow } from ".";

const BOT = "@ringrx-sms:rrx.test";
const GHOST = "@_sms_abc:rrx.test";
const NONE = { shieldColour: EventShieldColour.NONE, shieldReason: null };

interface Options {
    sender?: string;
    /** The ghost that the room's state names. */
    ghost?: string;
    senderKey?: string;
    deviceKey?: string;
    signed?: boolean;
    forwarder?: string;
}

function show(reason: EventShieldReason, o: Options = {}): Promise<EventEncryptionInfo> {
    const client = {
        getDomain: () => "rrx.test",
        getRoom: () => room,
        getCrypto: () => ({
            getUserDeviceInfo: async () =>
                new Map([[BOT, new Map([["DEV", { deviceId: "DEV", getIdentityKey: () => o.deviceKey ?? "key" }]])]]),
            getDeviceVerificationStatus: async () => ({ signedByOwner: o.signed ?? true }),
        }),
    } as unknown as MatrixClient;
    const room = {
        client,
        currentState: {
            getStateEvents: () =>
                new MatrixEvent({ sender: BOT, content: { remote: "+15552223333", ghost: o.ghost ?? GHOST } }),
        },
    } as unknown as Room;
    const event = {
        getRoomId: () => "!r",
        getSender: () => o.sender ?? GHOST,
        getSenderKey: () => o.senderKey ?? "key",
        getKeyForwardingUser: () => o.forwarder,
    } as unknown as MatrixEvent;
    return shieldToShow(client, event, { shieldColour: EventShieldColour.RED, shieldReason: reason });
}

const isShown = async (reason: EventShieldReason, o?: Options): Promise<boolean> =>
    (await show(reason, o)).shieldColour !== EventShieldColour.NONE;

describe("shieldToShow", () => {
    beforeEach(() => SdkConfig.put({ ringrx: { sms: true, trust_key_backup: true } } as never));
    afterEach(() => SdkConfig.reset());

    it("hides the key backup notice, but not for a key that a colleague shared", async () => {
        expect(await show(EventShieldReason.AUTHENTICITY_NOT_GUARANTEED)).toEqual(NONE);
        expect(await isShown(EventShieldReason.AUTHENTICITY_NOT_GUARANTEED, { forwarder: "@bob:rrx.test" })).toBe(true);
    });

    it("accepts the bot's signed device for the customer of the room", async () => {
        expect(await show(EventShieldReason.MISMATCHED_SENDER)).toEqual(NONE);
    });

    it.each<[string, Options]>([
        ["a device that the bot did not sign", { signed: false }],
        ["a device that is not the bot's", { senderKey: "other" }],
        ["a colleague", { sender: "@bob:rrx.test" }],
        ["another ghost", { sender: "@_sms_other:rrx.test" }],
        ["a ghost of another server", { sender: "@_sms_abc:evil.test", ghost: "@_sms_abc:evil.test" }],
        ["a person named as the ghost", { sender: "@bob:rrx.test", ghost: "@bob:rrx.test" }],
    ])("keeps the warning for %s", async (_, options) => {
        expect(await isShown(EventShieldReason.MISMATCHED_SENDER, options)).toBe(true);
    });

    it.each([
        EventShieldReason.UNKNOWN,
        EventShieldReason.UNVERIFIED_IDENTITY,
        EventShieldReason.UNSIGNED_DEVICE,
        EventShieldReason.UNKNOWN_DEVICE,
        EventShieldReason.MISMATCHED_SENDER_KEY,
        EventShieldReason.SENT_IN_CLEAR,
        EventShieldReason.VERIFICATION_VIOLATION,
    ])("keeps every other warning (%s)", async (reason) => {
        expect(await isShown(reason)).toBe(true);
    });

    it("changes nothing without the flags", async () => {
        SdkConfig.reset();
        expect(await isShown(EventShieldReason.AUTHENTICITY_NOT_GUARANTEED)).toBe(true);
        expect(await isShown(EventShieldReason.MISMATCHED_SENDER)).toBe(true);
    });
});
