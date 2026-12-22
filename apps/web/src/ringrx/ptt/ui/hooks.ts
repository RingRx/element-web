/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useSyncExternalStore } from "react";
import type { Room } from "matrix-js-sdk/src/matrix";

import { useRoomState } from "../../../hooks/useRoomState";
import { currentController, type ControllerState } from "../controller";
import { pttSettings, roster, type PttSettings, type RosterEntry } from "../matrix/matrix";

const none = (): (() => void) => () => {};
const noState = (): undefined => undefined;

/** The session as the UI sees it; undefined before the module started. */
export function usePtt(): ControllerState | undefined {
    const c = currentController();
    return useSyncExternalStore(c?.subscribe ?? none, c?.getState ?? noState);
}

export interface RoomPtt {
    settings: PttSettings | null;
    roster: RosterEntry[];
}

/** A room's PTT settings and roster, from its Matrix state. */
export function useRoomPtt(room: Room | undefined): RoomPtt {
    return (
        useRoomState(room, () => {
            const settings = pttSettings(room);
            return { settings, roster: settings && room ? roster(room, settings) : [] };
        }) ?? { settings: null, roster: [] }
    );
}

export function displayName(room: Room | undefined, userId: string): string {
    return room?.getMember(userId)?.name ?? userId;
}
