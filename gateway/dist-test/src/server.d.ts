import type { GatewayConfig } from './config.js';
import type { Store } from './store.js';
import { Router } from './router.js';
export interface GatewayServer {
    router: Router;
    start(): void;
    stop(): void;
    /** For tests: access live peer counts. */
    presence(): {
        desktops: number;
        clients: number;
    };
    /** The bound WSS port (useful when configured with port 0 in tests). */
    port(): number;
}
export declare function createGatewayServer(store: Store, cfg: GatewayConfig): GatewayServer;
