/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] My to-dos: a private list of messages each user keeps for themselves, like pins that
 * nobody else sees. Checking one off removes it.
 *
 * With "ringrx": {"todos": true} in config.json:
 *   - "Add to my to-dos" / "Remove from my to-dos" in a message's menu (RingRxTodoMenuOption);
 *   - "My to-dos (n)" in room info opens the room's list in the right panel (RingRxTodosCard);
 *   - a "To-dos" button in the space panel opens the list across all rooms (RingRxTodosDialog).
 *
 * Storage: room account data, which only this user can read, synced to all their devices.
 *   type    com.ringrx.todo
 *   content {"items": {"<event ID>": {"added_ts": <ms>}}}
 * Event IDs only: the messages stay end-to-end encrypted in the room, and nothing readable is
 * kept on the server. The same shape as MSC2437 (private event tags), under our own type.
 * Two devices changing the list at the same moment can lose one change, as pins can.
 *
 * Hooks in upstream files (all inert without the flag):
 *   MessageContextMenu      <RingRxTodoMenuOption>
 *   RightPanelStorePhases   RingRxTodos phase; RightPanelStore: back to room info
 *   RightPanel              renders RingRxTodosCard
 *   RoomSummaryCardView     <RingRxTodosMenuItem>
 *   SpacePanel              <RingRxTodosButton>
 */

import { EventType, M_POLL_START, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";

import SdkConfig from "../SdkConfig";

export const TODO_EVENT_TYPE = "com.ringrx.todo";

interface TodoItem {
    added_ts?: number;
}

declare module "matrix-js-sdk/src/types" {
    interface RoomAccountDataEvents {
        [TODO_EVENT_TYPE]: { items: Record<string, TodoItem> };
    }
}

/** The longest preview of a message in a list. */
const PREVIEW_MAX = 200;

/** Whether to-dos are on (config.json "ringrx": {"todos": true}). */
export function todosEnabled(): boolean {
    const ringrx = (SdkConfig.get() as unknown as Record<string, unknown>)["ringrx"];
    return typeof ringrx === "object" && ringrx !== null && (ringrx as Record<string, unknown>)["todos"] === true;
}

function todoItems(room?: Room | null): Record<string, TodoItem> {
    const items = room?.getAccountData(TODO_EVENT_TYPE)?.getContent()?.items;
    return typeof items === "object" && items !== null && !Array.isArray(items) ? items : {};
}

/** The room's to-dos, in the order they were added. */
export function getTodoIds(room?: Room | null): string[] {
    const items = todoItems(room);
    return Object.keys(items)
        .filter((id) => id.startsWith("$"))
        .sort((a, b) => (items[a]?.added_ts ?? 0) - (items[b]?.added_ts ?? 0));
}

/** When the newest to-do of a room was added (0 for none). */
export function latestTodoTs(room: Room): number {
    return Math.max(0, ...Object.values(todoItems(room)).map((item) => item?.added_ts ?? 0));
}

export function isTodo(room: Room | null | undefined, eventId: string | undefined): boolean {
    return !!eventId && eventId in todoItems(room);
}

/** Messages and polls that have been sent and not deleted, as for pins. */
export function canAddTodo(event: MatrixEvent): boolean {
    const type = event.getType();
    const kind = type === EventType.RoomMessage || type === M_POLL_START.name || type === M_POLL_START.altName;
    return kind && !event.isState() && !event.isRedacted() && event.status === null && !!event.getId()?.startsWith("$");
}

/** Adds (on) or removes (off) a to-do. */
export async function setTodo(client: MatrixClient, room: Room, eventId: string, on: boolean): Promise<void> {
    const items = { ...todoItems(room) };
    if (on === eventId in items) return;
    if (on) items[eventId] = { added_ts: Date.now() };
    else delete items[eventId];
    await client.setRoomAccountData(room.roomId, TODO_EVENT_TYPE, { items });
}

/** The rooms with to-dos, the one with the newest first. Joined rooms only. */
export function roomsWithTodos(client: MatrixClient): Room[] {
    return client
        .getRooms()
        .filter((room) => room.getMyMembership() === "join" && getTodoIds(room).length > 0)
        .sort((a, b) => latestTodoTs(b) - latestTodoTs(a));
}

/** How many to-dos the user has in all joined rooms. */
export function countAllTodos(client: MatrixClient): number {
    return roomsWithTodos(client).reduce((total, room) => total + getTodoIds(room).length, 0);
}

/** One line of text for a message in a list. */
export function todoPreview(event: MatrixEvent): string {
    if (event.isRedacted()) return "Message deleted";
    if (event.isDecryptionFailure()) return "Unable to decrypt message";
    const content = event.getContent();
    const type = event.getType();
    if (type === M_POLL_START.name || type === M_POLL_START.altName) {
        return truncate(`Poll: ${pollQuestion(content)}`);
    }
    const body = typeof content.body === "string" ? content.body : "";
    const prefix = { "m.image": "Image", "m.video": "Video", "m.audio": "Audio", "m.file": "File" }[
        content.msgtype as string
    ];
    return truncate(prefix ? `${prefix}: ${body}` : body);
}

/** A poll's question, from the stable or unstable fields, or its text fallback. */
function pollQuestion(content: Record<string, unknown>): string {
    const poll = (content[M_POLL_START.name] ?? content[M_POLL_START.altName ?? ""]) as
        | { question?: Record<string, unknown> }
        | undefined;
    const question = poll?.question ?? {};
    const mText = question["m.text"];
    const text = [
        question["org.matrix.msc1767.text"],
        question.body,
        Array.isArray(mText) ? (mText[0] as { body?: unknown } | undefined)?.body : undefined,
        content["org.matrix.msc1767.text"],
        content.body,
    ].find((candidate): candidate is string => typeof candidate === "string");
    return text ? text.split("\n")[0] : "";
}

function truncate(text: string): string {
    const line = text.replace(/\s+/g, " ").trim();
    return line.length > PREVIEW_MAX ? `${line.slice(0, PREVIEW_MAX - 1)}…` : line;
}
