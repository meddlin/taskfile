import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyManifest } from "../../src/signing.js";
import {
  buildManifest,
  isInsideDir,
  missingTarballKeys,
  publicKeyOf,
  readConfiguredPublicKey,
  serializeManifest,
  setConfiguredPublicKey,
  signManifest,
} from "./release-signing.js";

describe("release signing", () => {
  const privateKey = generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }).toString();

  // The point of this test is the contract between the release scripts and the app: whatever
  // sign-release produces must be exactly what the shipped verifyManifest accepts.
  it("produces a manifest and signature that the app's verifier accepts", () => {
    const manifest = serializeManifest(
      buildManifest("0.3.0", [
        { key: "macos-arm64", name: "taskfile-0.3.0-macos-arm64.tar.gz", contents: Buffer.from("tarball bytes") },
      ]),
    );

    const verified = verifyManifest(manifest, signManifest(manifest, privateKey), publicKeyOf(privateKey));

    expect(verified.version).toBe("0.3.0");
    expect(verified.assets["macos-arm64"]).toMatchObject({ name: "taskfile-0.3.0-macos-arm64.tar.gz", size: 13 });
    expect(verified.assets["macos-arm64"]!.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reads and rewrites the embedded public key in src/signing.ts", () => {
    const source = 'export const RELEASE_PUBLIC_KEY = "";\nexport const OTHER = "x";\n';

    const updated = setConfiguredPublicKey(source, "abc123");

    expect(readConfiguredPublicKey(updated)).toBe("abc123");
    expect(updated).toContain('export const OTHER = "x";');
    expect(() => setConfiguredPublicKey("nothing here", "abc")).toThrow(/Could not find/);
  });

  it("reports which platform tarballs a release is still missing", () => {
    expect(missingTarballKeys(["macos-arm64", "macos-x64", "linux-x64", "linux-arm64"])).toEqual([]);
    expect(missingTarballKeys(["macos-arm64", "macos-x64"])).toEqual(["linux-x64", "linux-arm64"]);
  });

  it("recognises paths inside the repo, including via .. segments, but not siblings with a shared prefix", () => {
    expect(isInsideDir("/work/taskfile", "/work/taskfile/key.pem")).toBe(true);
    expect(isInsideDir("/work/taskfile", "/work/taskfile/../taskfile/keys/a.pem")).toBe(true);
    expect(isInsideDir("/work/taskfile", "/work/taskfile-secrets/key.pem")).toBe(false);
    expect(isInsideDir("/work/taskfile", "/home/me/secrets/key.pem")).toBe(false);
  });
});
