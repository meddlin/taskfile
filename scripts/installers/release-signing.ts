import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { isAbsolute, relative as relativePath, resolve as resolvePath } from "node:path";
import type { Manifest } from "../../src/signing.js";

export interface SignedFile {
  /** `<platform>-<arch>`, as looked up by the app. */
  key: string;
  name: string;
  contents: Buffer;
}

export function buildManifest(version: string, files: SignedFile[]): Manifest {
  const assets: Manifest["assets"] = {};
  for (const file of files) {
    assets[file.key] = {
      name: file.name,
      sha256: createHash("sha256").update(file.contents).digest("hex"),
      size: file.contents.length,
    };
  }
  return { version, assets };
}

/** Serialised once, then signed byte-for-byte: the app verifies the exact bytes it downloads. */
export function serializeManifest(manifest: Manifest): Buffer {
  return Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
}

export function signManifest(manifest: Buffer, privateKeyPem: string): string {
  return sign(null, manifest, createPrivateKey(privateKeyPem)).toString("base64");
}

/** The base64 SPKI public key matching a private key, in the format `RELEASE_PUBLIC_KEY` holds. */
export function publicKeyOf(privateKeyPem: string): string {
  return createPublicKey(createPrivateKey(privateKeyPem)).export({ format: "der", type: "spki" }).toString("base64");
}

/** Every platform-arch the app can run on; a release missing one leaves those users unable to self-update. */
export const EXPECTED_TARBALL_KEYS = ["macos-arm64", "macos-x64", "linux-x64", "linux-arm64"];

export function missingTarballKeys(present: string[]): string[] {
  return EXPECTED_TARBALL_KEYS.filter((key) => !present.includes(key));
}

/** True when `child` is `parent` itself or somewhere beneath it. */
export function isInsideDir(parent: string, child: string): boolean {
  const relative = relativePath(resolvePath(parent), resolvePath(child));
  return relative === "" || (!relative.startsWith("..") && !isAbsolute(relative));
}

const PUBLIC_KEY_LINE = /^export const RELEASE_PUBLIC_KEY = "[^"]*";$/m;

export function readConfiguredPublicKey(signingSource: string): string {
  const match = /^export const RELEASE_PUBLIC_KEY = "([^"]*)";$/m.exec(signingSource);
  if (!match) throw new Error("Could not find RELEASE_PUBLIC_KEY in src/signing.ts");
  return match[1]!;
}

export function setConfiguredPublicKey(signingSource: string, publicKey: string): string {
  if (!PUBLIC_KEY_LINE.test(signingSource)) throw new Error("Could not find RELEASE_PUBLIC_KEY in src/signing.ts");
  return signingSource.replace(PUBLIC_KEY_LINE, `export const RELEASE_PUBLIC_KEY = "${publicKey}";`);
}
