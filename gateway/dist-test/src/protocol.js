/**
 * TTO remote protocol — versioned envelope + message taxonomy.
 *
 * Every message is a JSON object with the shape:
 *   { v: 1, id: string, type: string, payload: {...} }
 *
 * `v` is the protocol version (currently 1). `id` is an opaque request id the
 * sender can use to correlate responses. Peers reject envelopes with an
 * unknown `v` or unknown `type`.
 *
 * The gateway relays these between a remote client and the user's TTO desktop
 * instance. It never executes commands itself — it only routes authorized
 * messages. Terminal data travels as base64 in `payload.data` so the envelope
 * stays a single JSON text frame (simple, resumable, and length-bounded).
 */
export const PROTOCOL_VERSION = 1;
export const PROTOCOL_NAMESPACE = 'tto';
/** Reserved top-level message types (desktop ↔ client via gateway). */
export const MSG = {
    // control
    HELLO: 'hello',
    HEARTBEAT: 'heartbeat',
    PONG: 'pong',
    ACK: 'ack',
    ERROR: 'error',
    // device / presence
    DEVICE_STATUS: 'device.status',
    DEVICE_LIST: 'device.list',
    // pairing
    PAIRING_CREATE: 'pairing.create',
    PAIRING_CONFIRM: 'pairing.confirm',
    PAIRING_STATUS: 'pairing.status',
    // session
    SESSION_LIST: 'session.list',
    SESSION_ATTACH: 'session.attach',
    SESSION_DETACH: 'session.detach',
    SESSION_STATE: 'session.state',
    // terminal
    TERMINAL_INPUT: 'terminal.input',
    TERMINAL_OUTPUT: 'terminal.output',
    TERMINAL_RESIZE: 'terminal.resize',
    TERMINAL_SIGNAL: 'terminal.signal',
    TERMINAL_LIST: 'terminal.list',
    // agent
    AGENT_INPUT: 'agent.input',
    AGENT_OUTPUT: 'agent.output',
    AGENT_STATUS: 'agent.status',
    AGENT_LIST: 'agent.list',
    // files
    FILE_LIST: 'file.list',
    FILE_READ: 'file.read',
    FILE_WRITE: 'file.write',
    FILE_META: 'file.meta',
};
/** Validate an incoming envelope. Returns null when valid, else an error string. */
export function parseEnvelope(raw) {
    if (typeof raw !== 'string')
        return { env: null, error: 'non_text' };
    let obj;
    try {
        obj = JSON.parse(raw);
    }
    catch {
        return { env: null, error: 'bad_json' };
    }
    if (typeof obj !== 'object' || obj === null)
        return { env: null, error: 'bad_object' };
    const e = obj;
    if (typeof e['v'] !== 'number' || e['v'] !== PROTOCOL_VERSION) {
        return { env: null, error: 'unsupported_version' };
    }
    if (typeof e['id'] !== 'string' || !e['id'])
        return { env: null, error: 'missing_id' };
    if (typeof e['type'] !== 'string' || !e['type'])
        return { env: null, error: 'missing_type' };
    const payload = typeof e['payload'] === 'object' && e['payload'] !== null ? e['payload'] : {};
    return {
        env: {
            v: e['v'],
            id: e['id'],
            type: e['type'],
            payload: payload,
        },
    };
}
export function envelope(type, payload, id = newId()) {
    return { v: PROTOCOL_VERSION, id, type, payload };
}
export function newId() {
    // crypto-free stable fallback is fine for request ids; the gateway's auth
    // layer uses node:crypto for anything security-relevant.
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
/** Base64 encode/decode helpers for binary (terminal) payloads. */
export function toB64(data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    let bin = '';
    for (let i = 0; i < bytes.length; i++)
        bin += String.fromCharCode(bytes[i] ?? 0);
    return btoa(bin);
}
export function fromB64(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++)
        out[i] = bin.charCodeAt(i);
    return out;
}
//# sourceMappingURL=protocol.js.map