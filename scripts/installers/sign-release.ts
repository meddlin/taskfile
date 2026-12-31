import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyManifest } from "../../src/signing.js";
import {
  SignedFile,
  buildManifest,
  missingTarballKeys,
  publicKeyOf,
  readConfiguredPublicKey,
  serializeManifest,
  signManifest,
} from "./release-signing.js";

/**
 * Writes the signed manifest that in-app updates trust, from the tarballs in release/:
 *
 *   npm run sign-release -- --key ~/secrets/taskfile-release-key.pem
 *   TASKFILE_SIGNING_KEY="$(cat key.pem)" npm run sign-release      (CI)
 *
 * Fails unless all four tarballs (macos/linux x arm64/x64) are present, unless --allow-partial is passed.
 *
 * Run it after building the tarballs and upload manifest.json and manifest.json.sig with them.
 */
function main(): void {
  const repoRoot = resolve(fileURLToPath(import.meta.url), "../../..");
  const releaseDir = join(repoRoot, "release");
  const { version } = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { version: string };

  const args = process.argv.slice(2);
  const keyIndex = args.indexOf("--key");
  const privateKey =
    keyIndex !== -1 ? readFileSync(args[keyIndex + 1] ?? "", "utf8") : process.env.TASKFILE_SIGNING_KEY;
  if (!privateKey) {
    throw new Error("Provide the private key with --key <file> or the TASKFILE_SIGNING_KEY environment variable.");
  }

  // Refuse to ship a manifest that every installed copy would reject.
  const embedded = readConfiguredPublicKey(readFileSync(join(repoRoot, "src/signing.ts"), "utf8"));
  const derived = publicKeyOf(privateKey);
  if (embedded !== derived) {
    throw new Error(
      embedded === ""
        ? "src/signing.ts has no public key yet. Run `npm run keygen` first."
        : "This private key doesn't match the public key in src/signing.ts, so apps would reject the update.",
    );
  }

  const pattern = new RegExp(`^taskfile-${version.replace(/\./g, "\\.")}-((?:macos|linux)-(?:x64|arm64))\\.tar\\.gz$`);
  const files: SignedFile[] = [];
  for (const name of existsSync(releaseDir) ? readdirSync(releaseDir).sort() : []) {
    const match = pattern.exec(name);
    if (match) files.push({ key: match[1]!, name, contents: readFileSync(join(releaseDir, name)) });
  }
  if (files.length === 0) {
    throw new Error(`No taskfile-${version}-<platform>-<arch>.tar.gz files in release/. Run \`npm run installers -- --format tarball\` first.`);
  }

  const missing = missingTarballKeys(files.map((file) => file.key));
  if (missing.length > 0 && !args.includes("--allow-partial")) {
    throw new Error(
      `Missing tarballs for ${missing.join(", ")}. Those users couldn't self-update from this release. ` +
        "Build them, or pass --allow-partial if that is intentional.",
    );
  }

  const manifest = serializeManifest(buildManifest(version, files));
  const signature = signManifest(manifest, privateKey);
  verifyManifest(manifest, signature, derived); // sanity check before anything is uploaded

  writeFileSync(join(releaseDir, "manifest.json"), manifest);
  writeFileSync(join(releaseDir, "manifest.json.sig"), `${signature}\n`);
  console.log(`Signed manifest for v${version}: ${files.map((file) => file.key).join(", ")}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
