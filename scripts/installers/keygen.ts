import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isInsideDir, readConfiguredPublicKey, setConfiguredPublicKey } from "./release-signing.js";

/**
 * One-time setup for release signing:
 *
 *   npm run keygen -- --out ~/secrets/taskfile-release-key.pem
 *
 * Writes the private key to --out (mode 0600, never overwritten) and embeds the matching public
 * key in src/signing.ts. Keep the private key out of the repo; commit the src/signing.ts change.
 * Replacing a key that is already embedded strands every install that has it, so that needs --force.
 */
function main(): void {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf("--out");
  const out = outIndex === -1 ? undefined : args[outIndex + 1];
  if (!out) {
    throw new Error("Usage: npm run keygen -- --out <path-for-private-key.pem> [--force]");
  }
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  if (isInsideDir(repoRoot, out)) {
    throw new Error("Write the private key outside the repository so it can't be committed by accident.");
  }
  if (existsSync(out)) {
    throw new Error(`${out} already exists; refusing to overwrite a private key.`);
  }

  const signingFile = join(repoRoot, "src/signing.ts");
  const source = readFileSync(signingFile, "utf8");
  if (readConfiguredPublicKey(source) !== "" && !args.includes("--force")) {
    throw new Error(
      "src/signing.ts already has a public key. Installs that contain it will reject updates signed " +
        "with a new key. Pass --force only if you mean to rotate.",
    );
  }

  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(out, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 });
  writeFileSync(
    signingFile,
    setConfiguredPublicKey(source, publicKey.export({ format: "der", type: "spki" }).toString("base64")),
  );

  console.log(`Private key written to ${out}`);
  console.log("Public key embedded in src/signing.ts; commit that change.");
  console.log("Keep the private key somewhere safe (a password manager); it is the only way to sign updates.");
  console.log("For CI, store its contents as a secret and pass it to `npm run sign-release` as TASKFILE_SIGNING_KEY.");
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
