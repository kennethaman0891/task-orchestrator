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
export declare const PROTOCOL_VERSION = 1;
export declare const PROTOCOL_NAMESPACE = "tto";
/** Reserved top-level message types (desktop ↔ client via gateway). */
export declare const MSG: {
    readonly HELLO: "hello";
    readonly HEARTBEAT: "heartbeat";
    readonly PONG: "pong";
    readonly ACK: "ack";
    readonly ERROR: "error";
    readonly DEVICE_STATUS: "device.status";
    readonly DEVICE_LIST: "device.list";
    readonly PAIRING_CREATE: "pairing.create";
    readonly PAIRING_CONFIRM: "pairing.confirm";
    readonly PAIRING_STATUS: "pairing.status";
    readonly SESSION_LIST: "session.list";
    readonly SESSION_ATTACH: "session.attach";
    readonly SESSION_DETACH: "session.detach";
    readonly SESSION_STATE: "session.state";
    readonly TERMINAL_INPUT: "terminal.input";
    readonly TERMINAL_OUTPUT: "terminal.output";
    readonly TERMINAL_RESIZE: "terminal.resize";
    readonly TERMINAL_SIGNAL: "terminal.signal";
    readonly TERMINAL_LIST: "terminal.list";
    readonly AGENT_INPUT: "agent.input";
    readonly AGENT_OUTPUT: "agent.output";
    readonly AGENT_STATUS: "agent.status";
    readonly AGENT_LIST: "agent.list";
    readonly FILE_LIST: "file.list";
    readonly FILE_READ: "file.read";
    readonly FILE_WRITE: "file.write";
    readonly FILE_META: "file.meta";
};
export type MsgType = (typeof MSG)[keyof typeof MSG];
export interface Envelope {
    v: number;
    id: string;
    type: string;
    payload: Record<string, unknown>;
}
/** Validate an incoming envelope. Returns null when valid, else an error string. */
export declare function parseEnvelope(raw: unknown): {
    env: Envelope | null;
    error?: string;
};
export declare function envelope(type: MsgType | string, payload: Record<string, unknown>, id?: string): Envelope;
export declare function newId(): string;
/** Base64 encode/decode helpers for binary (terminal) payloads. */
export declare function toB64(data: Uint8Array | ArrayBuffer): string;
export declare function fromB64(b64: string): Uint8Array;
