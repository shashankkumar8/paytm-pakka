import * as ed from "@noble/ed25519";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(obj: Record<string, unknown>): string {
  return JSON.stringify(canonicalize(obj));
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) {
    throw new Error("Invalid hex length");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export interface OfflineVerifyResult {
  valid: boolean;
  status: "PACK_VERIFIED" | "SIGNATURE_MISMATCH" | "MALFORMED_JSON";
  engine: "Web Crypto API (Ed25519)" | "@noble/ed25519 (Fallback)" | "None";
  detail: string;
}

/**
 * Verifies an Ed25519-signed Tri-Rail Evidence Pack 100% offline in the browser
 * using ONLY the public key (never shipping HMAC secrets to the frontend).
 * Uses native Web Crypto API first, with seamless @noble/ed25519 fallback.
 */
export async function verifyEvidencePackOffline(
  rawJsonText: string,
  pinnedPublicKeyHex?: string
): Promise<OfflineVerifyResult> {
  try {
    const parsed = JSON.parse(rawJsonText) as Record<string, unknown>;
    const proof = parsed.cryptographic_proof as
      | { algorithm?: string; signature_hex?: string; public_key_hex?: string }
      | undefined;

    if (!proof || !proof.signature_hex || (!proof.public_key_hex && !pinnedPublicKeyHex)) {
      return {
        valid: false,
        status: "MALFORMED_JSON",
        engine: "None",
        detail: "Missing cryptographic_proof.signature_hex or public_key_hex.",
      };
    }

    const unsigned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k !== "cryptographic_proof") {
        unsigned[k] = v;
      }
    }

    const messageBytes = new TextEncoder().encode(canonicalJson(unsigned));
    const sigBytes = hexToBytes(proof.signature_hex);
    const pubHex = pinnedPublicKeyHex || proof.public_key_hex!;
    const pubBytes = hexToBytes(pubHex);

    // 1. Primary path: Native Web Crypto API Ed25519
    if (typeof window !== "undefined" && window.crypto && window.crypto.subtle) {
      try {
        const cryptoKey = await window.crypto.subtle.importKey(
          "raw",
          pubBytes.buffer as ArrayBuffer,
          { name: "Ed25519" },
          false,
          ["verify"]
        );
        const ok = await window.crypto.subtle.verify(
          "Ed25519",
          cryptoKey,
          sigBytes.buffer as ArrayBuffer,
          messageBytes.buffer as ArrayBuffer
        );
        return ok
          ? {
              valid: true,
              status: "PACK_VERIFIED",
              engine: "Web Crypto API (Ed25519)",
              detail: "Signature verified offline via browser Web Crypto API using public key only.",
            }
          : {
              valid: false,
              status: "SIGNATURE_MISMATCH",
              engine: "Web Crypto API (Ed25519)",
              detail: "Tampering detected: pack bytes do not match Ed25519 signature.",
            };
      } catch {
        // Fall through to pure-JS @noble/ed25519 if runtime lacks native Ed25519 Web Crypto
      }
    }

    // 2. Fallback path: @noble/ed25519
    const ok = await ed.verifyAsync(sigBytes, messageBytes, pubBytes);
    return ok
      ? {
          valid: true,
          status: "PACK_VERIFIED",
          engine: "@noble/ed25519 (Fallback)",
          detail: "Signature verified offline using public key only.",
        }
      : {
          valid: false,
          status: "SIGNATURE_MISMATCH",
          engine: "@noble/ed25519 (Fallback)",
          detail: "Tampering detected: pack bytes do not match Ed25519 signature.",
        };
  } catch (err) {
    return {
      valid: false,
      status: "MALFORMED_JSON",
      engine: "None",
      detail: err instanceof Error ? err.message : "Unable to parse JSON pack.",
    };
  }
}

export interface MerkleVerifyResult {
  valid: boolean;
  computedRoot: string;
  expectedRoot: string;
  engine: string;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * O(log N) offline binary SHA-256 Merkle inclusion proof verifier using native Web Crypto API.
 */
export async function verifyMerkleProofOffline(
  leafHash: string,
  proofPath: Array<{ position: string; hash: string }>,
  expectedRoot: string
): Promise<MerkleVerifyResult> {
  let cur = leafHash.trim();
  for (const step of proofPath) {
    const pos = String(step.position || "").toUpperCase();
    const sib = String(step.hash || "").trim();
    if (pos === "LEFT") {
      cur = await sha256Hex(`NODE|${sib}|${cur}`);
    } else {
      cur = await sha256Hex(`NODE|${cur}|${sib}`);
    }
  }
  return {
    valid: cur === expectedRoot.trim(),
    computedRoot: cur,
    expectedRoot: expectedRoot.trim(),
    engine: "Web Crypto API (SHA-256)",
  };
}
