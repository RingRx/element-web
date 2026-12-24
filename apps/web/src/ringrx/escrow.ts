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
 *   PUT  /synapse/recovery_key {key_id, recovery_key}  204 · 400 · 401 · 503
 *   GET  /synapse/recovery_key                         200 {key_id, recovery_key} · 403 · 404 · 401 · 503
 *   POST /synapse/logout                               204 · 401 · 503
 * A GET works only in the 15 minutes after a login on the Engine's page, and once per
 * login, so this client fetches once, straight after login, and keeps the key in memory
 * for the rest of the page session. 404: no key is stored. 403: a key is stored, but this
 * sign-in did not come through the Engine's page (MAS reused its own browser session).
 *
 * Sign-out calls POST /synapse/logout first, which ends the user's MAS browser sessions,
 * so the next sign-in always comes through the Engine's page and can fetch the key. It also
 * asks the MAS host to expire this browser's MAS cookie (POST /ringrx/forget-session,
 * answered by HAProxy), else MAS shows "Session terminated" at the next sign-in (MAS #6053).
 *
 * Rules: the key is never written to storage, logs or rageshakes. Everything here is off
 * unless config.json has "ringrx": {"escrow": true}, so upstream behaviour (and upstream's
 * tests) are unchanged without it. Any failure falls back to the stock Element flow.
 *
 * Hooks in upstream files (each an import and one call):
 *   MatrixChat.postLoginSetup        unlockWithEscrow: verify this device after login; when the
 *                                    Engine has no key, ask the user for it once (askToEscrowKey)
 *   DeviceListenerCurrentDevice      handleDeviceState: set up recovery instead of the toast
 *   SecurityManager                  escrowedSecretStorageKey / storeTypedKey
 *   ChangeRecoveryKeyBody            storeDefaultKey after the user changes the key
 *   LogoutDialog                     escrowHoldsKey: a plain confirmation at sign out
 *   Lifecycle.logout                 endSignInSession before the Matrix logout
 *   EncryptionUserSettingsTab        RingRxRecoveryPanel in place of the stock recovery panel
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
// Whether this page session has checked, at the first "ok" state, that the Engine holds the key.
let okStateChecked = false;
// Set when the Engine answered the login fetch with no key stored (404).
let engineLacksKey = false;
// Set when the Engine holds a key, but this sign-in cannot fetch it (403).
let signInAgainNeeded = false;
// A key made here whose PUT failed: retried at the next chance, so it is not lost.
let pendingStore: { userId: string; keyId: string; recoveryKey: string } | null = null;
// Whether the "Your messages are protected" notice was shown in this page session.
let announced = false;

const HELD_FLAG = "mx_ringrx_escrow_held";

/** The recovery state shown to the user (RingRxRecoveryPanel). */
export type EscrowStatus = "held" | "not_held" | "no_recovery";

const listeners = new Set<() => void>();

/** Calls `listener` whenever the recovery state may have changed. Returns an unsubscribe function. */
export function onEscrowChange(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function emitChange(): void {
    for (const listener of listeners) listener();
}

/** Whether a recovery setup is running (the settings panel shows it). */
export function escrowSettingUp(): boolean {
    return settingUpRecovery;
}

/**
 * The recovery state for the settings panel: the key is held by the Engine, the account
 * has recovery whose key the Engine does not hold (as far as this browser knows), or the
 * account has no recovery yet.
 */
export async function escrowStatus(client: MatrixClient): Promise<EscrowStatus> {
    if (!(await client.secretStorage.getDefaultKeyId())) return "no_recovery";
    return escrowHoldsKey(client) ? "held" : "not_held";
}

/**
 * Tells the user once per page session that their key is now kept by RingRx: the only
 * sign they get, since everything else happens without a prompt.
 */
async function announceProtected(): Promise<void> {
    if (announced) return;
    announced = true;
    try {
        const { default: ToastStore } = await import("../stores/ToastStore");
        const { GenericToast } = await import("@element-hq/web-shared-components");
        const key = "ringrx_escrow_protected";
        ToastStore.sharedInstance().addOrReplaceToast({
            key,
            title: "Your messages are protected",
            props: {
                description:
                    "RingRx Chat keeps your recovery key, so your message history is there whenever you sign in.",
                primaryLabel: "OK",
                onPrimaryClick: () => ToastStore.sharedInstance().dismissToast(key),
            },
            component: GenericToast,
            priority: 40,
        });
    } catch (e) {
        logger.warn(`could not show the protected notice: ${describe(e)}`);
    }
}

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
    okStateChecked = false;
    engineLacksKey = false;
    signInAgainNeeded = false;
    announced = false;
    listeners.clear();
    pendingStore = null;
}

function setHeld(userId: string): void {
    try {
        localStorage.setItem(HELD_FLAG, userId);
    } catch {
        // no storage: the logout dialog falls back to the stock flow
    }
    emitChange();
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

/**
 * Calls the Engine. Token refresh as for any Matrix call, but an error never logs the user out.
 * A PUT answers 204 with no body, so its response is not read as JSON.
 */
function engineRequest<T>(
    client: MatrixClient,
    method: Method,
    body?: EscrowResponse,
    path = "/recovery_key",
    localTimeoutMs?: number,
): Promise<T> {
    return client.http.authedRequest<T>(method, path, undefined, body, {
        baseUrl: `https://${client.getDomain()}`,
        prefix: "/synapse",
        inhibitLogoutEmit: true,
        ...(method === Method.Get ? {} : { rawResponseBody: true }),
        ...(localTimeoutMs ? { localTimeoutMs } : {}),
    });
}

/**
 * Hook for Lifecycle.logout, before the Matrix logout (the token is still valid): ask the
 * Engine to end this user's MAS browser sessions, so the next sign-in goes through the
 * Engine's page and can fetch the key. Gives up after 4 seconds and never throws: the
 * sign-out goes on either way.
 */
export async function endSignInSession(client: MatrixClient): Promise<void> {
    if (!escrowEnabled() || client.isGuest()) return;
    const endSession = async (): Promise<void> => {
        try {
            await engineRequest(client, Method.Post, undefined, "/logout", 4000);
            logger.info("ended the sign-in session");
        } catch (e) {
            logger.warn(`could not end the sign-in session: ${describe(e)}`);
        }
    };
    await Promise.all([endSession(), forgetMasCookie(client)]);
    resetEscrowState();
}

/**
 * Expires this browser's MAS session cookie. The MAS host is the auth issuer; HAProxy there
 * answers /ringrx/forget-session for the RingRx Chat origin. The client and MAS are on the
 * same site, so the browser sends and accepts the cookie. Never throws.
 */
async function forgetMasCookie(client: MatrixClient): Promise<void> {
    try {
        const { issuer } = await client.getAuthMetadata();
        const response = await fetch(new URL("/ringrx/forget-session", issuer), {
            method: "POST",
            credentials: "include",
            signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        logger.info("forgot the MAS browser session");
    } catch (e) {
        logger.warn(`could not forget the MAS browser session: ${e instanceof Error ? e.message : "error"}`);
    }
}

/** PUT the recovery key to the Engine. Returns true when it is stored. */
async function putKey(client: MatrixClient, keyId: string, recoveryKey: string): Promise<boolean> {
    const userId = client.getSafeUserId();
    try {
        await engineRequest(client, Method.Put, { key_id: keyId, recovery_key: recoveryKey });
        logger.info(`stored recovery key ${keyId}`);
        if (pendingStore?.keyId === keyId) pendingStore = null;
        setHeld(userId);
        void announceProtected();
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
        if (e instanceof MatrixError && e.httpStatus === 404) engineLacksKey = true;
        if (e instanceof MatrixError && e.httpStatus === 403) signInAgainNeeded = true;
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
 * The RingRx prompt for an account whose key the Engine does not hold. Resolves true when
 * the user chooses to enter their recovery key; false falls back to the stock
 * "Confirm your identity" screen (another device, or reset).
 */
async function askToEscrowKey(): Promise<boolean> {
    const { default: Modal } = await import("../Modal");
    const { default: QuestionDialog } = await import("../components/views/dialogs/QuestionDialog");
    const { finished } = Modal.createDialog(QuestionDialog, {
        title: "Keep your messages safe",
        description:
            "Enter your recovery key once. RingRx Chat will keep it for you, so you will not " +
            "need it again to read your messages when you sign in.",
        button: "Enter recovery key",
        cancelButton: "I don't have it",
    });
    const [confirmed] = await finished;
    return !!confirmed;
}

/**
 * The RingRx prompt when the Engine holds the key but this sign-in cannot fetch it: MAS
 * signed the user in from its own session, not through the Engine's page. Resolves true
 * when the user chooses to sign in again; false falls back to the stock screen.
 */
async function askToSignInAgain(): Promise<boolean> {
    const { default: Modal } = await import("../Modal");
    const { default: QuestionDialog } = await import("../components/views/dialogs/QuestionDialog");
    const { finished } = Modal.createDialog(QuestionDialog, {
        title: "Sign in again to see your messages",
        description:
            "RingRx Chat keeps your recovery key, but this sign-in can't use it. Sign in again " +
            "with your password and code to read your message history on this device.",
        button: "Sign in again",
        cancelButton: "Not now",
    });
    const [confirmed] = await finished;
    return !!confirmed;
}

/**
 * Hook for MatrixChat.postLoginSetup, when the account already has cross-signing: fetch the
 * escrowed key and use it to verify this device (cross-signing keys from secret storage)
 * and to restore the key backup. Returns true when the device is verified, so the
 * "Confirm your identity" screen can be skipped; false to fall back to it.
 */
/**
 * Waits until the crypto store shows this device as signed by its owner, up to `tries` checks.
 * A message sent before that carries this device's keys without the signature. Once the device
 * is deleted at sign-out, later sign-ins read it through the stored (dehydrated) device and
 * cannot check again, so the message shows "Encrypted by a device not verified by its owner"
 * for good (seen on dev, 2026-12-24: send at once after sign-in, sign out, sign in).
 */
export async function waitUntilSignedByOwner(client: MatrixClient, tries = 10, delayMs = 1000): Promise<boolean> {
    const crypto = client.getCrypto();
    const deviceId = client.getDeviceId();
    if (!crypto || !deviceId) return false;
    const me = client.getSafeUserId();
    for (let i = 0; i < tries; i++) {
        try {
            const status = await crypto.getDeviceVerificationStatus(me, deviceId);
            if (status?.signedByOwner) {
                if (i > 0) logger.info(`this device shows as signed after ${i} s`);
                return true;
            }
        } catch (e) {
            logger.warn(`could not check this device: ${describe(e)}`);
        }
        await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    logger.warn(`this device does not show as signed after ${tries} s; opening anyway`);
    return false;
}

export async function unlockWithEscrow(client: MatrixClient): Promise<boolean> {
    if (!escrowEnabled() || client.isGuest()) return false;
    const crypto = client.getCrypto();
    if (!crypto) return false;
    try {
        const found = await fetchEscrowedKey(client);
        if (!found) {
            if (signInAgainNeeded) {
                if (await askToSignInAgain()) {
                    logger.info("user chose to sign in again");
                    const { default: dis } = await import("../dispatcher/dispatcher");
                    dis.dispatch({ action: "logout" });
                }
                return false;
            }
            if (!engineLacksKey || !(await client.secretStorage.hasKey())) return false;
            // The account has recovery, but the Engine does not hold the key: ask for it once.
            if (!(await askToEscrowKey())) return false;
            logger.info("user chose to enter their recovery key");
        }

        // Imported here, not at the top: SecurityManager imports this module.
        const { accessSecretStorage } = await import("../SecurityManager");
        const { initialiseDehydrationIfEnabled } = await import("../utils/device/dehydration");
        let backupLoaded = false;
        // With the escrowed key in memory, no prompt; otherwise the stock recovery key prompt,
        // and SecurityManager stores what the user types (storeTypedKey).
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
        logger.info(`device ${verified ? "verified" : "not verified"} with the recovery key`);
        // The app opens when this returns: hold it until this device shows as signed.
        if (verified) await waitUntilSignedByOwner(client);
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
    emitChange();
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
                emitChange();
            });
    }, 0);
}

/**
 * For the settings panel's "Protect my messages" button: make a new recovery key and store
 * it with the Engine. Needs this device verified (it holds the cross-signing keys).
 * Resolves true when the Engine holds the new key.
 */
export async function protectNow(client: MatrixClient): Promise<boolean> {
    if (!escrowEnabled() || settingUpRecovery) return false;
    settingUpRecovery = true;
    emitChange();
    try {
        return await setUpRecovery(client);
    } catch (e) {
        logger.warn(`protecting messages failed: ${describe(e)}`);
        return false;
    } finally {
        settingUpRecovery = false;
        emitChange();
    }
}

/**
 * Why this device should set up (or replace) recovery now, or null. Only when key storage
 * (backup) is on and this device holds the cross-signing keys:
 * - "missing": the account has no secret storage key. Element reports this as "ok" when the
 *   user once dismissed the stock "set up recovery" prompt (account data
 *   io.element.recovery {enabled: false}); with escrow that choice no longer applies.
 * - "not escrowed": the Engine said at login that it has no key, and none was stored since
 *   (the user verified from another device instead of entering the key). A new recovery
 *   key is made and stored, so the next login needs nothing.
 */
async function recoveryNeeded(client: MatrixClient): Promise<"missing" | "not escrowed" | null> {
    const crypto = client.getCrypto();
    if (!crypto) return null;
    if ((await crypto.getActiveSessionBackupVersion()) === null) return null;
    const crossSigning = await crypto.getCrossSigningStatus();
    const cached = crossSigning.privateKeysCachedLocally;
    if (!(cached.masterKey && cached.selfSigningKey && cached.userSigningKey)) return null;
    const secretStorage = await crypto.getSecretStorageStatus();
    if (secretStorage.defaultKeyId === null) return "missing";
    if (engineLacksKey && !escrowHoldsKey(client)) return "not escrowed";
    return null;
}

/**
 * Hook for DeviceListenerCurrentDevice.setDeviceState.
 * - "set_up_recovery" (a new account, an identity reset, or an account from before the
 *   fork): set up recovery automatically instead of asking the user, and return true so the
 *   toast is not shown. `showToast` is called if that fails, so the user still sees the
 *   stock prompt.
 * - "ok": once per page session (the first "ok" comes after this device is verified),
 *   set up a new recovery key if the account has none or the Engine lacks it
 *   (recoveryNeeded). Returns false.
 * Returns false for every other state.
 */
export function handleDeviceState(client: MatrixClient | undefined, state: string, showToast: () => void): boolean {
    if (!client || !escrowEnabled() || client.isGuest()) return false;
    void retryPendingStore(client);
    if (state === "ok") {
        if (!okStateChecked && !settingUpRecovery) {
            okStateChecked = true;
            recoveryNeeded(client)
                .then((reason) => {
                    if (!reason) return;
                    logger.info(`recovery ${reason}: setting up a new recovery key`);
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
