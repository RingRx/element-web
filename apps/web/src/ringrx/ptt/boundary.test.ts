/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Keeps the module in one piece: what each part may use, who may use the module, and that nothing
 * but index.ts and flag.ts loads with the flag off. If this fails after a change, either the change
 * belongs elsewhere, or the lists in index.ts and ringrx/CUSTOMIZATIONS.md are to change on purpose.
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const MOD = "ringrx/ptt/";

/** Every upstream file that imports the module. */
const HOOKS = [
    "Lifecycle.ts",
    "components/structures/RightPanel.tsx",
    "components/views/right_panel/RoomSummaryCardView.tsx",
];

/** Upstream files with a hook that imports nothing of ours (the right panel's phase). */
const MARKED = ["stores/right-panel/RightPanelStore.ts", "stores/right-panel/RightPanelStorePhases.ts"];

/** What each part may import: module paths relative to the file, and packages. Element code: ui/, init, flag, controller only. */
const LAYERS: Record<string, { local: string[]; packages: RegExp }> = {
    "protocol/frames.ts": { local: [], packages: /^$/ },
    "protocol/control.ts": { local: [], packages: /^$/ },
    "protocol/framing.ts": { local: [], packages: /^$/ },
    "protocol/refs.ts": { local: [], packages: /^$/ },
    "session/session.ts": { local: ["../protocol/control", "../protocol/frames"], packages: /^$/ },
    "transport/transport.ts": {
        local: ["../protocol/control", "../protocol/framing", "../protocol/frames", "../session/session"],
        packages: /^$/,
    },
    "audio/vad.ts": { local: [], packages: /^$/ },
    "audio/jitter.ts": { local: [], packages: /^$/ },
    "audio/cues.ts": { local: [], packages: /^$/ },
    "audio/capture.ts": { local: ["./vad"], packages: /^$/ },
    "audio/playout.ts": { local: ["../protocol/control", "../session/session", "./jitter"], packages: /^$/ },
    "matrix/matrix.ts": { local: ["../protocol/control"], packages: /^matrix-js-sdk\// },
    "connect.ts": { local: ["./session/session"], packages: /^matrix-js-sdk\// },
    "flag.ts": { local: ["../../SdkConfig"], packages: /^$/ },
    "desktop/keys.ts": { local: [], packages: /^$/ },
    "desktop/hotkeys.ts": { local: ["../controller", "./keys"], packages: /^$/ },
};

const staticImports = (path: string): string[] =>
    [...readFileSync(path, "utf8").matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gm)].map((m) => m[1]);
const allImports = (path: string): string[] =>
    [...readFileSync(path, "utf8").matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((m) => m[1]);

describe("the PTT module", () => {
    const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && /\.tsx?$/.test(f.name))
        .map((f) => path.relative(SRC, path.join(f.parentPath, f.name)).split(path.sep).join("/"));

    it("is used only through its index, and only by the listed hooks", () => {
        const users: string[] = [];
        for (const file of files.filter((f) => !f.startsWith(MOD))) {
            const used = allImports(path.join(SRC, file)).filter((i) => /\/ringrx\/ptt(\/|$)/.test(i));
            if (!used.length) continue;
            users.push(file);
            expect(used.filter((i) => !i.endsWith("/ringrx/ptt")).map((i) => `${file}: ${i}`)).toEqual([]);
        }
        expect(users.sort()).toEqual(HOOKS);
    });

    it("marks every hook in an upstream file", () => {
        const unmarked = [...HOOKS, ...MARKED].filter(
            (file) =>
                !readFileSync(path.join(SRC, file), "utf8")
                    .split("\n")
                    .some((l) => /ringrx\/ptt|RingRxPtt|pttInit/.test(l) && /\[ringrx\]/.test(l)),
        );
        expect(unmarked).toEqual([]);
    });

    it.each(Object.entries(LAYERS))("%s uses only the parts above it", (file, { local, packages }) => {
        const imports = allImports(path.join(SRC, MOD, file));
        const locals = imports.filter((i) => i.startsWith("."));
        expect(locals.filter((i) => !local.includes(i))).toEqual([]);
        expect(imports.filter((i) => !i.startsWith(".") && !packages.test(i))).toEqual([]);
    });

    it("loads only index.ts and flag.ts with the flag off", () => {
        const local = staticImports(path.join(SRC, MOD, "index.ts")).filter((i) => i.startsWith("."));
        expect([...new Set(local)]).toEqual(["./flag"]);
        expect(staticImports(path.join(SRC, MOD, "flag.ts"))).toEqual(["../../SdkConfig"]);
    });
});
