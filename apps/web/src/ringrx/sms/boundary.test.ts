/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Keeps the module in one piece: what it may use, and who may use it. If this fails after a change,
 * either the change belongs elsewhere, or the list in index.ts and ringrx/CUSTOMIZATIONS.md is to
 * be changed on purpose.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../..", import.meta.url));

/** Every upstream file that uses this module, or ringrx/encryption. */
const HOOKS = [
    "Lifecycle.ts",
    "components/views/dialogs/ForwardDialog.tsx",
    "components/views/right_panel/user_info/UserInfoAdminToolsContainer.tsx",
    "components/views/right_panel/user_info/UserInfoBasicOptionsView.tsx",
    "components/views/rooms/MessageComposer.tsx",
    "components/views/rooms/RoomHeader/RoomHeader.tsx",
    "components/views/rooms/RoomListPanel/RoomListView.tsx",
    "hooks/room/useRoomCall.ts",
    "viewmodels/room-list/RoomListHeaderViewModel.ts",
    "viewmodels/room-list/RoomListItemViewModel.ts",
    "viewmodels/room/RoomUploadViewModel.tsx",
    "viewmodels/room/timeline/event-tile/EventTileE2eViewModel.ts",
];

/** What each part may import from the module, beside packages. Element code: ui and init only. */
const LAYERS: Record<string, string[]> = {
    "protocol.ts": [],
    "flag.ts": ["../../SdkConfig"],
    "mode.ts": [],
    "matrix.ts": ["./flag", "./protocol"],
    "engine.ts": [],
    "names.ts": ["./engine", "./matrix", "./protocol"],
    "guard.ts": ["./mode", "./matrix", "./protocol"],
};

const importsOf = (path: string): string[] =>
    [...readFileSync(path, "utf8").matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((m) => m[1]);

describe("the SMS module", () => {
    const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && /\.tsx?$/.test(f.name))
        .map((f) => relative(SRC, join(f.parentPath, f.name)).split(sep).join("/"));

    it("is used only through its index, and only by the listed hooks", () => {
        const users: string[] = [];
        for (const file of files.filter((f) => !f.startsWith("ringrx/sms/"))) {
            const used = importsOf(join(SRC, file)).filter((i) => /\/ringrx\/(sms|encryption)(\/|$)/.test(i));
            if (!used.length) continue;
            users.push(file);
            for (const i of used) expect(i, file).toMatch(/\/ringrx\/(sms|encryption)$/);
        }
        expect(users.sort()).toEqual(HOOKS);
    });

    it.each(Object.entries(LAYERS))("%s uses only the parts above it", (file, allowed) => {
        const local = importsOf(join(SRC, "ringrx/sms", file)).filter((i) => i.startsWith("."));
        expect(local.filter((i) => !allowed.includes(i))).toEqual([]);
    });

    it("has a protocol that any client can take", () => {
        expect(importsOf(join(SRC, "ringrx/sms/protocol.ts"))).toEqual([]);
    });
});
