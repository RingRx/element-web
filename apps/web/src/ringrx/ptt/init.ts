/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Starts the module for a signed-in client: the session, and Element's extension points (module
 * API, no patches): the talk button in the room header, recordings in the timeline, the console in
 * the space panel. Loaded by index.ts only when the flag is on.
 */

import React from "react";
import { HttpApiEvent, type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";
import MicOnIcon from "@vector-im/compound-design-tokens/assets/web/icons/mic-on";

import { MatrixClientPeg } from "../../MatrixClientPeg";
import Modal from "../../Modal";
import { ModuleApi } from "../../modules/Api";
import { controllerFor, stopController } from "./controller";
import { startHotkeys, stopHotkeys } from "./desktop/hotkeys";
import { TRANSMISSION_KEY, transmissionOf } from "./matrix/matrix";
import { RingRxPttButton } from "./ui/RingRxPttButton";
import { RingRxPttConsole } from "./ui/RingRxPttConsole";
import { RingRxPttRecording } from "./ui/RingRxPttRecording";

let registered = false;

function findEvent(roomId: string, eventId: string): MatrixEvent | undefined {
    return MatrixClientPeg.get()?.getRoom(roomId)?.findEventById(eventId);
}

function register(): void {
    if (registered) return;
    registered = true;
    const api = ModuleApi.instance;
    api.extras.addRoomHeaderButtonCallback((roomId) =>
        React.createElement(RingRxPttButton, { roomId, key: "ringrx-ptt" }),
    );
    api.customComponents.registerMessageRenderer(
        ({ type, content, roomId, eventId }) => {
            if (type !== "m.room.message" || typeof content[TRANSMISSION_KEY] !== "object") {
                return false;
            }
            const event = findEvent(roomId, eventId);
            return !!event && transmissionOf(event) !== null;
        },
        ({ mxEvent: { roomId, eventId } }, original) => {
            const client = MatrixClientPeg.get();
            return React.createElement(RingRxPttRecording, {
                mxEvent: findEvent(roomId, eventId)!,
                room: client?.getRoom(roomId) ?? undefined,
                me: client?.getUserId() ?? undefined,
                original: original?.(),
            });
        },
    );
    api.extras.setSpacePanelItem("ringrx-ptt", {
        label: "Push-to-talk",
        tooltip: "Push-to-talk",
        icon: React.createElement(MicOnIcon),
        onSelected: () => Modal.createDialog(RingRxPttConsole, {}),
    });
}

/** Starts push-to-talk for a client that is about to start. */
export function start(client: MatrixClient): void {
    register();
    startHotkeys(controllerFor(client));
    client.once(HttpApiEvent.SessionLoggedOut, () => {
        stopHotkeys();
        stopController();
    });
}
