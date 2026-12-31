import { createPublicKey, verify } from "node:crypto";

/**
 * Base64 (DER/SPKI) ed25519 public key that release manifests must be signed with. Written by
 * `npm run keygen`; while empty, in-app updates refuse to install anything.
 */
export const RELEASE_PUBLIC_KEY = "";

export interface ManifestAsset {
  name: string;
  sha256: string;
  size: number;
}

/** Signed description of a release: one entry per `<platform>-<arch>` self-update tarball. */
export interface Manifest {
  version: string;
  assets: Record<string, ManifestAsset>;
}

const SAFE_FILE_NAME = /^[A-Za-z0-9._~+-]+$/;

function parseManifest(json: string): Manifest {
  const raw = JSON.parse(json) as { version?: unknown; assets?: unknown };
  if (typeof raw.version !== "string" || typeof raw.assets !== "object" || raw.assets === null) {
    throw new Error("Malformed release manifest");
  }

  const assets: Record<string, ManifestAsset> = {};
  for (const [key, value] of Object.entries(raw.assets)) {
    const asset = value as Partial<ManifestAsset>;
    if (
      typeof asset.name !== "string" ||
      !SAFE_FILE_NAME.test(asset.name) ||
      typeof asset.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(asset.sha256) ||
      typeof asset.size !== "number"
    ) {
      throw new Error(`Malformed release manifest entry: ${key}`);
    }
    assets[key] = { name: asset.name, sha256: asset.sha256, size: asset.size };
  }
  return { version: raw.version, assets };
}

/**
 * Checks the detached ed25519 signature over the manifest's exact bytes, then parses it. This is
 * what makes a download trustworthy: the checksums inside are only believed if the maintainer's
 * private key signed them, so a tampered release or mirror can't pass.
 */
export function verifyManifest(
  manifest: Buffer,
  signatureBase64: string,
  publicKeyBase64: string = RELEASE_PUBLIC_KEY,
): Manifest {
  if (!publicKeyBase64) {
    throw new Error("This build has no release signing key configured, so updates can't be verified.");
  }

  const key = createPublicKey({ key: Buffer.from(publicKeyBase64, "base64"), format: "der", type: "spki" });
  const signature = Buffer.from(signatureBase64.trim(), "base64");
  if (!verify(null, manifest, key, signature)) {
    throw new Error("Release manifest signature is invalid; refusing to update.");
  }
  return parseManifest(manifest.toString("utf8"));
}
