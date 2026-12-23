/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The talk button in the room header (through Element's module API: no patch). Hold to talk; Shift+
 * click (or a long press on a touch screen is just a hold) for hands-free, which the VAD closes.
 * Space or Enter held on the focused button talks too. Shows who is speaking in the room.
 */

import React, { type JSX, useCallback, useEffect, useRef } from "react";
import { Tooltip } from "@vector-im/compound-web";
import MicOnIcon from "@vector-im/compound-design-tokens/assets/web/icons/mic-on";
import MicOnSolidIcon from "@vector-im/compound-design-tokens/assets/web/icons/mic-on-solid";
import MicOffIcon from "@vector-im/compound-design-tokens/assets/web/icons/mic-off";
import VolumeOnSolidIcon from "@vector-im/compound-design-tokens/assets/web/icons/volume-on-solid";

import { MatrixClientPeg } from "../../../MatrixClientPeg";
import { currentController } from "../controller";
import { setParticipation } from "../matrix/matrix";
import { displayName, usePtt, useRoomPtt } from "./hooks";
import { openPttCard } from "./open";

const base: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "var(--cpd-space-1x)",
    height: "32px",
    minWidth: "32px",
    padding: "0 var(--cpd-space-2x)",
    borderRadius: "16px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--cpd-color-border-interactive-secondary)",
    background: "var(--cpd-color-bg-canvas-default)",
    color: "var(--cpd-color-icon-secondary)",
    font: "var(--cpd-font-body-sm-medium)",
    cursor: "pointer",
    userSelect: "none",
    touchAction: "none",
};

const looks: Record<string, React.CSSProperties> = {
    onAir: {
        background: "var(--cpd-color-bg-critical-primary)",
        color: "var(--cpd-color-text-on-solid-primary)",
        borderColor: "transparent",
    },
    asking: { background: "var(--cpd-color-bg-subtle-primary)", color: "var(--cpd-color-text-primary)" },
    stopped: { background: "var(--cpd-color-bg-critical-subtle)", color: "var(--cpd-color-text-critical-primary)" },
    hearing: { borderColor: "var(--cpd-color-border-success-subtle)", color: "var(--cpd-color-text-success-primary)" },
    off: { opacity: 0.6, cursor: "default" },
};

const STOPPED: Record<string, string> = {
    busy: "Busy",
    refused: "Not allowed",
    revoked: "Cut off",
};

function untilText(until?: number | null): string {
    return until ? ` until ${new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "";
}

export function RingRxPttButton({ roomId }: { roomId: string }): JSX.Element | null {
    const client = MatrixClientPeg.get();
    const room = client?.getRoom(roomId) ?? undefined;
    const { settings } = useRoomPtt(room);
    const state = usePtt();
    const held = useRef(false);

    const release = useCallback(() => {
        if (!held.current) return;
        held.current = false;
        currentController()?.release();
    }, []);
    // Letting go anywhere ends the press, not only over the button.
    useEffect(() => {
        window.addEventListener("pointerup", release);
        window.addEventListener("blur", release);
        return () => {
            window.removeEventListener("pointerup", release);
            window.removeEventListener("blur", release);
        };
    }, [release]);

    if (!settings || !room || !client || !state) return null;
    const info = state.rooms.get(roomId);
    const talking = state.talking?.room === roomId ? state.talking : undefined;
    const hearing = state.hearing?.room === roomId ? state.hearing : undefined;

    // Not in the channel: one click joins (the room roster shows it, SPEC §9.2).
    if (state.status === "connected" && !info) {
        const join = (): void => {
            void setParticipation(client, roomId, "in_alert");
            currentController()?.participation(roomId, "in_alert");
        };
        return (
            <Tooltip label="Join this room's push-to-talk channel">
                <button type="button" style={base} onClick={join}>
                    <MicOnIcon width="20px" height="20px" />
                    Join PTT
                </button>
            </Tooltip>
        );
    }

    let label = "Hold to talk · Shift+click for hands-free";
    let look: React.CSSProperties = {};
    let text: string | null = null;
    let disabled = false;
    if (state.unsupported) {
        label = "This browser cannot do push-to-talk";
        disabled = true;
    } else if (state.status !== "connected") {
        label = state.status === "failed" ? `Push-to-talk unavailable (${state.error})` : "Push-to-talk is connecting…";
        disabled = true;
    } else if (state.audioFailed) {
        label = "Push-to-talk audio could not start: reload the page; if it persists, tell your administrator";
    } else if (state.micDenied) {
        label = "The microphone is blocked: allow it in the browser's site settings";
        disabled = true;
    } else if (info?.squelch) {
        label = info.squelch.auto
            ? `Paused (stuck microphone)${untilText(info.squelch.until)}: open push-to-talk to lift it`
            : `Muted by a moderator${untilText(info.squelch.until)}`;
        disabled = true;
    } else if (info && !info.can_talk) {
        label = "You can listen but not talk here";
        disabled = true;
    }
    if (talking) {
        if (talking.state === "granted") {
            look = looks.onAir;
            text = talking.remainingS ? `On air · ${talking.remainingS}s` : "On air";
        } else if (talking.state === "requesting") {
            look = looks.asking;
            text = "…";
        } else {
            look = looks.stopped;
            text = STOPPED[talking.state] ?? "Stopped";
            if (talking.by) label = `${text}: ${displayName(room, talking.by)}`;
        }
    } else if (hearing) {
        look = looks.hearing;
        text = displayName(room, hearing.speaker);
        label = `${text} is talking`;
    } else if (state.vadOpen) {
        look = looks.onAir;
        text = "Hands-free";
    }
    if (disabled) look = { ...look, ...looks.off };

    const press = (vad: boolean): void => {
        if (disabled) return;
        if (vad) {
            currentController()?.toggle(roomId);
            return;
        }
        held.current = true;
        void currentController()?.press(roomId);
    };

    const Icon = disabled
        ? MicOffIcon
        : talking?.state === "granted"
          ? MicOnSolidIcon
          : hearing
            ? VolumeOnSolidIcon
            : MicOnIcon;
    return (
        <Tooltip label={label}>
            <button
                type="button"
                aria-label={label}
                aria-disabled={disabled}
                aria-pressed={!!talking}
                style={{ ...base, ...look }}
                onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    if (disabled && info?.squelch?.auto) {
                        openPttCard();
                        return;
                    }
                    (e.target as Element).setPointerCapture?.(e.pointerId);
                    press(e.shiftKey);
                }}
                onPointerUp={release}
                onPointerCancel={release}
                onKeyDown={(e) => {
                    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
                        e.preventDefault();
                        press(e.shiftKey);
                    }
                }}
                onKeyUp={(e) => {
                    if (e.key === " " || e.key === "Enter") release();
                }}
                onContextMenu={(e) => e.preventDefault()}
            >
                <Icon width="20px" height="20px" />
                {text}
            </button>
        </Tooltip>
    );
}
