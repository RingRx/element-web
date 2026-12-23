/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The room's push-to-talk card in the right panel: turning it on (admins), my participation, who is
 * in (public to the room, SPEC §9.2), who is live and on air, moderator actions (cut, mute, remove,
 * lift), my automatic squelch, and the settings (admins).
 */

import React, { type JSX, useState } from "react";
import type { MatrixClient, Room } from "matrix-js-sdk/src/matrix";
import { Button, Text } from "@vector-im/compound-web";
import MicOnIcon from "@vector-im/compound-design-tokens/assets/web/icons/mic-on";

import { useMatrixClientContext } from "../../../contexts/MatrixClientContext";
import BaseCard from "../../../components/views/right_panel/BaseCard";
import EmptyState from "../../../components/views/right_panel/EmptyState";
import MemberAvatar from "../../../components/views/avatars/MemberAvatar";
import Modal from "../../../Modal";
import ErrorDialog from "../../../components/views/dialogs/ErrorDialog";
import { currentController } from "../controller";
import {
    disablePtt,
    enablePtt,
    mayConfigure,
    mayModerate,
    setParticipation,
    setSquelch,
    updateSettings,
    type PttSettings,
} from "../matrix/matrix";
import type { FloorMode, Participation } from "../protocol/control";
import { displayName, usePtt, useRoomPtt } from "./hooks";

const PARTICIPATION_LABEL: Record<Participation, string> = {
    in_alert: "In",
    in_quiet: "In, quiet",
    out: "Out",
};

const FLOOR_LABEL: Record<FloorMode, string> = {
    single: "One at a time",
    open: "Anyone, together",
    priority: "One at a time; senior staff can break in",
};

const MUTE_MINUTES = 15;

function fail(title: string): (err: unknown) => void {
    return (err) => Modal.createDialog(ErrorDialog, { title, description: String((err as Error)?.message ?? err) });
}

const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: "var(--cpd-space-2x)" };
const section: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "var(--cpd-space-2x)",
    padding: "var(--cpd-space-3x) 0",
};
const muted: React.CSSProperties = { color: "var(--cpd-color-text-secondary)" };

function StatusLine(): JSX.Element | null {
    const state = usePtt();
    if (!state) return null;
    let text: string | null = null;
    if (state.unsupported) text = "This browser cannot do push-to-talk. Use RingRx Chat for desktop, Chrome or Edge.";
    else if (state.status === "connecting" || state.status === "reconnecting") text = "Connecting…";
    else if (state.status === "failed") text = `Push-to-talk is not available for you (${state.error}).`;
    else if (state.audioFailed)
        text = "Push-to-talk audio could not start. Reload the page; if it persists, tell your administrator.";
    else if (state.micDenied) text = "The microphone is blocked. Allow it in the browser's site settings to talk.";
    return text ? <Text style={muted}>{text}</Text> : null;
}

function TurnOn({ room }: { room: Room }): JSX.Element {
    const client = useMatrixClientContext();
    const [def, setDef] = useState<Participation>("in_alert");
    const [busy, setBusy] = useState(false);
    if (!mayConfigure(room, client)) {
        return <EmptyState Icon={MicOnIcon} title="Push-to-talk is off" description="A room admin can turn it on." />;
    }
    return (
        <div style={section}>
            <EmptyState
                Icon={MicOnIcon}
                title="Push-to-talk is off"
                description="Turn it on to talk to everyone in this room at the press of a button. Each transmission is also posted here as a voice message, so nothing is missed."
            />
            <label style={row}>
                <Text>New members are</Text>
                <select value={def} onChange={(e) => setDef(e.target.value as Participation)}>
                    <option value="in_alert">in</option>
                    <option value="in_quiet">in, quiet</option>
                    <option value="out">out until they join</option>
                </select>
            </label>
            <Button
                kind="primary"

                disabled={busy}
                onClick={() => {
                    setBusy(true);
                    enablePtt(client, room, { participation_default: def })
                        .catch(fail("Could not turn on push-to-talk"))
                        .finally(() => setBusy(false));
                }}
            >
                Turn on push-to-talk
            </Button>
        </div>
    );
}

