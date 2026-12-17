/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useState } from "react";
import { type Room, type RoomMember } from "matrix-js-sdk/src/matrix";
import { logger as rootLogger } from "matrix-js-sdk/src/logger";
import { MenuItem } from "@vector-im/compound-web";
import LeaveIcon from "@vector-im/compound-design-tokens/assets/web/icons/leave";

import Modal from "../../../Modal";
import ErrorDialog from "../../../components/views/dialogs/ErrorDialog";
import QuestionDialog from "../../../components/views/dialogs/QuestionDialog";
import { removeFromSms } from "../matrix";

const logger = rootLogger.getChild("ringrx-sms");

/** In the member panel of an SMS room: asks the bot to remove a colleague. */
export function RingRxSmsRemoveButton({ room, member }: { room: Room; member: RoomMember }): JSX.Element {
    const [asked, setAsked] = useState(false);
    const onRemove = async (): Promise<void> => {
        const { finished } = Modal.createDialog(QuestionDialog, {
            title: `Remove ${member.rawDisplayName}?`,
            description:
                "They will not see new messages in this conversation. They keep what they saw so far. " +
                "The customer is not told.",
            button: "Remove",
            danger: true,
        });
        const [confirmed] = await finished;
        if (!confirmed) return;
        setAsked(true);
        try {
            await removeFromSms(room, member.userId);
        } catch (e) {
            logger.warn(`could not ask to remove a member: ${e instanceof Error ? e.name : "error"}`);
            setAsked(false);
            Modal.createDialog(ErrorDialog, {
                title: `Couldn't remove ${member.rawDisplayName}`,
                description: "Check your connection and try again.",
            });
        }
    };
    return (
        <MenuItem
            role="button"
            onSelect={(ev) => {
                ev.preventDefault();
                void onRemove();
            }}
            disabled={asked}
            label={asked ? "Removing…" : "Remove from conversation"}
            kind="critical"
            Icon={LeaveIcon}
        />
    );
}
