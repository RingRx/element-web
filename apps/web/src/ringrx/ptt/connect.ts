/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Where and how to connect (SPEC §6.1). PTT lives entirely in the Matrix client: it signs in with a
 * Matrix OpenID token from its own homeserver, which the PTT service checks with Synapse, and
 * connects to the Matrix host, where HAProxy sends it on to the PTT edge. No Engine. SDK only.
 */

import type { MatrixClient } from "matrix-js-sdk/src/matrix";

import type { Credentials } from "./session/session";

export const WS_PATH = "/_ringrx/ptt/v1/ws";

/** A fresh OpenID token (each is accepted once) and the WebSocket address. */
export async function pttCredentials(client: MatrixClient): Promise<Credentials> {
    const openid = await client.getOpenIdToken();
    if (!openid?.access_token) throw new Error("the homeserver gave no OpenID token");
    const hs = new URL(client.getHomeserverUrl());
    hs.protocol = hs.protocol === "http:" ? "ws:" : "wss:";
    hs.pathname = WS_PATH;
    hs.search = "";
    return { token: openid.access_token, ws: hs.toString() };
}
