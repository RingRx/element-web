/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] My to-dos (see todos.ts): the message menu option, the room info entry, the room's
 * list in the right panel, and the list across all rooms (a dialog from the space panel).
 * Every piece renders nothing unless to-dos are on.
 */

import React, { type JSX, useCallback, useMemo } from "react";
import { type MatrixClient, type MatrixEvent, type Room, RoomEvent } from "matrix-js-sdk/src/matrix";
import { logger as rootLogger } from "matrix-js-sdk/src/logger";
import { IconButton, MenuItem, Text, Tooltip } from "@vector-im/compound-web";
import CheckCircleIcon from "@vector-im/compound-design-tokens/assets/web/icons/check-circle";
import CheckIcon from "@vector-im/compound-design-tokens/assets/web/icons/check";
import VisibilityOnIcon from "@vector-im/compound-design-tokens/assets/web/icons/visibility-on";
import classNames from "classnames";

import { MatrixClientPeg } from "../MatrixClientPeg";
import MatrixClientContext, { useMatrixClientContext } from "../contexts/MatrixClientContext";
import { useEventEmitterState } from "../hooks/useEventEmitter";
import { useFetchedPinnedEvents } from "../hooks/usePinnedEvents";
import dis from "../dispatcher/dispatcher";
import { Action } from "../dispatcher/actions";
import { type ViewRoomPayload } from "../dispatcher/payloads/ViewRoomPayload";
import RightPanelStore from "../stores/right-panel/RightPanelStore";
import { RightPanelPhases } from "../stores/right-panel/RightPanelStorePhases";
import Modal from "../Modal";
import { getUserNameColorClass } from "../utils/FormattingUtils";
import MemberAvatar from "../components/views/avatars/MemberAvatar";
import RoomAvatar from "../components/views/avatars/RoomAvatar";
import BaseCard from "../components/views/right_panel/BaseCard";
import EmptyState from "../components/views/right_panel/EmptyState";
import BaseDialog from "../components/views/dialogs/BaseDialog";
import ErrorDialog from "../components/views/dialogs/ErrorDialog";
import Spinner from "../components/views/elements/Spinner";
import { IconizedContextMenuOption } from "../components/views/context_menus/IconizedContextMenu";
import {
    canAddTodo,
    countAllTodos,
    getTodoIds,
    isTodo,
    roomsWithTodos,
    setTodo,
    todoPreview,
    todosEnabled,
} from "./todos";

const logger = rootLogger.getChild("ringrx-todos");

const EMPTY_DESCRIPTION = "Choose “Add to my to-dos” in a message’s menu. Only you can see this list.";

/** Adds or removes a to-do, explaining a failure. */
async function updateTodo(client: MatrixClient, room: Room, eventId: string, on: boolean): Promise<void> {
    try {
        await setTodo(client, room, eventId, on);
    } catch (e) {
        logger.warn(`could not update to-dos in ${room.roomId}: ${e instanceof Error ? e.message : String(e)}`);
        Modal.createDialog(ErrorDialog, {
            title: "Couldn't update your to-dos",
            description: "Check your connection and try again.",
        });
    }
}

/** The room's to-do event IDs, kept the same array while they do not change. */
export function useTodoIds(room?: Room | null): string[] {
    const read = useCallback(() => getTodoIds(room).join(" "), [room]);
    const key = useEventEmitterState(room ?? undefined, RoomEvent.AccountData, read);
    return useMemo(() => (key ? key.split(" ") : []), [key]);
}

/** The rooms with to-dos, the newest first, following changes from any device. */
function useRoomsWithTodos(client: MatrixClient): Room[] {
    const read = useCallback(
        () =>
            roomsWithTodos(client)
                .map((room) => `${room.roomId}:${getTodoIds(room).length}`)
                .join(" "),
        [client],
    );
    const key = useEventEmitterState(client, RoomEvent.AccountData, read);
    return useMemo(
        () =>
            key
                .split(" ")
                .filter(Boolean)
                .map((entry) => client.getRoom(entry.slice(0, entry.lastIndexOf(":"))))
                .filter((room): room is Room => !!room),
        [client, key],
    );
}

/** "Add to my to-dos" / "Remove from my to-dos" in a message's menu. */
export function RingRxTodoMenuOption({
    mxEvent,
    closeMenu,
}: {
    mxEvent: MatrixEvent;
    closeMenu: () => void;
}): JSX.Element | null {
    if (!todosEnabled() || !canAddTodo(mxEvent)) return null;
    const client = MatrixClientPeg.safeGet();
    const room = client.getRoom(mxEvent.getRoomId());
    const eventId = mxEvent.getId();
    if (!room || !eventId) return null;
    const on = isTodo(room, eventId);
    return (
        <IconizedContextMenuOption
            icon={<CheckCircleIcon />}
            label={on ? "Remove from my to-dos" : "Add to my to-dos"}
            onClick={() => {
                void updateTodo(client, room, eventId, !on);
                closeMenu();
            }}
        />
    );
}

/** "My to-dos (n)" in room info: opens the room's list in the right panel. */
export function RingRxTodosMenuItem({ room }: { room: Room }): JSX.Element | null {
    const count = useTodoIds(room).length;
    if (!todosEnabled()) return null;
    return (
        <MenuItem
            Icon={CheckCircleIcon}
            label="My to-dos"
            onSelect={() => RightPanelStore.instance.pushCard({ phase: RightPanelPhases.RingRxTodos }, true)}
        >
            <Text as="span" size="sm">
                {count}
            </Text>
        </MenuItem>
    );
}

