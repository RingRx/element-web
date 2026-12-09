/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Recovery key escrow (C54).
 *
 * Every login is a new E2EE device (sessions end after 1 hour idle or 24 hours, C50), and
 * users do not keep recovery keys. So the client never shows the recovery key (the secret
 * storage key): it gives it to the Engine, and gets it back after each login to verify the
 * new device and restore room history with no prompt.
 *
 * Engine API (ENGINE_SPEC.md §I), on the server name (the part of the user ID after ":"),
 * authenticated with the Matrix access token:
 *   PUT /synapse/recovery_key {key_id, recovery_key}   204 · 400 · 401 · 503
 *   GET /synapse/recovery_key                          200 {key_id, recovery_key} · 403 · 404 · 401 · 503
 * A GET works only in the 15 minutes after a login on the Engine's page, and once per
 * login, so this client fetches once, straight after login, and keeps the key in memory
 * for the rest of the page session.
 *
 * Rules: the key is never written to storage, logs or rageshakes. Everything here is off
 * unless config.json has "ringrx": {"escrow": true}, so upstream behaviour (and upstream's
 * tests) are unchanged without it. Any failure falls back to the stock Element flow.
 *
 * Hooks in upstream files (each an import and one call):
 *   MatrixChat.postLoginSetup        unlockWithEscrow: verify this device after login
 *   DeviceListenerCurrentDevice      handleDeviceState: set up recovery instead of the toast
 *   SecurityManager                  escrowedSecretStorageKey / storeTypedKey
 *   ChangeRecoveryKeyBody            storeDefaultKey after the user changes the key
 *   LogoutDialog                     escrowHoldsKey: a plain confirmation at sign out
 */

import { Method, MatrixError, type MatrixClient } from "matrix-js-sdk/src/matrix";
import { decodeRecoveryKey, encodeRecoveryKey, type GeneratedSecretStorageKey } from "matrix-js-sdk/src/crypto-api";
import { logger as rootLogger } from "matrix-js-sdk/src/logger";

import SdkConfig from "../SdkConfig";

const logger = rootLogger.getChild("ringrx-escrow:");

/** An escrowed key: the user, the secret storage key ID and the private key. */
interface EscrowedKey {
    userId: string;
    keyId: string;
    key: Uint8Array<ArrayBuffer>;
}

/** The Engine's body for GET and PUT. A type, not an interface, so it is a valid request body. */
type EscrowResponse = {
    key_id: string;
    recovery_key: string;
};

// In memory only, for this page session.
let escrowed: EscrowedKey | null = null;
// The user whose key this page session has already asked the Engine for (once per login).
let fetchedFor: string | null = null;
let settingUpRecovery = false;
// Whether this page session has checked for an account with no recovery at all.
let missingRecoveryChecked = false;
// A key made here whose PUT failed: retried at the next chance, so it is not lost.
let pendingStore: { userId: string; keyId: string; recoveryKey: string } | null = null;

const HELD_FLAG = "mx_ringrx_escrow_held";

/** Whether escrow is switched on for this deployment (config.json "ringrx": {"escrow": true}). */
export function escrowEnabled(): boolean {
    const ringrx = (SdkConfig.get() as unknown as Record<string, unknown>)["ringrx"];
    return typeof ringrx === "object" && ringrx !== null && (ringrx as Record<string, unknown>)["escrow"] === true;
}

/** Forget everything held in memory. For tests, and at logout. */
export function resetEscrowState(): void {
    escrowed = null;
    fetchedFor = null;
    settingUpRecovery = false;
    missingRecoveryChecked = false;
    pendingStore = null;
}

function setHeld(userId: string): void {
    try {
        localStorage.setItem(HELD_FLAG, userId);
    } catch {
        // no storage: the logout dialog falls back to the stock flow
    }
}

/**
 * Whether the Engine is known to hold this user's current recovery key: it was fetched or
 * stored by this browser since the login. A flag only, never the key.
 */
export function escrowHoldsKey(client: MatrixClient): boolean {
    if (!escrowEnabled()) return false;
    try {
        return localStorage.getItem(HELD_FLAG) === client.getSafeUserId();
    } catch {
        return false;
    }
}

/** Calls the Engine. Token refresh as for any Matrix call, but an error never logs the user out. */
function engineRequest<T>(client: MatrixClient, method: Method, body?: EscrowResponse): Promise<T> {
    return client.http.authedRequest<T>(method, "/recovery_key", undefined, body, {
        baseUrl: `https://${client.getDomain()}`,
        prefix: "/synapse",
        inhibitLogoutEmit: true,
    });
}

/** PUT the recovery key to the Engine. Returns true when it is stored. */
async function putKey(client: MatrixClient, keyId: string, recoveryKey: string): Promise<boolean> {
    const userId = client.getSafeUserId();
    try {
        await engineRequest(client, Method.Put, { key_id: keyId, recovery_key: recoveryKey });
        logger.info(`stored recovery key ${keyId}`);
        if (pendingStore?.keyId === keyId) pendingStore = null;
        setHeld(userId);
        return true;
    } catch (e) {
        logger.warn(`storing recovery key ${keyId} failed: ${describe(e)}`);
        pendingStore = { userId, keyId, recoveryKey };
        return false;
    }
}

