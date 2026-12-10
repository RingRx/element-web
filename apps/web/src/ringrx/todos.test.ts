/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { afterEach, describe, expect, it, vi } from "vitest";
import { MatrixEvent, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import SdkConfig from "../SdkConfig";
import {
    TODO_EVENT_TYPE,
    canAddTodo,
    countAllTodos,
    getTodoIds,
    isTodo,
    roomsWithTodos,
    setTodo,
    todoPreview,
    todosEnabled,
} from "./todos";

function makeRoom(roomId: string, items?: unknown, membership = "join"): Room {
    return {
        roomId,
        getMyMembership: () => membership,
        getAccountData: (type: string) =>
            type === TODO_EVENT_TYPE && items !== undefined ? new MatrixEvent({ type, content: { items } }) : undefined,
    } as unknown as Room;
}

function message(content: Record<string, unknown>, extra: Partial<Record<string, unknown>> = {}): MatrixEvent {
    const event = new MatrixEvent({
        type: "m.room.message",
        event_id: "$msg",
        room_id: "!room:x",
        sender: "@bea:x",
        content,
        ...extra,
    });
    event.status = null;
    return event;
}

describe("ringrx to-dos", () => {
    afterEach(() => SdkConfig.reset());

    it("is off unless config.json turns it on", () => {
        expect(todosEnabled()).toBe(false);
        SdkConfig.put({ ringrx: { meet: true } } as never);
        expect(todosEnabled()).toBe(false);
        SdkConfig.put({ ringrx: { todos: true } } as never);
        expect(todosEnabled()).toBe(true);
    });

    it("lists a room's to-dos in the order they were added", () => {
        const room = makeRoom("!a:x", { $c: { added_ts: 3 }, $a: { added_ts: 1 }, $b: { added_ts: 2 }, junk: {} });
        expect(getTodoIds(room)).toEqual(["$a", "$b", "$c"]);
        expect(isTodo(room, "$b")).toBe(true);
        expect(isTodo(room, "$z")).toBe(false);
    });

    it("reads nothing from missing or malformed data", () => {
        expect(getTodoIds(makeRoom("!a:x"))).toEqual([]);
        expect(getTodoIds(makeRoom("!a:x", ["$a"]))).toEqual([]);
        expect(getTodoIds(makeRoom("!a:x", "nope"))).toEqual([]);
        expect(getTodoIds(undefined)).toEqual([]);
    });

    describe("canAddTodo", () => {
        it("takes sent messages and polls", () => {
            expect(canAddTodo(message({ msgtype: "m.text", body: "hi" }))).toBe(true);
            expect(canAddTodo(message({}, { type: "org.matrix.msc3381.poll.start" }))).toBe(true);
        });

        it("refuses unsent, state, other and deleted events", () => {
            const unsent = message({ body: "hi" });
            unsent.status = "sending" as never;
            expect(canAddTodo(unsent)).toBe(false);
            expect(canAddTodo(message({}, { type: "m.room.topic", state_key: "" }))).toBe(false);
            expect(canAddTodo(message({}, { type: "m.reaction" }))).toBe(false);
            expect(canAddTodo(message({}, { event_id: "~local" }))).toBe(false);
            const deleted = message({ body: "hi" }, { unsigned: { redacted_because: { type: "m.room.redaction" } } });
            expect(canAddTodo(deleted)).toBe(false);
        });
    });

    describe("setTodo", () => {
        function client(): MatrixClient {
            return { setRoomAccountData: vi.fn().mockResolvedValue({}) } as unknown as MatrixClient;
        }

        it("adds a to-do with the time, keeping the others", async () => {
            vi.spyOn(Date, "now").mockReturnValue(5000);
            const cli = client();
            await setTodo(cli, makeRoom("!a:x", { $a: { added_ts: 1 } }), "$b", true);
            expect(cli.setRoomAccountData).toHaveBeenCalledWith("!a:x", TODO_EVENT_TYPE, {
                items: { $a: { added_ts: 1 }, $b: { added_ts: 5000 } },
            });
            vi.restoreAllMocks();
        });

        it("removes a to-do", async () => {
            const cli = client();
            await setTodo(cli, makeRoom("!a:x", { $a: { added_ts: 1 }, $b: { added_ts: 2 } }), "$a", false);
            expect(cli.setRoomAccountData).toHaveBeenCalledWith("!a:x", TODO_EVENT_TYPE, {
                items: { $b: { added_ts: 2 } },
            });
        });

        it("writes nothing when nothing changes", async () => {
            const cli = client();
            await setTodo(cli, makeRoom("!a:x", { $a: { added_ts: 1 } }), "$a", true);
            await setTodo(cli, makeRoom("!a:x", { $a: { added_ts: 1 } }), "$z", false);
            expect(cli.setRoomAccountData).not.toHaveBeenCalled();
        });
    });

    it("lists the joined rooms with to-dos, the newest first, and counts them all", () => {
        const cli = {
            getRooms: () => [
                makeRoom("!old:x", { $a: { added_ts: 10 }, $b: { added_ts: 11 } }),
                makeRoom("!none:x", {}),
                makeRoom("!new:x", { $c: { added_ts: 20 } }),
                makeRoom("!left:x", { $d: { added_ts: 30 } }, "leave"),
            ],
        } as unknown as MatrixClient;
        expect(roomsWithTodos(cli).map((room) => room.roomId)).toEqual(["!new:x", "!old:x"]);
        expect(countAllTodos(cli)).toBe(3);
    });

    describe("todoPreview", () => {
        it("gives one line of a message's text", () => {
            expect(todoPreview(message({ msgtype: "m.text", body: "call the\n  pharmacy" }))).toBe("call the pharmacy");
        });

        it("names attachments", () => {
            expect(todoPreview(message({ msgtype: "m.file", body: "labs.pdf" }))).toBe("File: labs.pdf");
            expect(todoPreview(message({ msgtype: "m.image", body: "x.png" }))).toBe("Image: x.png");
        });

        it("gives a poll's question", () => {
            const poll = message(
                {
                    "org.matrix.msc3381.poll.start": { question: { "org.matrix.msc1767.text": "Lunch?" }, answers: [] },
                    "org.matrix.msc1767.text": "Lunch?\n1. Yes",
                },
                { type: "org.matrix.msc3381.poll.start" },
            );
            expect(todoPreview(poll)).toBe("Poll: Lunch?");
        });

        it("shortens a long message", () => {
            const text = todoPreview(message({ msgtype: "m.text", body: "x".repeat(500) }));
            expect(text).toHaveLength(200);
            expect(text.endsWith("…")).toBe(true);
        });

        it("says when a message was deleted", () => {
            const deleted = message({}, { unsigned: { redacted_because: { type: "m.room.redaction" } } });
            expect(todoPreview(deleted)).toBe("Message deleted");
        });
    });
});
