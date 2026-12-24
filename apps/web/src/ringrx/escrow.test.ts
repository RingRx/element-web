/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatrixError, Method, type MatrixClient } from "matrix-js-sdk/src/matrix";
import { encodeRecoveryKey } from "matrix-js-sdk/src/crypto-api";

import SdkConfig from "../SdkConfig";
import {
    endSignInSession,
    escrowEnabled,
    escrowStatus,
    onEscrowChange,
    protectNow,
    escrowedSecretStorageKey,
    escrowHoldsKey,
    handleDeviceState,
    resetEscrowState,
    storeTypedKey,
    unlockWithEscrow,
    waitUntilSignedByOwner,
} from "./escrow";

const accessSecretStorage = vi.fn(async (func: () => Promise<void>) => func());
vi.mock("../SecurityManager", () => ({
    accessSecretStorage: (func: () => Promise<void>) => accessSecretStorage(func),
    withSecretStorageKeyCache: async (func: () => Promise<void>) => func(),
}));
vi.mock("../utils/device/dehydration", () => ({ initialiseDehydrationIfEnabled: vi.fn() }));
const createDialog = vi.fn();
vi.mock("../Modal", () => ({ default: { createDialog: (...args: unknown[]) => createDialog(...args) } }));
vi.mock("../components/views/dialogs/QuestionDialog", () => ({ default: "QuestionDialog" }));
const dispatch = vi.fn();
vi.mock("../dispatcher/dispatcher", () => ({ default: { dispatch: (...args: unknown[]) => dispatch(...args) } }));
const addOrReplaceToast = vi.fn();
vi.mock("../stores/ToastStore", () => ({
    default: { sharedInstance: () => ({ addOrReplaceToast, dismissToast: vi.fn() }) },
}));
vi.mock("@element-hq/web-shared-components", () => ({ GenericToast: "GenericToast" }));
vi.mock("../utils/crypto/resetKeyBackup", () => ({ resetKeyBackupAndWait: vi.fn() }));
vi.mock("../device-listener", () => ({
    RECOVERY_ACCOUNT_DATA_KEY: "io.element.recovery",
    DeviceListener: {
        sharedInstance: () => ({
            keyStorageOutOfSyncNeedsBackupReset: async () => false,
            whilePaused: async (fn: () => Promise<void>) => fn(),
        }),
    },
}));

const KEY = new Uint8Array(32).fill(7);
const RECOVERY_KEY = encodeRecoveryKey(KEY)!;

function makeClient(
    overrides: { defaultKeyId?: string | null; keyMatches?: boolean; hasRecovery?: boolean } = {},
): MatrixClient {
    const crypto = {
        getKeyBackupInfo: vi.fn().mockResolvedValue({ version: "1" }),
        loadSessionBackupPrivateKeyFromSecretStorage: vi.fn().mockResolvedValue(undefined),
        restoreKeyBackup: vi.fn().mockResolvedValue(undefined),
        getCrossSigningKeyId: vi.fn().mockResolvedValue("master-key"),
        getDeviceVerificationStatus: vi.fn().mockResolvedValue({ signedByOwner: true }),
    };
    return {
        getSafeUserId: () => "@alice:dev.example.com",
        getDeviceId: () => "NEWDEVICE",
        getDomain: () => "dev.example.com",
        isGuest: () => false,
        getAuthMetadata: vi.fn().mockResolvedValue({ issuer: "https://auth.dev.example.com/" }),
        getCrypto: () => crypto,
        http: { authedRequest: vi.fn() },
        secretStorage: {
            hasKey: vi.fn().mockResolvedValue(overrides.hasRecovery ?? true),
            getDefaultKeyId: vi
                .fn()
                .mockResolvedValue(overrides.defaultKeyId === undefined ? "KEYID" : overrides.defaultKeyId),
            getKey: vi.fn().mockResolvedValue(["KEYID", { algorithm: "m.secret_storage.v1.aes-hmac-sha2" }]),
            checkKey: vi.fn().mockResolvedValue(overrides.keyMatches ?? true),
        },
    } as unknown as MatrixClient;
}