function describe(e: unknown): string {
    if (e instanceof MatrixError) return `${e.httpStatus} ${e.errcode ?? ""}`.trim();
    return e instanceof Error ? e.name : "error";
}

/** Retries a store that failed earlier in this page session. */
async function retryPendingStore(client: MatrixClient): Promise<void> {
    if (pendingStore && pendingStore.userId === client.getSafeUserId()) {
        await putKey(client, pendingStore.keyId, pendingStore.recoveryKey);
    }
}

/**
 * GET the escrowed key, once per page session, and keep it in memory if it is the current
 * default secret storage key. Returns it, or null (none stored, outside the 15-minute
 * window, already fetched for this login, or an error).
 */
async function fetchEscrowedKey(client: MatrixClient): Promise<EscrowedKey | null> {
    const userId = client.getSafeUserId();
    if (escrowed?.userId === userId) return escrowed;
    if (fetchedFor === userId) return null;
    fetchedFor = userId;

    let response: EscrowResponse;
    try {
        response = await engineRequest<EscrowResponse>(client, Method.Get);
    } catch (e) {
        logger.info(`no escrowed key: ${describe(e)}`);
        return null;
    }

    try {
        const defaultKeyId = await client.secretStorage.getDefaultKeyId();
        if (!response.key_id || response.key_id !== defaultKeyId) {
            logger.warn(`escrowed key ${response.key_id} is not the default secret storage key ${defaultKeyId}`);
            return null;
        }
        const keyTuple = await client.secretStorage.getKey(response.key_id);
        const key = decodeRecoveryKey(response.recovery_key);
        if (!keyTuple || !(await client.secretStorage.checkKey(key, keyTuple[1]))) {
            logger.warn(`escrowed key ${response.key_id} does not match the account's secret storage`);
            return null;
        }
        escrowed = { userId, keyId: response.key_id, key };
        setHeld(userId);
        logger.info(`fetched escrowed key ${response.key_id}`);
        return escrowed;
    } catch (e) {
        logger.warn(`escrowed key unusable: ${describe(e)}`);
        return null;
    }
}

/**
 * Hook for SecurityManager.getSecretStorageKey: the escrowed key for `keyId`, if this page
 * session holds it, so that no prompt is shown.
 */
export function escrowedSecretStorageKey(client: MatrixClient, keyId: string): Uint8Array<ArrayBuffer> | null {
    if (!escrowEnabled() || escrowed?.keyId !== keyId || escrowed.userId !== client.getSafeUserId()) return null;
    return escrowed.key;
}

/**
 * Hook for SecurityManager.getSecretStorageKey, after the user typed their key (an account
 * set up before the fork): store it, so later logins need no prompt.
 */
export function storeTypedKey(client: MatrixClient, keyId: string, key: Uint8Array<ArrayBuffer>): void {
    if (!escrowEnabled()) return;
    const recoveryKey = encodeRecoveryKey(key);
    if (!recoveryKey) return;
    escrowed = { userId: client.getSafeUserId(), keyId, key };
    void putKey(client, keyId, recoveryKey);
}

/**
 * Hook for ChangeRecoveryKeyBody: the user made a new recovery key; store it under the new
 * default key ID. Returns false if the Engine did not take it (the caller can tell the user).
 */
export async function storeDefaultKey(client: MatrixClient, recoveryKey: GeneratedSecretStorageKey): Promise<boolean> {
    if (!escrowEnabled() || !recoveryKey.encodedPrivateKey) return true;
    const keyId = await client.secretStorage.getDefaultKeyId();
    if (!keyId) return false;
    escrowed = { userId: client.getSafeUserId(), keyId, key: recoveryKey.privateKey };
    return putKey(client, keyId, recoveryKey.encodedPrivateKey);
}

/**
 * Hook for MatrixChat.postLoginSetup, when the account already has cross-signing: fetch the
 * escrowed key and use it to verify this device (cross-signing keys from secret storage)
 * and to restore the key backup. Returns true when the device is verified, so the
 * "Confirm your identity" screen can be skipped; false to fall back to it.
 */
export async function unlockWithEscrow(client: MatrixClient): Promise<boolean> {
    if (!escrowEnabled() || client.isGuest()) return false;
    const crypto = client.getCrypto();
    if (!crypto) return false;
    try {
        const found = await fetchEscrowedKey(client);
        if (!found) return false;

        // Imported here, not at the top: SecurityManager imports this module.
        const { accessSecretStorage } = await import("../SecurityManager");
        const { initialiseDehydrationIfEnabled } = await import("../utils/device/dehydration");
        let backupLoaded = false;
        await accessSecretStorage(async () => {
            // accessSecretStorage has already imported the cross-signing keys and signed this device.
            await initialiseDehydrationIfEnabled(client);
            if (await crypto.getKeyBackupInfo()) {
                await crypto.loadSessionBackupPrivateKeyFromSecretStorage();
                backupLoaded = true;
            }
        });
        if (backupLoaded) {
            // Room keys can take a while: restore them in the background.
            crypto.restoreKeyBackup().catch((e) => logger.warn(`key backup restore failed: ${describe(e)}`));
        }
        const verified = Boolean(await crypto.getCrossSigningKeyId());
        logger.info(`device ${verified ? "verified" : "not verified"} with the escrowed key`);
        return verified;
    } catch (e) {
        logger.warn(`unlock with the escrowed key failed: ${describe(e)}`);
        return false;
    }
}

