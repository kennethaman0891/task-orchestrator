import type { WebSocket } from 'ws';
import type { Store } from './store.js';
import type { Envelope } from './protocol.js';
/**
 * Connection registry + routing.
 *
 * Two kinds of peers connect:
 *  - DESKTOP peers: the user's TTO desktop app, connected OUTBOUND from the
 *    home network. Authenticates with its device credential. One live
 *    connection per device (a new connection replaces a stale one).
 *  - CLIENT peers: the user's phone/web client. Authenticates with a user
 *    access token, then subscribes to a device id to relay messages to it.
 *
 * The gateway NEVER executes commands; it only forwards authenticated
 * envelopes between a client and the matching desktop device. Everything
 * a client sends to a device is scoped by: the client's user identity, the
 * device's owner, and the device's permission grants.
 */
export type PeerKind = 'desktop' | 'client';
export interface Peer {
    id: string;
    kind: PeerKind;
    ws: WebSocket;
    /** Desktop: device id. Client: device id it is controlling (subscribed). */
    deviceId: string | null;
    userId: string | null;
    authedAt: number;
    alive: boolean;
}
export interface RouterEvents {
    onDesktopConnected: (deviceId: string) => void;
    onDesktopDisconnected: (deviceId: string) => void;
    onClientConnected: (userId: string) => void;
    onClientDisconnected: (userId: string) => void;
}
export declare class Router {
    private store;
    private cfg;
    private desktops;
    private clients;
    private socketToDevice;
    private events;
    private offlineTimer;
    constructor(store: Store, cfg: {
        offlineAfterMs: number;
        heartbeatIntervalMs: number;
    }, events: RouterEvents);
    close(): void;
    isDeviceOnline(deviceId: string): boolean;
    deviceStatus(deviceId: string): {
        online: boolean;
        lastSeen: number | null;
    };
    private markStaleOffline;
    /** Register a DESKTOP (device) connection. Replaces any stale one. */
    registerDesktop(ws: WebSocket, deviceId: string): Peer;
    /** Register a CLIENT connection (authenticated user controlling a device). */
    registerClient(ws: WebSocket, userId: string, deviceId: string | null): Peer;
    unregister(peer: Peer): void;
    /** Send an envelope to a desktop device by id. Returns false if offline. */
    sendToDesktop(deviceId: string, env: Envelope): boolean;
    /** Send an envelope to a client socket. Returns false if offline. */
    sendToClient(socketId: string, env: Envelope): boolean;
    /** Route a message from a client to the desktop it controls (authorized). */
    routeClientToDesktop(socketId: string, env: Envelope): {
        ok: boolean;
        error?: string;
    };
    /** Route a message from a desktop to all clients controlling that device. */
    routeDesktopToClients(deviceId: string, env: Envelope): number;
    /** Map a message type to the permission resource it requires. */
    private permissionFor;
    private deviceAllows;
    /** Device id of a live desktop socket, or null. */
    deviceIdForSocket(ws: WebSocket): string | null;
    /** Client peer for a socket, or null. */
    clientForSocket(ws: WebSocket): Peer | null;
    /** Live desktop peer for a device, or null. */
    desktopForDevice(deviceId: string): Peer | null;
    /** Live connection counts (for health/status). */
    counts(): {
        desktops: number;
        clients: number;
    };
    /** Hard-close a live desktop connection (e.g. revocation). */
    kickDesktop(deviceId: string, code?: number, reason?: string): void;
    /** Send a hello/status snapshot to a peer. */
    statusSnapshot(socketId: string): void;
}
/** Handshake helpers shared by server + tests. */
export declare function authenticateDesktop(store: Store, deviceId: string, credential: string): {
    ok: boolean;
    error?: string;
};
export declare function authenticateClient(store: Store, token: string): {
    ok: boolean;
    user?: import('./store.js').UserRow;
    error?: string;
};