describe("ringrx escrow", () => {
    beforeEach(() => {
        resetEscrowState();
        localStorage.clear();
        accessSecretStorage.mockClear();
        createDialog.mockReset();
        dispatch.mockReset();
        addOrReplaceToast.mockReset();
        createDialog.mockReturnValue({ finished: Promise.resolve([false]) });
    });

    afterEach(() => {
        SdkConfig.reset();
    });

    describe("when not enabled in config.json", () => {
        it("does nothing", async () => {
            const client = makeClient();
            expect(escrowEnabled()).toBe(false);
            expect(await unlockWithEscrow(client)).toBe(false);
            expect(handleDeviceState(client, "set_up_recovery", vi.fn())).toBe(false);
            storeTypedKey(client, "KEYID", KEY);
            await endSignInSession(client);
            expect(client.http.authedRequest).not.toHaveBeenCalled();
            expect(escrowHoldsKey(client)).toBe(false);
        });
    });

    describe("when enabled", () => {
        beforeEach(() => {
            SdkConfig.put({ ringrx: { escrow: true } } as any);
        });

        it("fetches the key from the Engine on the server name, verifies the device and restores the backup", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockResolvedValue({ key_id: "KEYID", recovery_key: RECOVERY_KEY });

            expect(await unlockWithEscrow(client)).toBe(true);

            expect(client.http.authedRequest).toHaveBeenCalledWith(Method.Get, "/recovery_key", undefined, undefined, {
                baseUrl: "https://dev.example.com",
                prefix: "/synapse",
                inhibitLogoutEmit: true,
            });
            expect(accessSecretStorage).toHaveBeenCalledTimes(1);
            expect(client.getCrypto()!.loadSessionBackupPrivateKeyFromSecretStorage).toHaveBeenCalled();
            expect(client.getCrypto()!.restoreKeyBackup).toHaveBeenCalled();
            expect(escrowedSecretStorageKey(client, "KEYID")).toEqual(KEY);
            expect(escrowHoldsKey(client)).toBe(true);
        });

        it("asks the Engine only once per page session", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockRejectedValue(new MatrixError({ errcode: "M_FORBIDDEN" }, 403));
            expect(await unlockWithEscrow(client)).toBe(false);
            expect(await unlockWithEscrow(client)).toBe(false);
            expect(client.http.authedRequest).toHaveBeenCalledTimes(1);
        });

        it("asks for the recovery key when the Engine has none, and falls back if the user has none", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockRejectedValue(new MatrixError({ errcode: "M_NOT_FOUND" }, 404));
            expect(await unlockWithEscrow(client)).toBe(false);
            expect(createDialog).toHaveBeenCalledWith(
                "QuestionDialog",
                expect.objectContaining({ button: "Enter recovery key", cancelButton: "I don't have it" }),
            );
            expect(accessSecretStorage).not.toHaveBeenCalled();
            expect(escrowHoldsKey(client)).toBe(false);
        });

        it("unlocks with the key the user enters when the Engine has none", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockRejectedValue(new MatrixError({ errcode: "M_NOT_FOUND" }, 404));
            createDialog.mockReturnValue({ finished: Promise.resolve([true]) });
            expect(await unlockWithEscrow(client)).toBe(true);
            // The stock key prompt runs inside accessSecretStorage; SecurityManager stores the typed key.
            expect(accessSecretStorage).toHaveBeenCalledTimes(1);
        });

        it("offers to sign in again when the Engine holds a key this sign-in cannot fetch", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockRejectedValue(new MatrixError({ errcode: "M_FORBIDDEN" }, 403));
            createDialog.mockReturnValue({ finished: Promise.resolve([true]) });

            expect(await unlockWithEscrow(client)).toBe(false);

            expect(createDialog).toHaveBeenCalledTimes(1);
            expect(createDialog).toHaveBeenCalledWith(
                "QuestionDialog",
                expect.objectContaining({ button: "Sign in again", cancelButton: "Not now" }),
            );
            expect(dispatch).toHaveBeenCalledWith({ action: "logout" });
            expect(accessSecretStorage).not.toHaveBeenCalled();
        });

        it("keeps the stored key when the user does not sign in again", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockRejectedValue(new MatrixError({ errcode: "M_FORBIDDEN" }, 403));
            expect(await unlockWithEscrow(client)).toBe(false);
            expect(dispatch).not.toHaveBeenCalled();

            // Verified another way: the Engine's key is still the account's key, so no new one is made.
            const crypto = client.getCrypto() as any;
            crypto.getActiveSessionBackupVersion = vi.fn().mockResolvedValue("1");
            crypto.getSecretStorageStatus = vi.fn().mockResolvedValue({ ready: true, defaultKeyId: "KEYID" });
            crypto.getCrossSigningStatus = vi.fn().mockResolvedValue({
                privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
            });
            crypto.createRecoveryKeyFromPassphrase = vi.fn();
            expect(handleDeviceState(client, "ok", vi.fn())).toBe(false);
            await new Promise((resolve) => setTimeout(resolve, 10));
            expect(crypto.createRecoveryKeyFromPassphrase).not.toHaveBeenCalled();
        });

        it("ends the sign-in session at sign-out, and fetches again at the next sign-in", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockRejectedValueOnce(
                new MatrixError({ errcode: "M_FORBIDDEN" }, 403),
            );
            expect(await unlockWithEscrow(client)).toBe(false);

            vi.mocked(client.http.authedRequest).mockResolvedValueOnce(undefined);
            await endSignInSession(client);
            expect(client.http.authedRequest).toHaveBeenLastCalledWith(Method.Post, "/logout", undefined, undefined, {
                baseUrl: "https://dev.example.com",
                prefix: "/synapse",
                inhibitLogoutEmit: true,
                rawResponseBody: true,
                localTimeoutMs: 4000,
            });

            vi.mocked(client.http.authedRequest).mockResolvedValue({ key_id: "KEYID", recovery_key: RECOVERY_KEY });
            expect(await unlockWithEscrow(client)).toBe(true);
            expect(client.http.authedRequest).toHaveBeenCalledTimes(3);
        });

        it("expires the MAS cookie at sign-out", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockResolvedValue(undefined);
            const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
            vi.stubGlobal("fetch", fetchMock);
            try {
                await endSignInSession(client);
            } finally {
                vi.unstubAllGlobals();
            }
            expect(fetchMock).toHaveBeenCalledWith(
                new URL("https://auth.dev.example.com/ringrx/forget-session"),
                expect.objectContaining({ method: "POST", credentials: "include" }),
            );
        });

        it("never stops a sign-out", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockRejectedValue(new MatrixError({ errcode: "M_UNKNOWN" }, 503));
            vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
            try {
                await expect(endSignInSession(client)).resolves.toBeUndefined();
                vi.mocked(client.http.authedRequest).mockRejectedValue(new Error("timeout"));
                vi.mocked(client.getAuthMetadata).mockRejectedValue(new Error("no metadata"));
                await expect(endSignInSession(client)).resolves.toBeUndefined();
            } finally {
                vi.unstubAllGlobals();
            }
        });

        it("does not ask when the account has no recovery at all", async () => {
            const client = makeClient({ hasRecovery: false });
            vi.mocked(client.http.authedRequest).mockRejectedValue(new MatrixError({ errcode: "M_NOT_FOUND" }, 404));
            expect(await unlockWithEscrow(client)).toBe(false);
            expect(createDialog).not.toHaveBeenCalled();
        });

        it("does not ask when the Engine is unreachable", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockRejectedValue(new MatrixError({ errcode: "M_UNKNOWN" }, 503));
            expect(await unlockWithEscrow(client)).toBe(false);
            expect(createDialog).not.toHaveBeenCalled();
        });

        it("makes and stores a new recovery key after the user verified another way", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockRejectedValueOnce(
                new MatrixError({ errcode: "M_NOT_FOUND" }, 404),
            );
            expect(await unlockWithEscrow(client)).toBe(false);

            // Later: verified from another device; the account still has its old recovery key.
            const crypto = client.getCrypto() as any;
            crypto.getActiveSessionBackupVersion = vi.fn().mockResolvedValue("1");
            crypto.getSecretStorageStatus = vi.fn().mockResolvedValue({ ready: true, defaultKeyId: "OLD" });
            crypto.getCrossSigningStatus = vi.fn().mockResolvedValue({
                privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
            });
            crypto.createRecoveryKeyFromPassphrase = vi
                .fn()
                .mockResolvedValue({ privateKey: KEY, encodedPrivateKey: RECOVERY_KEY });
            crypto.bootstrapSecretStorage = vi.fn().mockResolvedValue(undefined);
            (client as any).setAccountData = vi.fn().mockResolvedValue(undefined);
            vi.mocked(client.http.authedRequest).mockResolvedValue(undefined);

            expect(handleDeviceState(client, "ok", vi.fn())).toBe(false);
            await vi.waitFor(() => expect(escrowHoldsKey(client)).toBe(true));
            expect(crypto.bootstrapSecretStorage).toHaveBeenCalledWith(
                expect.objectContaining({ setupNewSecretStorage: true }),
            );
        });

        it("ignores a key that is not the account's default secret storage key", async () => {
            const client = makeClient({ defaultKeyId: "OTHER" });
            vi.mocked(client.http.authedRequest).mockResolvedValue({ key_id: "KEYID", recovery_key: RECOVERY_KEY });
            expect(await unlockWithEscrow(client)).toBe(false);
            expect(escrowedSecretStorageKey(client, "KEYID")).toBeNull();
        });

        it("ignores a key that does not open secret storage", async () => {
            const client = makeClient({ keyMatches: false });
            vi.mocked(client.http.authedRequest).mockResolvedValue({ key_id: "KEYID", recovery_key: RECOVERY_KEY });
            expect(await unlockWithEscrow(client)).toBe(false);
            expect(escrowedSecretStorageKey(client, "KEYID")).toBeNull();
        });

        it("stores a key the user typed", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockResolvedValue(undefined);
            storeTypedKey(client, "KEYID", KEY);
            await vi.waitFor(() => expect(escrowHoldsKey(client)).toBe(true));
            expect(client.http.authedRequest).toHaveBeenCalledWith(
                Method.Put,
                "/recovery_key",
                undefined,
                { key_id: "KEYID", recovery_key: RECOVERY_KEY },
                // 204 has no body: not read as JSON
                expect.objectContaining({
                    baseUrl: "https://dev.example.com",
                    prefix: "/synapse",
                    rawResponseBody: true,
                }),
            );
            expect(escrowedSecretStorageKey(client, "KEYID")).toEqual(KEY);
        });

        it("sets up recovery when the account has none and the device could make it", async () => {
            const client = makeClient();
            const crypto = client.getCrypto() as any;
            crypto.getActiveSessionBackupVersion = vi.fn().mockResolvedValue("1");
            crypto.getSecretStorageStatus = vi.fn().mockResolvedValue({ ready: false, defaultKeyId: null });
            crypto.getCrossSigningStatus = vi.fn().mockResolvedValue({
                privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
            });
            crypto.createRecoveryKeyFromPassphrase = vi
                .fn()
                .mockResolvedValue({ privateKey: KEY, encodedPrivateKey: RECOVERY_KEY });
            crypto.bootstrapSecretStorage = vi.fn().mockResolvedValue(undefined);
            (client as any).setAccountData = vi.fn().mockResolvedValue(undefined);
            vi.mocked(client.http.authedRequest).mockResolvedValue(undefined);

            expect(handleDeviceState(client, "ok", vi.fn())).toBe(false);
            await vi.waitFor(() => expect(escrowHoldsKey(client)).toBe(true));
            expect(crypto.bootstrapSecretStorage).toHaveBeenCalledWith(
                expect.objectContaining({ setupNewSecretStorage: true }),
            );
            expect(client.http.authedRequest).toHaveBeenCalledWith(
                Method.Put,
                "/recovery_key",
                undefined,
                { key_id: "KEYID", recovery_key: RECOVERY_KEY },
                expect.anything(),
            );
        });

        it("leaves an account with recovery alone", async () => {
            const client = makeClient();
            const crypto = client.getCrypto() as any;
            crypto.getActiveSessionBackupVersion = vi.fn().mockResolvedValue("1");
            crypto.getSecretStorageStatus = vi.fn().mockResolvedValue({ ready: true, defaultKeyId: "KEYID" });
            crypto.getCrossSigningStatus = vi.fn().mockResolvedValue({
                privateKeysCachedLocally: { masterKey: true, selfSigningKey: true, userSigningKey: true },
            });
            crypto.bootstrapSecretStorage = vi.fn();
            expect(handleDeviceState(client, "ok", vi.fn())).toBe(false);
            await vi.waitFor(() => expect(crypto.getSecretStorageStatus).toHaveBeenCalled());
            await new Promise((r) => setTimeout(r, 10));
            expect(crypto.bootstrapSecretStorage).not.toHaveBeenCalled();
            expect(client.http.authedRequest).not.toHaveBeenCalled();
        });

        it("reports the recovery state for the settings panel", async () => {
            const client = makeClient({ defaultKeyId: null });
            expect(await escrowStatus(client)).toBe("no_recovery");

            const withKey = makeClient();
            expect(await escrowStatus(withKey)).toBe("not_held");
            vi.mocked(withKey.http.authedRequest).mockResolvedValue(undefined);
            const changed = vi.fn();
            onEscrowChange(changed);
            storeTypedKey(withKey, "KEYID", KEY);
            await vi.waitFor(() => expect(changed).toHaveBeenCalled());
            expect(await escrowStatus(withKey)).toBe("held");
        });

        it("tells the user once when their key is stored", async () => {
            const client = makeClient();
            vi.mocked(client.http.authedRequest).mockResolvedValue(undefined);
            storeTypedKey(client, "KEYID", KEY);
            await vi.waitFor(() => expect(addOrReplaceToast).toHaveBeenCalledTimes(1));
            expect(addOrReplaceToast).toHaveBeenCalledWith(
                expect.objectContaining({ title: "Your messages are protected", component: "GenericToast" }),
            );
            storeTypedKey(client, "KEYID", KEY);
            await new Promise((r) => setTimeout(r, 10));
            expect(addOrReplaceToast).toHaveBeenCalledTimes(1);
        });

        it("protects messages on request with a new key", async () => {
            const client = makeClient();
            const crypto = client.getCrypto() as any;
            crypto.createRecoveryKeyFromPassphrase = vi
                .fn()
                .mockResolvedValue({ privateKey: KEY, encodedPrivateKey: RECOVERY_KEY });
            crypto.bootstrapSecretStorage = vi.fn().mockResolvedValue(undefined);
            (client as any).setAccountData = vi.fn().mockResolvedValue(undefined);
            vi.mocked(client.http.authedRequest).mockResolvedValue(undefined);
            expect(await protectNow(client)).toBe(true);
            expect(await escrowStatus(client)).toBe("held");
        });

        it("reports a failed store from the button", async () => {
            const client = makeClient();
            const crypto = client.getCrypto() as any;
            crypto.createRecoveryKeyFromPassphrase = vi
                .fn()
                .mockResolvedValue({ privateKey: KEY, encodedPrivateKey: RECOVERY_KEY });
            crypto.bootstrapSecretStorage = vi.fn().mockResolvedValue(undefined);
            (client as any).setAccountData = vi.fn().mockResolvedValue(undefined);
            vi.mocked(client.http.authedRequest).mockRejectedValue(new MatrixError({ errcode: "M_UNKNOWN" }, 503));
            expect(await protectNow(client)).toBe(false);
            expect(await escrowStatus(client)).toBe("not_held");
        });

        it("handles only the set-up-recovery state", () => {
            vi.useFakeTimers();
            try {
                const client = makeClient();
                expect(handleDeviceState(client, "verify_this_session", vi.fn())).toBe(false);
                expect(handleDeviceState(client, "key_storage_out_of_sync", vi.fn())).toBe(false);
                expect(handleDeviceState(client, "set_up_recovery", vi.fn())).toBe(true);
                // A second recheck while the first setup runs does not start another.
                expect(handleDeviceState(client, "set_up_recovery", vi.fn())).toBe(true);
            } finally {
                vi.useRealTimers();
            }
        });
    });

    // Sent at once after sign-in, a message carried this device's keys without the signature.
    describe("waitUntilSignedByOwner", () => {
        it("returns once the crypto store shows this device as signed", async () => {
            const client = makeClient();
            const crypto = client.getCrypto() as any;
            crypto.getDeviceVerificationStatus
                .mockResolvedValueOnce({ signedByOwner: false })
                .mockResolvedValueOnce({ signedByOwner: true });
            expect(await waitUntilSignedByOwner(client, 5, 0)).toBe(true);
            expect(crypto.getDeviceVerificationStatus).toHaveBeenCalledWith("@alice:dev.example.com", "NEWDEVICE");
            expect(crypto.getDeviceVerificationStatus).toHaveBeenCalledTimes(2);
        });

        it("gives up after the last try, so the app still opens", async () => {
            const client = makeClient();
            (client.getCrypto() as any).getDeviceVerificationStatus.mockResolvedValue({ signedByOwner: false });
            expect(await waitUntilSignedByOwner(client, 3, 0)).toBe(false);
            expect((client.getCrypto() as any).getDeviceVerificationStatus).toHaveBeenCalledTimes(3);
        });
    });
});
