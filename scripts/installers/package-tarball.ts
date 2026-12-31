import { run } from "./exec.js";

/**
 * Archives a staged tree (`runtime/`, `app/`, `LICENSE` at the top level) as the per-user package.
 * The same file is what `scripts/install.sh` unpacks on first install and what in-app updates
 * download, so its layout must match `installVersion` in src/install.ts.
 */
export function packageTarball(stage: string, outFile: string): void {
  // COPYFILE_DISABLE stops macOS tar from adding AppleDouble "._*" entries for extended attributes.
  run("tar", ["-czf", outFile, "-C", stage, "."], { env: { COPYFILE_DISABLE: "1" } });
}
