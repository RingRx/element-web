/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The avatar of a group SMS: the customer's, as the title is. The customer is the user that the
 * bridge made for them, whose picture is a phone; without one, their initials. In the room list it
 * has the softphone's group badge (two people, green, at the bottom right: .chat-group-badge in the
 * softphone, .txt-group-badge in the portal), in the slot and with the mask that Element uses for its
 * own room icons, so it needs no CSS of its own. The header shows the same avatar, without the badge.
 */

import React, { type JSX } from "react";
import { type Room } from "matrix-js-sdk/src/matrix";
import { Tooltip } from "@vector-im/compound-web";
import { Flex } from "@element-hq/web-shared-components";

import RoomAvatar from "../../../components/views/avatars/RoomAvatar";
import { type IOOBData } from "../../../stores/ThreepidInviteStore";
import { customerAvatarUrl, isGroupSms } from "../matrix";
import { smsListName } from "./RingRxSmsTitle";

const LABEL = "Group SMS";

type AvatarData = IOOBData & { roomId?: string };

/**
 * What a RoomAvatar of `room` is given: in a group SMS the customer instead of the room, otherwise
 * the room (and `oobData`) as they are.
 */
export function smsAvatarProps(room: Room, oobData?: AvatarData): { room?: Room; oobData?: AvatarData } {
    if (!isGroupSms(room)) return { room, oobData };
    return { oobData: { name: smsListName(room), avatarUrl: customerAvatarUrl(room), roomId: room.roomId } };
}

/** The softphone's icon: two people. */
function GroupIcon(): JSX.Element {
    return (
        <svg
            width="16px"
            height="16px"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--cpd-color-icon-success-primary)"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="mx_RoomAvatarView_icon mx_RingRxSmsGroupBadge"
            role="img"
            aria-label={LABEL}
        >
            <circle cx="9" cy="8" r="3.5" />
            <path d="M2.5 20.5c0-3.8 2.9-6 6.5-6s6.5 2.2 6.5 6" />
            <path d="M15.5 4.8a3.3 3.3 0 0 1 0 6.4" />
            <path d="M18 14.8c2.2.6 3.5 2.6 3.5 5.7" />
        </svg>
    );
}

/** The avatar of a group SMS with its badge, or null for any other room (Element's own then). */
export function smsListAvatar(room: Room): JSX.Element | null {
    if (!isGroupSms(room)) return null;
    return (
        <Flex className="mx_RoomAvatarView">
            <RoomAvatar
                {...smsAvatarProps(room)}
                className="mx_RoomAvatarView_RoomAvatar mx_RoomAvatarView_RoomAvatar_icon"
                size="32px"
            />
            <Tooltip label={LABEL}>
                <GroupIcon />
            </Tooltip>
        </Flex>
    );
}
