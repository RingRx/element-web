/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A recording (SPEC §9.4) in the timeline: Element's own voice message, with a line above it that
 * names the speaker and says how it went, and marks it when this user missed it. Through Element's
 * message renderers (module API): no patch.
 */

import React, { type JSX, type ReactNode } from "react";
import type { MatrixEvent, Room } from "matrix-js-sdk/src/matrix";
import { Text } from "@vector-im/compound-web";

import { transmissionOf } from "../matrix/matrix";
import { displayName } from "./hooks";

const ENDED: Record<string, string> = {
    cut_timer: "cut at the time limit",
    cut_moderator: "cut by a moderator",
    preempted: "broken into",
    stuck_mic: "stopped: stuck microphone",
    lost: "connection lost",
    vad_closed: "hands-free",
};

export function RingRxPttRecording({
    mxEvent,
    room,
    me,
    original,
}: {
    mxEvent: MatrixEvent;
    room: Room | undefined;
    me: string | undefined;
    original?: ReactNode;
}): JSX.Element {
    const t = transmissionOf(mxEvent)!;
    const seconds = Math.max(1, Math.round((t.endedAt - t.startedAt) / 1000));
    const parts = [`${displayName(room, t.speaker)} · ${seconds}s`];
    if (ENDED[t.endReason]) parts.push(ENDED[t.endReason]);
    if (t.outcome && t.outcome.in > 0)
        parts.push(`heard by ${t.outcome.heard + t.outcome.delayed + t.outcome.woken} of ${t.outcome.in}`);
    const missedByMe = !!me && t.missed.includes(me);
    return (
        <div className="mx_RingRxPttRecording">
            <Text size="sm" style={{ color: "var(--cpd-color-text-secondary)" }}>
                Push-to-talk · {parts.join(" · ")}
                {missedByMe && (
                    <strong style={{ color: "var(--cpd-color-text-critical-primary)" }}> · you missed this</strong>
                )}
            </Text>
            {original}
        </div>
    );
}
