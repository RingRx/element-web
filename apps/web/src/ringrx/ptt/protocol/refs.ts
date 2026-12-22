/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Opaque references (SPEC §7.5): ref(value) = base64url_nopad(HMAC-SHA256(ref_key, value)[0:12]).
 * Push payloads and room.name_ref carry these instead of names. Web Crypto (a browser API), no
 * imports.
 */

export function base64urlDecode(s: string): Uint8Array<ArrayBuffer> {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

export function base64urlEncode(b: Uint8Array): string {
    let bin = "";
    for (const byte of b) bin += String.fromCharCode(byte);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/[=]+$/, "");
}

/** Makes ref() for one user's ref_key (base64url, from welcome). */
export async function refMaker(refKey: string): Promise<(value: string) => Promise<string>> {
    const key = await crypto.subtle.importKey(
        "raw",
        base64urlDecode(refKey),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
    );
    return async (value: string) => {
        const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
        return base64urlEncode(mac.subarray(0, 12));
    };
}
