/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Which encryption warnings a message shows.
 *
 * 1. "The authenticity of this encrypted message can't be guaranteed on this device." is hidden
 *    with "ringrx": {"trust_key_backup": true}. It means that the message key came from the key
 *    backup. Every sign-in here is a new device (C50) that gets its history from the backup (C54),
 *    so it would stand on nearly all history, and teach people to ignore the warnings that count.
 *    What is given up: the one hint of a forged old message by someone who controls the server.
 *    The archive has its own copy to compare with.
 * 2. In SMS rooms the bot's device encrypts for the customer, so the sender is not the owner of
 *    the device. That is accepted only for the ghost of this room, and only from a device of our
 *    bot that the bot has signed.
 *
 * All other warnings stay. Hook: EventTileE2eViewModel.doVerifyEvent.
 */

import { EventShieldColour, EventShieldReason, type EventEncryptionInfo } from "matrix-js-sdk/src/crypto-api";
import { type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";

import SdkConfig from "../../SdkConfig";
import { encryptedBySmsBot } from "../sms/matrix"; // not the index: it brings the composer along

const NO_SHIELD: EventEncryptionInfo = { shieldColour: EventShieldColour.NONE, shieldReason: null };

/** Whether keys from the key backup show no warning (config.json "ringrx": {"trust_key_backup": true}). */
export function trustKeyBackup(): boolean {
    const ringrx = (SdkConfig.get() as unknown as Record<string, unknown>)["ringrx"];
    return (
        typeof ringrx === "object" &&
        ringrx !== null &&
        (ringrx as Record<string, unknown>)["trust_key_backup"] === true
    );
}

/** The warning to show for a message, from the one that the SDK gives. */
export async function shieldToShow(
    client: MatrixClient,
    event: MatrixEvent,
    info: EventEncryptionInfo,
): Promise<EventEncryptionInfo> {
    switch (info.shieldReason) {
        case EventShieldReason.AUTHENTICITY_NOT_GUARANTEED:
            // A key that a colleague shared has its own indicator.
            return trustKeyBackup() && !event.getKeyForwardingUser() ? NO_SHIELD : info;
        case EventShieldReason.MISMATCHED_SENDER:
            return (await encryptedBySmsBot(client, event)) ? NO_SHIELD : info;
        default:
            return info;
    }
}