/** One to-do: who sent it, a line of its text, Done (removes it) and View in timeline. */
function RingRxTodoItem({
    event,
    room,
    onViewed,
}: {
    event: MatrixEvent;
    room: Room;
    onViewed?: () => void;
}): JSX.Element {
    const client = useMatrixClientContext();
    const sender = event.getSender() ?? "";
    const name = event.sender?.name || sender;
    const eventId = event.getId()!;

    const onDone = useCallback(() => void updateTodo(client, room, eventId, false), [client, room, eventId]);
    const onView = useCallback(() => {
        dis.dispatch<ViewRoomPayload>({
            action: Action.ViewRoom,
            event_id: eventId,
            highlighted: true,
            room_id: room.roomId,
            metricsTrigger: undefined,
        });
        onViewed?.();
    }, [eventId, room, onViewed]);

    return (
        <li
            className="mx_RingRxTodoItem"
            style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "var(--cpd-space-3x)",
                padding: "var(--cpd-space-2x) 0",
            }}
        >
            <IconButton size="28px" tooltip="Done" aria-label="Done" onClick={onDone}>
                <CheckIcon />
            </IconButton>
            <MemberAvatar member={event.sender} fallbackUserId={sender} size="24px" />
            <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
                <span
                    className={classNames(getUserNameColorClass(sender))}
                    style={{ font: "var(--cpd-font-body-sm-semibold)" }}
                >
                    {name}
                </span>
                <span style={{ font: "var(--cpd-font-body-md-regular)", overflowWrap: "anywhere" }}>
                    {todoPreview(event)}
                </span>
            </div>
            <IconButton size="28px" tooltip="View in timeline" aria-label="View in timeline" onClick={onView}>
                <VisibilityOnIcon />
            </IconButton>
        </li>
    );
}

/** The to-dos of one room, loaded and decrypted as pins are. */
function RoomTodoList({ room, onViewed }: { room: Room; onViewed?: () => void }): JSX.Element {
    const ids = useTodoIds(room);
    const events = useFetchedPinnedEvents(room, ids);
    if (ids.length && !events.length) return <Spinner />;
    return (
        <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {events.map((event) => (
                <RingRxTodoItem key={event.getId()} event={event} room={room} onViewed={onViewed} />
            ))}
        </ul>
    );
}

/** The room's to-dos in the right panel (RightPanelPhases.RingRxTodos). */
export function RingRxTodosCard({ room, onClose }: { room: Room; onClose: () => void }): JSX.Element {
    const count = useTodoIds(room).length;
    return (
        <BaseCard header={`My to-dos (${count})`} className="mx_RingRxTodosCard" onClose={onClose}>
            <div style={{ padding: "0 var(--cpd-space-4x)" }}>
                {count ? (
                    <RoomTodoList room={room} />
                ) : (
                    <EmptyState Icon={CheckCircleIcon} title="No to-dos" description={EMPTY_DESCRIPTION} />
                )}
            </div>
        </BaseCard>
    );
}

/** The to-dos across all rooms, grouped by room, the room with the newest first. */
export function RingRxTodosDialog({ onFinished }: { onFinished: () => void }): JSX.Element {
    const client = MatrixClientPeg.safeGet();
    return (
        <MatrixClientContext.Provider value={client}>
            <BaseDialog title="My to-dos" className="mx_RingRxTodosDialog" onFinished={onFinished} fixedWidth={false}>
                <AllTodos client={client} onViewed={onFinished} />
            </BaseDialog>
        </MatrixClientContext.Provider>
    );
}

function AllTodos({ client, onViewed }: { client: MatrixClient; onViewed: () => void }): JSX.Element {
    const rooms = useRoomsWithTodos(client);
    if (!rooms.length) {
        return <EmptyState Icon={CheckCircleIcon} title="No to-dos" description={EMPTY_DESCRIPTION} />;
    }
    return (
        <div
            style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--cpd-space-4x)",
                minWidth: "min(560px, 80vw)",
            }}
        >
            {rooms.map((room) => (
                <section key={room.roomId}>
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--cpd-space-2x)" }}>
                        <RoomAvatar room={room} size="20px" />
                        <Text as="span" size="md" weight="semibold">
                            {room.name}
                        </Text>
                    </div>
                    <RoomTodoList room={room} onViewed={onViewed} />
                </section>
            ))}
        </div>
    );
}

/** "To-dos (n)" in the space panel, above settings: opens the list across all rooms. */
export function RingRxTodosButton({ isPanelCollapsed }: { isPanelCollapsed: boolean }): JSX.Element | null {
    const client = MatrixClientPeg.safeGet();
    const read = useCallback(() => countAllTodos(client), [client]);
    const count = useEventEmitterState(client, RoomEvent.AccountData, read);
    if (!todosEnabled()) return null;

    const label = count ? `To-dos (${count})` : "To-dos";
    const open = (): void => {
        Modal.createDialog(RingRxTodosDialog, {});
    };
    // Styled as the settings button below it (mx_QuickSettingsButton).
    const button = (
        <IconButton
            aria-label={label}
            className={classNames("mx_QuickSettingsButton", { expanded: !isPanelCollapsed })}
            onClick={open}
        >
            <>
                <CheckCircleIcon />
                {!isPanelCollapsed && (
                    <Text className="mx_QuickSettingsButton_label" as="span" size="md">
                        {label}
                    </Text>
                )}
            </>
        </IconButton>
    );
    return isPanelCollapsed ? (
        <Tooltip label={label} placement="right">
            {button}
        </Tooltip>
    ) : (
        button
    );
}
