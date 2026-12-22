/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Push-to-talk: the module's only entry point. Nothing outside this folder imports anything
 * else from it (boundary.test.ts checks this). On with "ringrx": {"ptt": true} in config.json. With
 * the flag off nothing but this file and flag.ts is loaded: the rest comes in with a dynamic import
 * (ptt-implementation-plan.md §4.1).
 *
 * Design: mumble-ptt.md, ptt-implementation-plan.md. The wire protocol is SPEC.md in
 * ringrx_matrix_services/ptt-server/proto; the server is that folder.
 *
 * The parts, each using only those above it:
 *
 *   protocol/     Frames, control messages, stream framing, references. No imports at all, so another
 *                 client can take it; checked against the server's traces (protocol/testdata).
 *   session/      The session: connection, rooms, talking, hearing, receipts. Plain TypeScript; time,
 *                 the transport and the speaker are given to it.
 *   transport/    WebTransport, with WebSocket as the fallback. Browser APIs.
 *   audio/        Microphone (AudioWorklet, WebCodecs Opus), VAD, jitter buffer, speaker, cues.
 *   desktop/      Key bindings: held in the window; on the desktop also global taps, a forced release
 *                 when the screen locks, and the on-air overlay (apps/desktop/src/ringrx/ptt.ts).
 *   matrix/       Room settings, participation, squelches, recordings. matrix-js-sdk only.
 *   flag.ts, connect.ts, controller.ts  The flag; signing in (a Matrix OpenID token); the parts put together.
 *   ui/           What is seen. React, and Element's components.
 *   init.ts       Starts the module, and registers with Element's module API: the talk button in the
 *                 room header, recordings in the timeline, the console in the space panel.
 *
 * The hooks in upstream files, all of them. A change that needs another one adds it here, in
 * boundary.test.ts and in ringrx/CUSTOMIZATIONS.md:
 *
 *   1 Lifecycle.ts                       pttInit: starts the module for the signed-in client
 *   2 RoomSummaryCardView.tsx            "Push-to-talk" in room info (RingRxPttMenuItem)
 *   3 RightPanel.tsx                     the card (RingRxPttCard)
 *   4 RightPanelStorePhases.ts           the card's phase, RingRxPtt
 *   5 RightPanelStore.ts                 its way back to room info
 *
 * The plan's other hooks are not needed: the header button, the space panel entry and the recording
 * body go through Element's module API, and the settings are in the card (no settings tab). The
 * participation and settings events are hidden in the timeline as unknown state events are.
 */

import React, { type JSX, useEffect, useState } from "react";
import type { MatrixClient, Room } from "matrix-js-sdk/src/matrix";

import { pttEnabled } from "./flag";

export { pttEnabled } from "./flag";

/** Starts push-to-talk for a client that is about to start. Does nothing with the flag off. */
export function pttInit(client: MatrixClient): void {
    if (!pttEnabled()) return;
    void import("./init").then((m) => m.start(client));
}

/** A component from ui/, loaded on first render, and only with the flag on. */
function later<P extends object>(
    load: () => Promise<(props: P) => JSX.Element | null>,
): (props: P) => JSX.Element | null {
    let loaded: ((props: P) => JSX.Element | null) | undefined;
    return function RingRxPttLater(props: P): JSX.Element | null {
        const [Component, setComponent] = useState(() => loaded);
        useEffect(() => {
            if (Component || !pttEnabled()) return;
            let live = true;
            void load().then((c) => {
                loaded = c;
                if (live) setComponent(() => c);
            });
            return () => {
                live = false;
            };
        }, [Component]);
        return Component ? React.createElement(Component, props) : null;
    };
}

/** Room info: "Push-to-talk (n in)". */
export const RingRxPttMenuItem = later<{ room: Room }>(() =>
    import("./ui/RingRxPttMenuItem").then((m) => m.RingRxPttMenuItem),
);

/** The room's push-to-talk card in the right panel. */
export const RingRxPttCard = later<{ room: Room; onClose: () => void }>(() =>
    import("./ui/RingRxPttCard").then((m) => m.RingRxPttCard),
);
