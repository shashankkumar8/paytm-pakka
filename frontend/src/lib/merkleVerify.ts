export interface MerkleProofStep {
  position: "left" | "right";
  hash: string;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * 100% Offline Browser O(log N) SHA-256 Merkle Inclusion Verifier using Web Crypto API.
 * Matches backend/app/merkle_audit.py ("NODE|" + left + "|" + right).
 */
export async function verifyMerkleProofOffline(
  leafHash: string,
  proofPath: MerkleProofStep[],
  expectedRoot: string
): Promise<{ valid: boolean; computedRoot: string }> {
  let curr = leafHash.trim().toLowerCase();
  for (const step of proofPath) {
    const sib = step.hash.trim().toLowerCase();
    curr = step.position === "left"
      ? await sha256Hex(`NODE|${sib}|${curr}`)
      : await sha256Hex(`NODE|${curr}|${sib}`);
  }
  const target = expectedRoot.trim().toLowerCase();
  return { valid: curr === target, computedRoot: curr };
}
