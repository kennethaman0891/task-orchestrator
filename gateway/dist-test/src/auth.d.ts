import type { Store, UserRow, DeviceRow } from './store.js';
export declare function newId(prefix?: string): string;
export declare function randomToken(): string;
export declare function sha256(value: string): string;
export declare function hashSecret(secret: string, salt: string): string;
export declare function verifySecret(secret: string, salt: string, expectedHash: string): boolean;
/** The bootstrap admin is created on first run from config. */
export declare function ensureAdminUser(store: Store, username: string, password: string): void;
export interface AuthResult {
    ok: boolean;
    reason?: string;
    user?: UserRow;
    accessToken?: string;
    refreshToken?: string;
}
export declare function loginWithPassword(store: Store, username: string, password: string, accessTtlMs: number, refreshTtlMs: number): AuthResult;
/** Refresh: exchange a valid refresh token for a new access+refresh pair. */
export declare function refreshSession(store: Store, refreshToken: string, accessTtlMs: number, refreshTtlMs: number): AuthResult;
/** Validate an access token → user (or null). Expired tokens are removed. */
export declare function authenticateAccessToken(store: Store, token: string): UserRow | null;
export declare function logoutToken(store: Store, token: string): void;
export declare function verifyDeviceCredential(device: DeviceRow, credential: string): boolean;
export declare class RateLimiter {
    private windowMs;
    private max;
    private hits;
    constructor(windowMs?: number, max?: number);
    /** Returns true when the key is allowed (under limit). */
    allow(key: string, now?: number): boolean;
    reset(key: string): void;
}
