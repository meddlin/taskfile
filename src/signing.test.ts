import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyManifest } from "./signing.js";

function keyPair(): { publicKey: string; sign: (data: Buffer) => string } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    sign: (data) => sign(null, data, privateKey).toString("base64"),
  };
}

const MANIFEST = {
  version: "0.3.0",
  assets: {
    "macos-arm64": { name: "taskfile-0.3.0-macos-arm64.tar.gz", sha256: "a".repeat(64), size: 10 },
  },
};

describe("verifyManifest", () => {
  it("returns the parsed manifest when the signature matches the exact bytes", () => {
    const keys = keyPair();
    const bytes = Buffer.from(JSON.stringify(MANIFEST));

    expect(verifyManifest(bytes, keys.sign(bytes), keys.publicKey)).toEqual(MANIFEST);
  });

  it("rejects a manifest that was altered after signing", () => {
    const keys = keyPair();
    const signature = keys.sign(Buffer.from(JSON.stringify(MANIFEST)));
    const tampered = Buffer.from(JSON.stringify({ ...MANIFEST, version: "9.9.9" }));

    expect(() => verifyManifest(tampered, signature, keys.publicKey)).toThrow(/signature is invalid/);
  });

  it("rejects a manifest signed by a different key", () => {
    const bytes = Buffer.from(JSON.stringify(MANIFEST));

    expect(() => verifyManifest(bytes, keyPair().sign(bytes), keyPair().publicKey)).toThrow(/signature is invalid/);
  });

  it("refuses everything while no signing key is configured", () => {
    const keys = keyPair();
    const bytes = Buffer.from(JSON.stringify(MANIFEST));

    expect(() => verifyManifest(bytes, keys.sign(bytes), "")).toThrow(/no release signing key/);
  });

  it("rejects a correctly signed manifest whose entries could escape the download directory", () => {
    const keys = keyPair();
    const evil = Buffer.from(
      JSON.stringify({
        version: "0.3.0",
        assets: { "macos-arm64": { name: "../../.zshrc", sha256: "a".repeat(64), size: 1 } },
      }),
    );

    expect(() => verifyManifest(evil, keys.sign(evil), keys.publicKey)).toThrow(/Malformed release manifest entry/);
  });
});
