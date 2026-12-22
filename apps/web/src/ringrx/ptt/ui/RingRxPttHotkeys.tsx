/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Push-to-talk keys (ptt-desktop-hotkeys.md §2, §3, §8), in the console: talk, talk straight into a
 * room, select a room, stop. Kept on this machine. The keys need Ctrl, Alt or Super, or F13–F24,
 * so that typing never transmits.
 */

import React, { type JSX, useState, useSyncExternalStore } from "react";
import { Button, Text } from "@vector-im/compound-web";

import { MatrixClientPeg } from "../../../MatrixClientPeg";
import { currentHotkeys } from "../desktop/hotkeys";
import { ACTION_LABEL, accelerator, allowed, type Action, type Binding } from "../desktop/keys";
import { usePtt } from "./hooks";

const none = (): (() => void) => () => {};
const empty: Binding[] = [];

function roomName(id?: string): string {
    return (id && MatrixClientPeg.get()?.getRoom(id)?.name) || "a room you left";
}

const row: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: "var(--cpd-space-2x)",
    flexWrap: "wrap",
};
const kbd: React.CSSProperties = {
    font: "var(--cpd-font-body-sm-semibold)",
    padding: "2px 6px",
    borderRadius: "4px",
    border: "1px solid var(--cpd-color-border-interactive-secondary)",
};

export function RingRxPttHotkeys(): JSX.Element | null {
    const hotkeys = currentHotkeys();
    const bindings = useSyncExternalStore(
        hotkeys ? (fn) => hotkeys.subscribe(fn) : none,
        () => hotkeys?.getBindings() ?? empty,
    );
    const failed = hotkeys?.getFailed();
    const state = usePtt();
    const [action, setAction] = useState<Action>("talk");
    const [room, setRoom] = useState("");
    const [keys, setKeys] = useState("");
    const [error, setError] = useState("");
    if (!hotkeys || !state) return null;

    const rooms = [...state.rooms.keys()];
    const needsRoom = action === "talk_room" || action === "select_room";
    const add = (): void => {
        const check = allowed(keys);
        if (!check.ok) return setError(check.reason);
        if (needsRoom && !room) return setError("Choose the room.");
        if (bindings.some((b) => b.keys === keys)) return setError(`${keys} is already bound.`);
        if (action === "talk_room" && bindings.filter((b) => b.action === "talk_room").length >= 30) {
            return setError("At most 30 room keys.");
        }
        hotkeys.setBindings([
            ...bindings,
            { id: crypto.randomUUID(), action, room: needsRoom ? room : undefined, keys },
        ]);
        setKeys("");
        setError("");
    };

    return (
        <section style={{ display: "grid", gap: "var(--cpd-space-2x)", marginTop: "var(--cpd-space-4x)" }}>
            <Text weight="semibold">Keys</Text>
            <Text style={{ color: "var(--cpd-color-text-secondary)" }}>
                {hotkeys.desktop
                    ? "In this window, hold a talk key to talk. With another app in front, tap it: the transmission ends when you stop talking, or at a second tap."
                    : "Hold a talk key to talk, while RingRx Chat is in front. The desktop app also has keys that work with other apps in front."}
            </Text>
            {bindings.map((b) => (
                <div key={b.id} style={{ ...row, justifyContent: "space-between" }}>
                    <span style={row}>
                        <span style={kbd}>{b.keys}</span>
                        <Text>
                            {ACTION_LABEL[b.action]}
                            {b.room ? `: ${roomName(b.room)}` : ""}
                        </Text>
                        {failed?.has(b.id) && (
                            <Text size="xs" style={{ color: "var(--cpd-color-text-critical-primary)" }}>
                                another app uses these keys
                            </Text>
                        )}
                    </span>
                    <Button
                        kind="tertiary"

                        onClick={() => hotkeys.setBindings(bindings.filter((x) => x.id !== b.id))}
                    >
                        Remove
                    </Button>
                </div>
            ))}
            <div style={row}>
                <select value={action} onChange={(e) => setAction(e.target.value as Action)} aria-label="Action">
                    {(Object.keys(ACTION_LABEL) as Action[]).map((a) => (
                        <option key={a} value={a}>
                            {ACTION_LABEL[a]}
                        </option>
                    ))}
                </select>
                {needsRoom && (
                    <select value={room} onChange={(e) => setRoom(e.target.value)} aria-label="Room">
                        <option value="">Room…</option>
                        {rooms.map((id) => (
                            <option key={id} value={id}>
                                {roomName(id)}
                            </option>
                        ))}
                    </select>
                )}
                <input
                    aria-label="Keys"
                    data-ringrx-ptt-keys=""
                    placeholder="Press the keys"
                    readOnly
                    value={keys}
                    style={{ width: "10em" }}
                    onKeyDown={(e) => {
                        if (e.key === "Tab") return;
                        e.preventDefault();
                        e.stopPropagation();
                        const accel = accelerator(e.nativeEvent);
                        if (accel) setKeys(accel);
                    }}
                />
                <Button kind="secondary" onClick={add} disabled={!keys}>
                    Add
                </Button>
            </div>
            {error && <Text style={{ color: "var(--cpd-color-text-critical-primary)" }}>{error}</Text>}
        </section>
    );
}
