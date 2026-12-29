/** Browser stand-in for the parts of node:crypto the app uses. */
import { Buffer } from "buffer";
import { sha256 } from "@noble/hashes/sha2.js";

export function randomUUID(): string {
  return crypto.randomUUID();
}

export function randomBytes(n: number): Buffer {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
}

const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

class Hash {
  private parts: Uint8Array[] = [];
  update(data: string | Uint8Array) {
    this.parts.push(typeof data === "string" ? new TextEncoder().encode(data) : data);
    return this;
  }
  digest(): Buffer;
  digest(enc: "hex" | "base64" | "base64url"): string;
  digest(enc?: "hex" | "base64" | "base64url"): Buffer | string {
    const len = this.parts.reduce((a, p) => a + p.length, 0);
    const all = new Uint8Array(len);
    let o = 0;
    for (const p of this.parts) {
      all.set(p, o);
      o += p.length;
    }
    const out = Buffer.from(sha256(all));
    if (!enc) return out;
    if (enc === "base64url") return b64url(out);
    return out.toString(enc);
  }
}

export function createHash(alg: string) {
  if (alg !== "sha256") throw new Error(`Unsupported hash ${alg}`);
  return new Hash();
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// Buffer#toString("base64url") is missing from the polyfill: patch it in once.
const proto = Buffer.prototype as unknown as { toString: (enc?: string, ...rest: unknown[]) => string };
const orig = proto.toString;
proto.toString = function (this: Buffer, enc?: string, ...rest: unknown[]) {
  if (enc === "base64url") return b64url(this);
  return orig.call(this, enc, ...rest);
};

const nodeCrypto = { randomUUID, randomBytes, createHash, timingSafeEqual };
export default nodeCrypto;
