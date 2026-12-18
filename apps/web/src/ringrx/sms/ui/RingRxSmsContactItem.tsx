/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * "Add to contacts" in the customer's profile, in place of "Send message": the customer is a phone
 * number, and a chat with the SMS stand-in user would make a room that nobody reads.
 */

import React, { type JSX } from "react";
import { MenuItem } from "@vector-im/compound-web";
import UserAddIcon from "@vector-im/compound-design-tokens/assets/web/icons/user-add";
import { type Room } from "matrix-js-sdk/src/matrix";

import { smsNeedsContact } from "../names";
import { openAddContact } from "./RingRxSmsDialogs";
import { useSmsNames } from "./RingRxSmsTitle";

export function RingRxSmsContactItem({ room }: { room: Room }): JSX.Element | null {
    useSmsNames();
    if (!smsNeedsContact(room)) return null;
    return (
        <MenuItem
            role="button"
            onSelect={(ev) => {
                ev.preventDefault();
                openAddContact(room);
            }}
            label="Add to contacts"
            Icon={UserAddIcon}
        />
    );
}
