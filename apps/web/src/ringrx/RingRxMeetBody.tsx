/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] The meeting card (msgtype com.ringrx.meet, see meet.ts): what it is, the dial-in
 * line, and a Join button that opens the meeting. A card with no valid meeting (or a link that
 * is not https) shows its plain text body only.
 */

import React, { type JSX, useCallback } from "react";
import { Button } from "@vector-im/compound-web";
import VideoCallIcon from "@vector-im/compound-design-tokens/assets/web/icons/video-call-solid";

import { type IBodyProps } from "../components/views/messages/IBodyProps";
import { MEET_MSGTYPE, dialInText, openMeeting, parseMeeting } from "./meet";

export default function RingRxMeetBody({ mxEvent, ref }: IBodyProps): JSX.Element {
    const content = mxEvent.getContent();
    const meeting = parseMeeting(content[MEET_MSGTYPE]);
    const ended = !!meeting && meeting.expires_at > 0 && meeting.expires_at * 1000 < Date.now();

    const onJoin = useCallback(
        (ev: React.MouseEvent) => {
            ev.preventDefault();
            if (meeting) openMeeting(meeting.join_url);
        },
        [meeting],
    );

    if (!meeting) {
        return (
            <span className="mx_RingRxMeetBody" ref={ref}>
                {typeof content.body === "string" ? content.body : ""}
            </span>
        );
    }

    const dialIn = dialInText(meeting);
    return (
        <div
            className="mx_RingRxMeetBody"
            ref={ref}
            style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "var(--cpd-space-2x)" }}
        >
            <span style={{ font: "var(--cpd-font-body-md-semibold)" }}>{ended ? "Meeting ended" : "Meeting"}</span>
            {!ended && dialIn && (
                <span style={{ color: "var(--cpd-color-text-secondary)", font: "var(--cpd-font-body-sm-regular)" }}>
                    {dialIn}
                </span>
            )}
            {!ended && (
                <Button
                    as="a"
                    href={meeting.join_url}
                    target="_blank"
                    rel="noreferrer noopener"
                    kind="primary"
                    size="sm"
                    Icon={VideoCallIcon}
                    onClick={onJoin}
                >
                    Join
                </Button>
            )}
            <span style={{ color: "var(--cpd-color-text-secondary)", font: "var(--cpd-font-body-xs-regular)" }}>
                {new URL(meeting.join_url).host}
            </span>
        </div>
    );
}
