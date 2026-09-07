export interface GatewayConfig {
    host: string;
    wssPort: number;
    httpPort: number | null;
    /** Path to SQLite database file. Storage is swappable (see store.ts). */
    dbPath: string;
    /** Static web/mobile client directory to serve over HTTP (optional). */
    webClientDir: string | null;
    /** TLS cert/key for WSS. If absent, falls back to plain WS (dev only). */
    tlsCertPath: string | null;
    tlsKeyPath: string | null;
    /** First-run bootstrap admin credentials. */
    adminUsername: string;
    adminPassword: string;
    /** Session / token lifetimes (ms). */
    accessTokenTtlMs: number;
    refreshTokenTtlMs: number;
    pairingCodeTtlMs: number;
    /** Heartbeat / presence timeouts (ms). */
    heartbeatIntervalMs: number;
    offlineAfterMs: number;
    /** Simple per-IP rate limits. */
    maxAuthAttemptsPerMinute: number;
    maxPairingAttemptsPerMinute: number;
    /** Max message size a peer may send (protects against runaway relays). */
    maxMessageBytes: number;
    /** Base URL published to clients for building links (e.g. wss://host:port). */
    publicUrl: string;
    /** When true, log protocol-level message names (never payload contents). */
    verbose: boolean;
}
export declare function loadConfig(): GatewayConfig;
/** True when TLS cert/key are both present → WSS is available. */
export declare function wssAvailable(cfg: GatewayConfig): boolean;
export declare function loadTls(cfg: GatewayConfig): {
    key: Buffer;
    cert: Buffer;
} | null;
/** Redact a string for logging — never reveal secrets/tokens. */
export declare function redacted(v: string | undefined | null): string;
