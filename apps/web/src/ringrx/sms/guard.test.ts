/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type IContent, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import SdkConfig from "../../SdkConfig";
import { ROOM, STATE, enable, makeRoom } from "./fixtures";
import { allowTextOnce, checkMessage, guardSends } from "./guard";
import { isNoteMode, resetSmsModes, setNoteMode } from "./mode";
import { smsPlaceholder, smsRefusesFiles, smsSendLabel } from "./ui/composer";

const NOTE = "com.ringrx.sms.note";
const other = (): Room => makeRoom({ state: null });
const mms = { ...STATE, mms: true };

describe("what is sent", () => {
    beforeEach(() => enable());
    afterEach(() => {
        SdkConfig.reset();
        resetSmsModes();
        localStorage.clear();
    });

    const check = (room: Room, content: IContent): IContent => checkMessage(room.client, ROOM, content);
    const text = { msgtype: "m.text", body: "hi", format: "x", formatted_body: "<b>hi</b>" };

    it("is a plain text, or a note in note mode", () => {
        expect(check(makeRoom(), text)).toEqual({ msgtype: "m.text", body: "hi" });
        setNoteMode(ROOM, true);
        for (const msgtype of ["m.text", "m.emote", "m.notice"]) {
            expect(check(makeRoom(), { msgtype, body: "x" }).msgtype).toBe(NOTE);
        }
    });

    it("is always a note when the customer opted out", () => {
        expect(isNoteMode(ROOM)).toBe(false);
        expect(check(makeRoom({ state: { ...STATE, opted_out: true } }), text).msgtype).toBe(NOTE);
    });

    it("never has files in notes, nor before pictures are launched", () => {
        const file = { msgtype: "m.image", body: "a.png" };
        expect(() => check(makeRoom(), file)).toThrow();
        expect(check(makeRoom({ state: mms }), file)).toBe(file);
        expect(() => check(makeRoom({ state: { ...mms, opted_out: true } }), file)).toThrow();
        setNoteMode(ROOM, true);
        expect(() => check(makeRoom({ state: mms }), file)).toThrow();
    });

    it("is the confirmed meeting link as a text once, even in note mode, but not after STOP", () => {
        setNoteMode(ROOM, true);
        const link = { msgtype: "m.text", body: "Join our video meeting: https://m.example/joinme?t=a" };
        allowTextOnce(ROOM, link.body);
        expect(check(makeRoom(), { ...link, body: "something else" }).msgtype).toBe(NOTE);
        expect(check(makeRoom(), link)).toEqual(link);
        expect(check(makeRoom(), link).msgtype).toBe(NOTE);
        allowTextOnce(ROOM, link.body);
        expect(check(makeRoom({ state: { ...STATE, opted_out: true } }), link).msgtype).toBe(NOTE);
        expect(check(makeRoom(), link).msgtype).toBe(NOTE);
    });

    it("is never an edit", () => {
        expect(() => check(makeRoom(), { ...text, "m.relates_to": { rel_type: "m.replace" } })).toThrow();
    });

    it("leaves notes and meeting cards as they are", () => {
        for (const msgtype of [NOTE, "com.ringrx.meet"]) {
            const content = { msgtype, body: "x", formatted_body: "x" };
            expect(check(makeRoom(), content)).toBe(content);
        }
    });

    it("is untouched in every other room, and with the flag off", () => {
        setNoteMode(ROOM, true);
        expect(check(other(), text)).toBe(text);
        enable(false);
        expect(check(makeRoom(), text)).toBe(text);
    });

    it("is checked in both forms of sendEvent, once for each client", async () => {
        const { client } = makeRoom();
        const send = vi.fn().mockResolvedValue({ event_id: "$1" });
        client.sendEvent = send as unknown as MatrixClient["sendEvent"];
        guardSends(client);
        guardSends(client);
        setNoteMode(ROOM, true);
        const sendEvent = client.sendEvent as unknown as (...args: unknown[]) => Promise<unknown>;
        await sendEvent(ROOM, "m.room.message", text, "txn");
        await sendEvent(ROOM, null, "m.room.message", text, "txn");
        await sendEvent(ROOM, "$thread", "m.room.message", text);
        await sendEvent(ROOM, "m.reaction", { key: "x" });
        const note = expect.objectContaining({ msgtype: NOTE });
        expect(send.mock.calls).toEqual([
            [ROOM, "m.room.message", note, "txn"],
            [ROOM, null, "m.room.message", note, "txn"],
            [ROOM, "$thread", "m.room.message", note],
            [ROOM, "m.reaction", { key: "x" }],
        ]);
        await expect(sendEvent(ROOM, null, "m.room.message", { msgtype: "m.file" })).rejects.toThrow();
        expect(send).toHaveBeenCalledTimes(4);
    });

    it("keeps note mode after a reload, for its room only", () => {
        setNoteMode(ROOM, true);
        resetSmsModes();
        expect(isNoteMode(ROOM)).toBe(true);
        expect(isNoteMode("!other:rrx.test")).toBe(false);
        setNoteMode(ROOM, false);
        resetSmsModes();
        expect(isNoteMode(ROOM)).toBe(false);
    });

    it("labels the composer", () => {
        expect(smsPlaceholder(makeRoom())).toBe("Text message to Ann Lee, (555) 222-3333…");
        expect(smsSendLabel(makeRoom())).toBe("Send text message");
        setNoteMode(ROOM, true);
        expect(smsPlaceholder(makeRoom())).toContain("Internal note");
        expect(smsSendLabel(makeRoom())).toBe("Add internal note");
        expect(smsPlaceholder(makeRoom({ state: null }))).toBeNull();
        expect(smsSendLabel(makeRoom({ state: null }))).toBeUndefined();
    });

    it("offers files only when they can be sent", () => {
        expect(smsRefusesFiles(other())).toBe(false);
        expect(smsRefusesFiles(makeRoom())).toBe(true);
        expect(smsRefusesFiles(makeRoom({ state: mms }))).toBe(false);
        setNoteMode(ROOM, true);
        expect(smsRefusesFiles(makeRoom({ state: mms }))).toBe(true);
    });
});
