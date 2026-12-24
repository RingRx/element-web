/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A message in an SMS room: an internal note in a box of its own, or a text with what became of it.
 */

import React, { type JSX, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
    MatrixEventEvent,
    RelationsEvent,
    type MatrixEvent,
    type Relations,
    type Room,
} from "matrix-js-sdk/src/matrix";

import { useMatrixClientContext } from "../../../contexts/MatrixClientContext";
import { TextualBodyFactory } from "../../../components/views/messages/TextualBodyFactory";
import { isNote, loadSmsReports, smsReports, smsStatus } from "../matrix";
import { type SmsStatus } from "../protocol";

/** The label of a note is part of its words. */
function Note({ mxEvent }: { mxEvent: MatrixEvent }): JSX.Element {
    return (
        <div
            className="mx_RingRxSmsNote"
            style={{
                // The theme's note colours (config.json, --ringrx-note-*), else Compound's yellow.
                padding: "var(--cpd-space-2x) var(--cpd-space-3x)",
                borderRadius: "var(--cpd-space-3x)",
                border: "1px dashed var(--ringrx-note-border, var(--cpd-color-yellow-900))",
                background: "var(--ringrx-note-background, var(--cpd-color-yellow-300))",
            }}
        >
            <TextualBodyFactory mxEvent={mxEvent} />
        </div>
    );
}

const STATUS_COLOUR: Record<SmsStatus["kind"], string> = {
    pending: "var(--cpd-color-text-secondary)",
    sent: "var(--cpd-color-text-secondary)",
    delivered: "var(--cpd-color-text-success-primary)",
    failed: "var(--cpd-color-text-critical-primary)",
    unconfirmed: "var(--cpd-color-yellow-1100)",
};

function Status({ mxEvent, room }: { mxEvent: MatrixEvent; room: Room | null }): JSX.Element | null {
    const [, setTick] = useState(0);
    const update = useCallback(() => setTick((n) => n + 1), []);

    // The bot's reports arrive as references to the message.
    useEffect(() => {
        let reports: Relations | undefined;
        const listen = (): void => {
            const now = smsReports(room, mxEvent);
            if (now !== reports) {
                reports?.off(RelationsEvent.Add, update);
                reports = now;
                reports?.on(RelationsEvent.Add, update);
            }
            update();
        };
        listen();
        // Reports the first sync dropped (after a fresh sign-in) come from the server.
        void loadSmsReports(room, mxEvent);
        mxEvent.on(MatrixEventEvent.RelationsCreated, listen);
        mxEvent.on(MatrixEventEvent.LocalEventIdReplaced, listen);
        mxEvent.on(MatrixEventEvent.Status, update);
        return () => {
            reports?.off(RelationsEvent.Add, update);
            mxEvent.off(MatrixEventEvent.RelationsCreated, listen);
            mxEvent.off(MatrixEventEvent.LocalEventIdReplaced, listen);
            mxEvent.off(MatrixEventEvent.Status, update);
        };
    }, [room, mxEvent, update]);

    // Not under a message that is only quoted in a reply.
    const ref = useRef<HTMLDivElement>(null);
    const [quoted, setQuoted] = useState(false);
    const status = smsStatus(room, mxEvent);
    useLayoutEffect(() => {
        if (ref.current?.closest(".mx_ReplyChain, .mx_ReplyPreview")) setQuoted(true);
    }, [status?.kind]);

    if (!status || quoted) return null;
    return (
        <div
            ref={ref}
            className="mx_RingRxSmsStatus"
            data-status={status.kind}
            style={{ font: "var(--cpd-font-body-xs-medium)", color: STATUS_COLOUR[status.kind] }}
        >
            {status.text}
        </div>
    );
}

/** `original`: the message as Element shows it. */
export function RingRxSmsMessage({ mxEvent, original }: { mxEvent: MatrixEvent; original?: JSX.Element }): JSX.Element {
    const room = useMatrixClientContext().getRoom(mxEvent.getRoomId());
    if (isNote(mxEvent)) return <Note mxEvent={mxEvent} />;
    return (
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
            {original}
            <Status mxEvent={mxEvent} room={room} />
        </div>
    );
}
