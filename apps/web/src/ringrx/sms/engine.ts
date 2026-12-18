/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Engine's calls for texts (SynapseController#sms_*, MatrixSmsClient), with the Matrix token,
 * as ringrx/meet.ts calls it for huddles. SDK only. All are POST, so that numbers and names stay out
 * of request logs.
 */

import { Method, type MatrixClient } from "matrix-js-sdk/src/matrix";

/** A number that the user may start a text from: their own, or one of their groups'. */
export interface SmsNumber {
    did: string;
    name: string;
    group: boolean;
}

/** A contact that the user may text: their own (private) or the account's (shared). */
export interface SmsContact {
    name: string;
    org: string;
    shared: boolean;
    numbers: { type: string; number: string }[];
}

function post<T>(client: MatrixClient, path: string, body: Record<string, unknown>): Promise<T> {
    return client.http.authedRequest<T>(Method.Post, path, undefined, body, {
        baseUrl: `https://${client.getDomain()}`,
        prefix: "/synapse",
        inhibitLogoutEmit: true,
        localTimeoutMs: 15000,
    });
}

export async function smsNumbers(client: MatrixClient): Promise<SmsNumber[]> {
    return (await post<{ numbers: SmsNumber[] }>(client, "/sms/numbers", {})).numbers ?? [];
}

/** Opens the conversation of did with remote, and gives its room. Sends nothing. */
export async function startText(client: MatrixClient, did: string, remote: string): Promise<string> {
    return (await post<{ room_id: string }>(client, "/sms/start", { did, remote })).room_id;
}

/** The user's private contact names of these numbers. */
export async function lookupNames(client: MatrixClient, numbers: string[]): Promise<Record<string, string>> {
    return (await post<{ names: Record<string, string> }>(client, "/sms/contacts/lookup", { numbers })).names ?? {};
}

/** The contacts, or null when the account has too many to send: then the user types the number. */
export async function listContacts(client: MatrixClient): Promise<SmsContact[] | null> {
    const answer = await post<{ contacts?: SmsContact[]; too_many?: boolean }>(client, "/sms/contacts/list", {});
    return answer.too_many ? null : (answer.contacts ?? []);
}

export async function addContact(
    client: MatrixClient,
    contact: { name: string; number: string; shared: boolean; did: string },
): Promise<void> {
    await post(client, "/sms/contacts", {
        contact_name: contact.name,
        contact_number: contact.number,
        shared: contact.shared,
        did: contact.did,
    });
}

/** The Engine's code of a refusal ("not_your_number"), or "". */
export function refusalCode(error: unknown): string {
    const data = (error as { data?: { error?: unknown } } | null)?.data;
    return typeof data?.error === "string" ? data.error : "";
}
