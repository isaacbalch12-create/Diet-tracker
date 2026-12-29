import { Buffer } from "buffer";
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;
(globalThis as unknown as { process: { env: Record<string, string> } }).process ??= { env: { NODE_ENV: "production" } };
