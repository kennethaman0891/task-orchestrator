/**
 * Storage abstraction for the gateway. The default implementation uses
 * node:sqlite (zero native deps). The interface is intentionally small so a
 * PostgreSQL adapter can be dropped in behind it without touching the rest of
 * the gateway (see gateway/README.md → Production).
 *
 * Stored secrets are ALWAYS pre-hashed by the caller (auth.ts). We never store
 * raw passwords, tokens, or private keys. Terminal output is never persisted.
 */
export interface DeviceRow {
    id: string;
    name: string;
    public_key: string;
    credential_hash: string;
    credential_salt: string;
    user_id: string | null;
    created_at: number;
    last_seen: number | null;
    revoked: boolean;
}
export interface UserRow {
    id: string;
    username: string;
    password_hash: string;
    password_salt: string;
    created_at: number;
}
export interface SessionRow {
    token_hash: string;
    kind: 'access' | 'refresh';
    user_id: string;
    device_id: string | null;
    expires_at: number;
    created_at: number;
}
export interface PairingRow {
    code_hash: string;
    code_salt: string;
    device_id: string;
    device_public_key: string;
    device_name: string;
    user_id: string | null;
    status: 'pending' | 'used' | 'expired' | 'revoked' | 'claimed';
    expires_at: number;
    created_at: number;
    used_by: string | null;
    nonce: string | null;
    nonce_expires_at: number | null;
}
export interface PermissionRow {
    device_id: string;
    resource: string;
    allow: boolean;
}
export interface Store {
    close(): void;
    createUser(u: Omit<UserRow, 'created_at'>): void;
    getUserByUsername(username: string): UserRow | null;
    getUserById(id: string): UserRow | null;
    createDevice(d: Omit<DeviceRow, 'created_at' | 'last_seen'>): void;
    getDevice(id: string): DeviceRow | null;
    getDevicesForUser(userId: string): DeviceRow[];
    updateDeviceLastSeen(id: string, ts: number): void;
    revokeDevice(id: string): void;
    setDeviceCredentials(id: string, hash: string, salt: string): void;
    linkDeviceToUser(id: string, userId: string): void;
    createSession(s: SessionRow): void;
    getSession(tokenHash: string): SessionRow | null;
    deleteSession(tokenHash: string): void;
    deleteSessionsForUser(userId: string, kind?: SessionRow['kind']): void;
    deleteSessionsForDevice(deviceId: string): void;
    createPairing(p: PairingRow): void;
    getPairingByDevice(deviceId: string): PairingRow | null;
    getPendingPairings(): PairingRow[];
    updatePairingStatus(codeHash: string, status: PairingRow['status'], usedBy?: string | null): void;
    setPairingNonce(codeHash: string, nonce: string, expiresAt: number): void;
    purgeExpiredPairings(now: number): void;
    getPermissions(deviceId: string): PermissionRow[];
    setPermission(deviceId: string, resource: string, allow: boolean): void;
}
export declare function openStore(dbPath: string): Store;
