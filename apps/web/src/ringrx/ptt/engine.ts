/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Engine's connect call (POST /synapse/ptt/connect, with the Matrix token, as huddles and texts
 * call it): a single-use connect token and where to use it. SDK only.
 */

import { Method, type MatrixClient } from "matrix-js-sdk/src/matrix";

import type { Credentials } from "./session/session";

interface Answer {
    token: string;
    node: string;
    ws: string;
    quic?: string; // ptt-<node>.<stack>:443
    wt?: string;
}

export async function pttConnect(client: MatrixClient): Promise<Credentials> {
    const a = await client.http.authedRequest<Answer>(
        Method.Post,
        "/ptt/connect",
        undefined,
        {},
        {
            baseUrl: `https://${client.getDomain()}`,
            prefix: "/synapse",
            inhibitLogoutEmit: true,
            localTimeoutMs: 15000,
        },
    );
    if (!a?.token || !a.ws) throw new Error("the Engine gave no PTT connect token");
    return {
        token: a.token,
        node: a.node,
        ws: a.ws,
        wt: a.wt ?? (a.quic ? `https://${a.quic}/_ringrx/ptt/v1/wt` : undefined),
    };
}
