/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import SdkConfig from "../../SdkConfig";

/** Whether push-to-talk is on (config.json "ringrx": {"ptt": true}). Off: nothing of it loads. */
export function pttEnabled(): boolean {
    const ringrx = (SdkConfig.get() as unknown as Record<string, unknown>)["ringrx"];
    return typeof ringrx === "object" && ringrx !== null && (ringrx as Record<string, unknown>)["ptt"] === true;
}
