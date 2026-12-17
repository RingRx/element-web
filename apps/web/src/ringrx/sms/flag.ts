/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import SdkConfig from "../../SdkConfig";

/** Whether SMS rooms get their own controls (config.json "ringrx": {"sms": true}). */
export function smsEnabled(): boolean {
    const ringrx = (SdkConfig.get() as unknown as Record<string, unknown>)["ringrx"];
    return typeof ringrx === "object" && ringrx !== null && (ringrx as Record<string, unknown>)["sms"] === true;
}
