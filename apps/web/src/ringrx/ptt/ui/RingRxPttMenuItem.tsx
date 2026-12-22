/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX } from "react";
import type { Room } from "matrix-js-sdk/src/matrix";
import { MenuItem, Text } from "@vector-im/compound-web";
import MicOnIcon from "@vector-im/compound-design-tokens/assets/web/icons/mic-on";

import { useRoomPtt } from "./hooks";
import { openPttCard } from "./open";

/** Room info: "Push-to-talk", with how many are in. Opens the card. */
export function RingRxPttMenuItem({ room }: { room: Room }): JSX.Element {
    const { settings, roster } = useRoomPtt(room);
    const inCount = roster.filter((r) => r.participation !== "out").length;
    return (
        <MenuItem Icon={MicOnIcon} label="Push-to-talk" onSelect={openPttCard}>
            <Text as="span" size="sm">
                {settings ? `${inCount} in` : "Off"}
            </Text>
        </MenuItem>
    );
}
