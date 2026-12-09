/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] The meeting card (msgtype com.ringrx.meet, see meet.ts): its name, the dial-in
 * line, and a Join button that opens the meeting in a new window, signed in for this user
 * (joinMeeting). A card with no valid meeting (or a link that is not https) shows its plain
 * text body only.
 */

import React, { type JSX, useCallback } from "react";
import { Button } from "@vector-im/compound-web";
import VideoCallIcon from "@vector-im/compound-design-tokens/assets/web/icons/video-call-solid";

import { type IBodyProps } from "../components/views/messages/IBodyProps";
import { useMatrixClientContext } from "../contexts/MatrixClientContext";
import { MEET_MSGTYPE, dialInText, joinMeeting, parseMeeting } from "./meet";

export default function RingRxMeetBody({ mxEvent, ref }: IBodyProps): JSX.Element {
    const client = useMatrixClientContext();
    const content = mxEvent.getContent();
    const meeting = parseMeeting(content[MEET_MSGTYPE]);
    const ended = !!meeting && meeting.expires_at > 0 && meeting.expires_at * 1000 < Date.now();

    const joinUrl = meeting?.join_url;
    const onJoin = useCallback(() => {
        if (joinUrl) void joinMeeting(client, joinUrl);
    }, [client, joinUrl]);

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
            <span style={{ font: "var(--cpd-font-body-md-semibold)" }}>{meeting.name || "Meeting"}</span>
            {ended && (
                <span style={{ color: "var(--cpd-color-text-secondary)", font: "var(--cpd-font-body-sm-regular)" }}>
                    This meeting has ended
                </span>
            )}
            {!ended && dialIn && (
                <span style={{ color: "var(--cpd-color-text-secondary)", font: "var(--cpd-font-body-sm-regular)" }}>
                    {dialIn}
                </span>
            )}
            {!ended && (
                // A button, not a link: the timeline's link styles override Compound's.
                <Button kind="primary" size="sm" Icon={VideoCallIcon} onClick={onJoin}>
                    Join
                </Button>
            )}
            <span style={{ color: "var(--cpd-color-text-secondary)", font: "var(--cpd-font-body-xs-regular)" }}>
                {new URL(meeting.join_url).host}
            </span>
        </div>
    );
}
