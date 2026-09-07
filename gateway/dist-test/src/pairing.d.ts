import type { Store } from './store.js';
export interface PairingResponse {
    ok: boolean;
    reason?: string;
    code?: string;
    deviceId?: string;
    deviceName?: string;
    expiresAt?: number;
    credential?: string;
}
/** Desktop requests a pairing code for a new device identity. */
export declare function createPairing(store: Store, opts: {
    deviceId: string;
    devicePublicKey: string;
    deviceName: string;
}, ttlMs: number): PairingResponse;
/** User (in the client) confirms a pairing code. Marks it used, links the user. */
export declare function confirmPairing(store: Store, code: string, userId: string): PairingResponse;
/** Desktop polls its pairing status. */
export declare function pairingStatus(store: Store, deviceId: string): {
    ok: boolean;
    status?: string;
    deviceId?: string;
};
/** Desktop requests a random challenge nonce to sign. */
export declare function pairingChallenge(store: Store, deviceId: string, nonceTtlMs: number): {
    ok: boolean;
    reason?: string;
    nonce?: string;
};
/**
 * Desktop proves possession of the device private key by signing the nonce
 * with Ed25519, then receives its credential (issued once, stored hashed).
 */
export declare function pairingClaim(store: Store, deviceId: string, nonce: string, signatureBase64: string): {
    ok: boolean;
    reason?: string;
    credential?: string;
    deviceId?: string;
};
