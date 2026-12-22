/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The console, from the space panel (module API: no patch): every room the user is in on push-to-
 * talk, which one is selected, who is talking where, what waits, and a talk button per room.
 */

import React, { type JSX } from "react";
import { Text } from "@vector-im/compound-web";

import { MatrixClientPeg } from "../../../MatrixClientPeg";
import BaseDialog from "../../../components/views/dialogs/BaseDialog";
import dis from "../../../dispatcher/dispatcher";
import { Action } from "../../../dispatcher/actions";
import { currentController } from "../controller";
import { RingRxPttButton } from "./RingRxPttButton";
import { RingRxPttHotkeys } from "./RingRxPttHotkeys";
import { displayName, usePtt } from "./hooks";

export function RingRxPttConsole({ onFinished }: { onFinished: () => void }): JSX.Element {
    const state = usePtt();
    const client = MatrixClientPeg.get();
    const rooms = state ? [...state.rooms.values()] : [];
    const status =
        !state || state.status === "off"
            ? "Off"
            : state.status === "connected"
              ? `Connected${state.transport === "websocket" ? " (WebSocket)" : ""}`
              : state.status === "failed"
                ? `Not available (${state.error})`
                : "Connecting…";
    return (
        <BaseDialog title="Push-to-talk" className="mx_RingRxPttConsole" onFinished={onFinished} fixedWidth={false}>
            <Text size="sm" style={{ color: "var(--cpd-color-text-secondary)" }}>
                {status}
                {state?.waiting ? ` · ${state.waiting} waiting` : ""}
            </Text>
            {rooms.length === 0 ? (
                <Text size="sm">You are not in any room's push-to-talk channel. Open a room's info to join one.</Text>
            ) : (
                <ul
                    style={{
                        listStyle: "none",
                        padding: 0,
                        margin: "var(--cpd-space-3x) 0",
                        display: "grid",
                        gap: "var(--cpd-space-2x)",
                    }}
                >
                    {rooms.map((info) => {
                        const room = client?.getRoom(info.room) ?? undefined;
                        const hearing = state?.hearing?.room === info.room ? state.hearing : undefined;
                        return (
                            <li
                                key={info.room}
                                style={{ display: "flex", alignItems: "center", gap: "var(--cpd-space-3x)" }}
                            >
                                <RingRxPttButton roomId={info.room} />
                                <button
                                    type="button"
                                    style={{ all: "unset", cursor: "pointer", flex: 1 }}
                                    onClick={() => void currentController()?.select(info.room)}
                                    onDoubleClick={() => {
                                        dis.dispatch({
                                            action: Action.ViewRoom,
                                            room_id: info.room,
                                            metricsTrigger: undefined,
                                        });
                                        onFinished();
                                    }}
                                >
                                    <Text weight={state?.selected === info.room ? "semibold" : "regular"}>
                                        {room?.name ?? info.room}
                                        {state?.selected === info.room && " · selected"}
                                    </Text>
                                    <Text size="xs" style={{ color: "var(--cpd-color-text-secondary)" }}>
                                        {hearing
                                            ? `${displayName(room, hearing.speaker)} is talking`
                                            : info.participation === "in_quiet"
                                              ? "In, quiet"
                                              : "In"}
                                    </Text>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
            <RingRxPttHotkeys />
        </BaseDialog>
    );
}
