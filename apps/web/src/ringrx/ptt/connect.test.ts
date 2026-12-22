/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { describe, expect, it, vi } from "vitest";
import type { MatrixClient } from "matrix-js-sdk/src/matrix";

import { pttCredentials } from "./connect";

function client(hs: string, token: string | undefined): MatrixClient {
    return {
        getHomeserverUrl: () => hs,
        getOpenIdToken: vi
            .fn()
            .mockResolvedValue({ access_token: token, matrix_server_name: "rrx.test", expires_in: 3600 }),
    } as unknown as MatrixClient;
}

describe("signing in to push-to-talk", () => {
    it("uses a fresh OpenID token from the homeserver, and the Matrix host", async () => {
        const c = client("https://chat.dev.rrx.test/", "oid-1");
        expect(await pttCredentials(c)).toEqual({ token: "oid-1", ws: "wss://chat.dev.rrx.test/_ringrx/ptt/v1/ws" });
        expect(c.getOpenIdToken).toHaveBeenCalledTimes(1);
    });

    it("keeps a port and plain http for development", async () => {
        expect((await pttCredentials(client("http://localhost:8008", "t"))).ws).toBe(
            "ws://localhost:8008/_ringrx/ptt/v1/ws",
        );
    });

    it("fails without a token", async () => {
        await expect(pttCredentials(client("https://hs.test", undefined))).rejects.toThrow();
    });
});