function Mine({ room, current }: { room: Room; current: Participation }): JSX.Element {
    const client = useMatrixClientContext();
    const set = (state: Participation): void => {
        currentController()?.participation(room.roomId, state);
        setParticipation(client, room.roomId, state).catch(fail("Could not change your push-to-talk setting"));
    };
    return (
        <div style={section} role="radiogroup" aria-label="You">
            <Text weight="semibold">You</Text>
            {(["in_alert", "in_quiet", "out"] as Participation[]).map((p) => (
                <label key={p} style={row}>
                    <input type="radio" name={`ptt-${room.roomId}`} checked={current === p} onChange={() => set(p)} />
                    <Text>
                        {PARTICIPATION_LABEL[p]}
                        <span style={muted}>
                            {p === "in_alert" && " — hear it and be alerted"}
                            {p === "in_quiet" && " — hear it, no alerts"}
                            {p === "out" && " — the recordings are still in the room"}
                        </span>
                    </Text>
                </label>
            ))}
        </div>
    );
}

function AutoSquelch({ room }: { room: Room }): JSX.Element | null {
    const state = usePtt();
    const info = state?.rooms.get(room.roomId);
    if (!info?.squelch?.auto) return null;
    return (
        <div style={{ ...section, ...row, flexWrap: "wrap" }}>
            <Text>Your talk button was paused: the microphone seemed stuck on.</Text>
            <Button kind="secondary" onClick={() => currentController()?.session.liftAutoSquelch(room.roomId)}>
                It's fine, let me talk
            </Button>
        </div>
    );
}

/** A moderator's action: at once through the session, and durably as room state (SPEC §6.5). */
function moderate(client: MatrixClient, room: Room, user: string, action: "cut" | "squelch" | "evict" | "lift"): void {
    const session = currentController()?.session;
    if (action === "cut") {
        session?.moderate(room.roomId, "cut", user);
        return;
    }
    const until = action === "squelch" ? Date.now() + MUTE_MINUTES * 60000 : null;
    session?.moderate(room.roomId, action, user, until ?? undefined);
    const mode = action === "squelch" ? "talk" : action === "evict" ? "all" : "none";
    setSquelch(client, room.roomId, user, mode, until).catch(fail("Could not change push-to-talk for this person"));
}

