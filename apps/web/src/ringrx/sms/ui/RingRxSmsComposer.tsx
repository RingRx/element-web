/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The composer of an SMS room: the switch between a text and an internal note, and the buttons.
 */

import React, { type JSX, useEffect, useState, useSyncExternalStore } from "react";
import { UploadButton } from "@element-hq/web-shared-components";
import { RoomStateEvent, type MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";

import { useTypedEventEmitter } from "../../../hooks/useEventEmitter";
import { useRoomUploadViewModel } from "../../../viewmodels/room/RoomUploadViewModel";
import { type MenuProps } from "../../../components/structures/ContextMenu";
import { EmojiButton } from "../../../components/views/rooms/EmojiButton";
import { customerName, isNote, smsRoom } from "../matrix";
import { privateName } from "../names";
import { openAddContact } from "./RingRxSmsDialogs";
import { useSmsNames } from "./RingRxSmsTitle";
import { isNoteMode, onSmsModeChange, setNoteMode } from "../mode";
import { SMS_STATE, fromLabel, prettyNumber, type SmsRoom } from "../protocol";
import { smsRefusesFiles } from "./composer";

/** The SMS conversation of a room, kept current. Also renders again when a name changes. */
function useSmsRoom(room: Room): SmsRoom | null {
    const [, update] = useState({});
    useTypedEventEmitter(room.currentState, RoomStateEvent.Events, (event: MatrixEvent) => {
        if ([SMS_STATE, "m.room.member"].includes(event.getType())) update({});
    });
    return smsRoom(room);
}

/** Renders the caller again when the switch or the conversation of the room changes. */
export function useSmsComposer(room: Room): void {
    useSyncExternalStore(onSmsModeChange, () => isNoteMode(room.roomId));
    useSmsNames(); // the placeholder has the user's private name
    useSmsRoom(room);
}

/** Above the composer of an SMS room: where the words go. */
export function RingRxSmsBar({ room, replyToEvent }: { room: Room; replyToEvent?: MatrixEvent }): JSX.Element | null {
    const note = useSyncExternalStore(onSmsModeChange, () => isNoteMode(room.roomId));
    const sms = useSmsRoom(room);
    useSmsNames();
    const { roomId } = room;
    const optedOut = !!sms?.optedOut;

    // An answer to a note is a note. And when the customer opts in again, nothing that was being
    // written as a note turns into a text.
    const replyToNote = !!sms && isNote(replyToEvent);
    useEffect(() => {
        if (replyToNote || optedOut) setNoteMode(roomId, true);
    }, [roomId, replyToNote, optedOut, replyToEvent]);

    if (!sms) return null;
    const noteOn = note || optedOut;
    const option = (on: boolean, label: string, disabled = false): JSX.Element => (
        <button
            type="button"
            role="radio"
            aria-checked={noteOn === on}
            disabled={disabled}
            onClick={() => setNoteMode(roomId, on)}
            style={{
                font: "var(--cpd-font-body-sm-medium)",
                padding: "var(--cpd-space-1x) var(--cpd-space-3x)",
                borderRadius: "var(--cpd-radius-pill-effect)",
                border: "1px solid",
                borderColor: noteOn === on ? "transparent" : "var(--cpd-color-border-interactive-secondary)",
                cursor: disabled ? "not-allowed" : "pointer",
                color:
                    noteOn === on
                        ? "var(--cpd-color-text-on-solid-primary)"
                        : `var(--cpd-color-text-${disabled ? "disabled" : "primary"})`,
                background:
                    noteOn === on
                        ? `var(--cpd-color-${on ? "yellow-1100" : "bg-accent-rest"})`
                        : "var(--cpd-color-bg-canvas-default)",
            }}
        >
            {label}
        </button>
    );
    return (
        <div
            className="mx_RingRxSmsBar"
            style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "var(--cpd-space-2x)",
                padding: "var(--cpd-space-2x) var(--cpd-space-3x)",
                font: "var(--cpd-font-body-sm-regular)",
                color: "var(--cpd-color-text-secondary)",
                borderRadius: "var(--cpd-space-2x)",
                background: noteOn ? "var(--cpd-color-yellow-300)" : undefined,
            }}
        >
            <div role="radiogroup" aria-label="Who gets this message" style={{ display: "flex", gap: "inherit" }}>
                {option(false, "Text to customer", optedOut)}
                {option(true, "Internal note")}
            </div>
            <span aria-live="polite">
                {optedOut
                    ? "The customer opted out of texts (STOP). You can add internal notes."
                    : noteOn
                      ? "Only your team sees this. It is kept in the archive."
                      : `Goes by text to ${customerName(room, sms, privateName)} from ${fromLabel(sms)}`}
            </span>
            {customerName(room, sms, privateName) === prettyNumber(sms.remote) && (
                <button
                    type="button"
                    onClick={() => openAddContact(room)}
                    style={{
                        border: "none",
                        background: "none",
                        padding: 0,
                        cursor: "pointer",
                        font: "inherit",
                        color: "var(--cpd-color-text-action-accent)",
                        textDecoration: "underline",
                    }}
                >
                    Add to contacts
                </button>
            )}
        </div>
    );
}

interface ButtonsProps {
    room: Room;
    addEmoji: (emoji: string) => boolean;
    menuPosition?: MenuProps;
}

/** The buttons: emoji, and files when they can be sent. No stickers, polls, voice or location. */
export function RingRxSmsButtons({ room, addEmoji, menuPosition }: ButtonsProps): JSX.Element {
    const uploads = useRoomUploadViewModel();
    return (
        <>
            <EmojiButton addEmoji={addEmoji} menuPosition={menuPosition} className="mx_MessageComposer_button" />
            {!smsRefusesFiles(room) && <UploadButton vm={uploads} />}
        </>
    );
}
