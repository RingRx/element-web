/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Help links. Upstream hard-codes element.io help anchors in a few places that
 * config.json cannot reach; those call sites use these functions instead, so every help
 * link goes where config.json says (help_url, help_encryption_url).
 */

import SdkConfig from "../SdkConfig";

/** General help (config `help_url`). */
export function helpUrl(): string | undefined {
    return SdkConfig.get("help_url");
}

/** Help on encryption, verification and recovery (config `help_encryption_url`). */
export function encryptionHelpUrl(): string | undefined {
    return SdkConfig.get("help_encryption_url") ?? helpUrl();
}