/**
 * Set up recovery with a generated key the user never sees, and store it with the Engine.
 * The same steps as ChangeRecoveryKeyBody, without the UI.
 */
async function setUpRecovery(client: MatrixClient): Promise<boolean> {
    const crypto = client.getCrypto();
    if (!crypto) return false;
    const { withSecretStorageKeyCache } = await import("../SecurityManager");
    const { DeviceListener, RECOVERY_ACCOUNT_DATA_KEY } = await import("../device-listener");
    const { resetKeyBackupAndWait } = await import("../utils/crypto/resetKeyBackup");
    const { initialiseDehydrationIfEnabled } = await import("../utils/device/dehydration");

    const recoveryKey = await crypto.createRecoveryKeyFromPassphrase();
    const deviceListener = DeviceListener.sharedInstance();
    const needsBackupReset = await deviceListener.keyStorageOutOfSyncNeedsBackupReset(true);
    logger.info(`setting up recovery; needsBackupReset: ${needsBackupReset}`);
    await deviceListener.whilePaused(async () => {
        await withSecretStorageKeyCache(async () => {
            await crypto.bootstrapSecretStorage({
                setupNewSecretStorage: true,
                createSecretStorageKey: async () => recoveryKey,
            });
            if (needsBackupReset) {
                await resetKeyBackupAndWait(crypto);
            }
            await initialiseDehydrationIfEnabled(client, { createNewKey: true });
        });
    });
    await client.setAccountData(RECOVERY_ACCOUNT_DATA_KEY, { enabled: true });
    return storeDefaultKey(client, recoveryKey);
}

/** Runs setUpRecovery after the current device listener recheck (it pauses the listener). */
function scheduleSetUpRecovery(client: MatrixClient, onFailure: () => void): void {
    if (settingUpRecovery) return;
    settingUpRecovery = true;
    setTimeout(() => {
        setUpRecovery(client)
            .then((stored) => {
                if (!stored) logger.warn("recovery is set up, but the Engine does not hold the key yet");
            })
            .catch((e) => {
                logger.warn(`automatic recovery setup failed: ${describe(e)}`);
                onFailure();
            })
            .finally(() => {
                settingUpRecovery = false;
            });
    }, 0);
}

/**
 * Whether the account has no recovery at all while this device could make it: key storage
 * (backup) is on, there is no secret storage key, and this device holds the cross-signing
 * keys. Element reports this as "ok" when the user once dismissed the stock "set up
 * recovery" prompt (account data io.element.recovery {enabled: false}); with escrow that
 * choice no longer applies, since the user never handles the key.
 */
async function recoveryIsMissing(client: MatrixClient): Promise<boolean> {
    const crypto = client.getCrypto();
    if (!crypto) return false;
    if ((await crypto.getActiveSessionBackupVersion()) === null) return false;
    const secretStorage = await crypto.getSecretStorageStatus();
    if (secretStorage.defaultKeyId !== null) return false;
    const crossSigning = await crypto.getCrossSigningStatus();
    const cached = crossSigning.privateKeysCachedLocally;
    return cached.masterKey && cached.selfSigningKey && cached.userSigningKey;
}

/**
 * Hook for DeviceListenerCurrentDevice.setDeviceState.
 * - "set_up_recovery" (a new account, an identity reset, or an account from before the
 *   fork): set up recovery automatically instead of asking the user, and return true so the
 *   toast is not shown. `showToast` is called if that fails, so the user still sees the
 *   stock prompt.
 * - "ok": once per page session, check for an account with no recovery that Element
 *   accepts because the user once dismissed the prompt, and set recovery up. Returns false.
 * Returns false for every other state.
 */
export function handleDeviceState(client: MatrixClient | undefined, state: string, showToast: () => void): boolean {
    if (!client || !escrowEnabled() || client.isGuest()) return false;
    void retryPendingStore(client);
    if (state === "ok") {
        if (!missingRecoveryChecked && !settingUpRecovery) {
            missingRecoveryChecked = true;
            recoveryIsMissing(client)
                .then((missing) => {
                    if (!missing) return;
                    logger.info("account has no recovery key: setting it up");
                    scheduleSetUpRecovery(client, () => {});
                })
                .catch((e) => logger.warn(`recovery check failed: ${describe(e)}`));
        }
        return false;
    }
    if (state !== "set_up_recovery") return false;
    scheduleSetUpRecovery(client, showToast);
    return true;
}