function People({ room, settings }: { room: Room; settings: PttSettings }): JSX.Element {
    const client = useMatrixClientContext();
    const { roster } = useRoomPtt(room);
    const state = usePtt();
    const presence = state?.presence.get(room.roomId);
    const canModerate = mayModerate(room, client);
    const me = client.getUserId();
    const inCount = roster.filter((r) => r.participation !== "out").length;

    return (
        <div style={section}>
            <Text weight="semibold">
                People · {inCount} in{settings.floor !== "single" && ` · ${FLOOR_LABEL[settings.floor]}`}
            </Text>
            {roster.map((r) => {
                const member = room.getMember(r.userId);
                const live = presence?.live.includes(r.userId);
                const onAir = presence?.onAir.includes(r.userId);
                return (
                    <div key={r.userId} style={{ ...row, justifyContent: "space-between" }}>
                        <div style={row}>
                            {member && <MemberAvatar member={member} size="24px" />}
                            <div>
                                <Text weight={onAir ? "semibold" : "regular"}>
                                    {displayName(room, r.userId)}
                                    {onAir && " · talking"}
                                </Text>
                                <Text size="xs" style={muted}>
                                    {PARTICIPATION_LABEL[r.participation]}
                                    {live ? " · connected" : ""}
                                    {r.squelch &&
                                        (r.squelch.mode === "all"
                                            ? " · removed"
                                            : r.squelch.auto
                                              ? " · paused (stuck mic)"
                                              : " · muted")}
                                </Text>
                            </div>
                        </div>
                        {canModerate && r.userId !== me && (
                            <div style={row}>
                                {onAir && (
                                    <Button kind="secondary" onClick={() => moderate(client, room, r.userId, "cut")}>
                                        Cut
                                    </Button>
                                )}
                                {r.squelch ? (
                                    <Button kind="tertiary" onClick={() => moderate(client, room, r.userId, "lift")}>
                                        Unmute
                                    </Button>
                                ) : (
                                    <>
                                        <Button
                                            kind="tertiary"
                                            onClick={() => moderate(client, room, r.userId, "squelch")}
                                        >
                                            Mute {MUTE_MINUTES} min
                                        </Button>
                                        <Button
                                            kind="tertiary"
                                            destructive
                                            onClick={() => moderate(client, room, r.userId, "evict")}
                                        >
                                            Remove
                                        </Button>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

function Settings({ room, settings }: { room: Room; settings: PttSettings }): JSX.Element | null {
    const client = useMatrixClientContext();
    if (!mayConfigure(room, client)) return null;
    const set = (patch: Partial<PttSettings>): void => {
        updateSettings(client, room, patch).catch(fail("Could not change the push-to-talk settings"));
    };
    return (
        <details style={section}>
            <summary>
                <Text as="span" weight="semibold">
                    Settings
                </Text>
            </summary>
            <label style={row}>
                <Text>Talking</Text>
                <select value={settings.floor} onChange={(e) => set({ floor: e.target.value as FloorMode })}>
                    {(Object.keys(FLOOR_LABEL) as FloorMode[]).map((f) => (
                        <option key={f} value={f}>
                            {FLOOR_LABEL[f]}
                        </option>
                    ))}
                </select>
            </label>
            <label style={row}>
                <Text>Longest transmission</Text>
                <select value={settings.max_talk_s} onChange={(e) => set({ max_talk_s: Number(e.target.value) })}>
                    {[30, 60, 120, 300].map((s) => (
                        <option key={s} value={s}>
                            {s < 60 ? `${s} s` : `${s / 60} min`}
                        </option>
                    ))}
                </select>
            </label>
            <label style={row}>
                <Text>New members are</Text>
                <select
                    value={settings.participation_default}
                    onChange={(e) => set({ participation_default: e.target.value as Participation })}
                >
                    <option value="in_alert">in</option>
                    <option value="in_quiet">in, quiet</option>
                    <option value="out">out until they join</option>
                </select>
            </label>
            <label style={row}>
                <input
                    type="checkbox"
                    checked={settings.allow_vad_close}
                    onChange={(e) => set({ allow_vad_close: e.target.checked })}
                />
                <Text>Allow hands-free (the end of speech ends the transmission)</Text>
            </label>
            <Button
                kind="secondary"

                destructive
                onClick={() => disablePtt(client, room).catch(fail("Could not turn off push-to-talk"))}
            >
                Turn off push-to-talk
            </Button>
        </details>
    );
}

export function RingRxPttCard({ room, onClose }: { room: Room; onClose: () => void }): JSX.Element {
    const client = useMatrixClientContext();
    const { settings, roster } = useRoomPtt(room);
    const me = roster.find((r) => r.userId === client.getUserId());
    return (
        <BaseCard header="Push-to-talk" className="mx_RingRxPttCard" onClose={onClose}>
            <div style={{ padding: "0 var(--cpd-space-4x)" }}>
                <StatusLine />
                {!settings ? (
                    <TurnOn room={room} />
                ) : (
                    <>
                        <AutoSquelch room={room} />
                        {me && <Mine room={room} current={me.participation} />}
                        <People room={room} settings={settings} />
                        <Settings room={room} settings={settings} />
                    </>
                )}
            </div>
        </BaseCard>
    );
}
