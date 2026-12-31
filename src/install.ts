import { execFile } from "node:child_process";
import * as fs from "fs";
import * as path from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

/**
 * Self-updating ("managed") installs lay out as:
 *
 *   <root>/versions/<version>/{runtime,app}   one directory per installed version
 *   <root>/current -> versions/<version>      symlink the launcher runs through
 *
 * Updating adds a new versions/ directory and flips `current`; nothing the running process is
 * using is modified, and no root privileges are needed because <root> is under the user's home.
 */
export type InstallKind =
  | { kind: "managed"; root: string; version: string }
  /** Installed system-wide by the .pkg / .deb / .exe; the app can't write there. */
  | { kind: "system" }
  /** npm, `npm run dev`, or anything else we don't manage. */
  | { kind: "other" };

const VERSION_DIR = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

export function detectInstall(execPath: string = process.execPath): InstallKind {
  let resolved = execPath;
  try {
    // macOS reports the path as invoked, which goes through the `current` symlink.
    resolved = fs.realpathSync(execPath);
  } catch {
    // Fall through with the unresolved path.
  }

  const runtimeDir = path.dirname(resolved);
  const versionDir = path.dirname(runtimeDir);
  const versionsDir = path.dirname(versionDir);

  if (
    path.basename(runtimeDir) === "runtime" &&
    path.basename(versionsDir) === "versions" &&
    VERSION_DIR.test(path.basename(versionDir))
  ) {
    return { kind: "managed", root: path.dirname(versionsDir), version: path.basename(versionDir) };
  }

  if (path.basename(runtimeDir) === "runtime" && path.basename(versionDir) === "taskfile") {
    return { kind: "system" };
  }

  return { kind: "other" };
}

export async function extractTarball(tarball: string, dest: string): Promise<void> {
  await execFileAsync("tar", ["-xzf", tarball, "-C", dest]);
}

/** Unpacks a release tarball into `versions/<version>`, only exposing the directory once it's complete. */
export async function installVersion(
  root: string,
  version: string,
  tarball: string,
  extract: (tarball: string, dest: string) => Promise<void> = extractTarball,
): Promise<string> {
  if (!VERSION_DIR.test(version)) {
    throw new Error(`Refusing to install unexpected version "${version}"`);
  }

  const versionsDir = path.join(root, "versions");
  const finalDir = path.join(versionsDir, version);
  const partialDir = path.join(versionsDir, `.${version}.partial`);

  fs.mkdirSync(versionsDir, { recursive: true });
  fs.rmSync(partialDir, { recursive: true, force: true });
  fs.mkdirSync(partialDir);

  try {
    await extract(tarball, partialDir);
    for (const required of [path.join("runtime", "node"), path.join("app", "dist", "index.js")]) {
      if (!fs.existsSync(path.join(partialDir, required))) {
        throw new Error(`The downloaded update is missing ${required}`);
      }
    }
    fs.rmSync(finalDir, { recursive: true, force: true });
    fs.renameSync(partialDir, finalDir);
  } catch (error) {
    fs.rmSync(partialDir, { recursive: true, force: true });
    throw error;
  }
  return finalDir;
}

/** Atomically points `current` at a version (rename over a temp symlink, so there's never a missing link). */
export function activateVersion(root: string, version: string): void {
  const current = path.join(root, "current");
  const next = path.join(root, `.current.${process.pid}`);

  fs.rmSync(next, { force: true });
  fs.symlinkSync(path.join("versions", version), next);
  fs.renameSync(next, current);
}

/** Deletes every installed version except those listed, which must include the one currently running. */
export function pruneVersions(root: string, keep: string[]): void {
  const versionsDir = path.join(root, "versions");
  for (const entry of fs.readdirSync(versionsDir)) {
    if (!keep.includes(entry)) {
      fs.rmSync(path.join(versionsDir, entry), { recursive: true, force: true });
    }
  }
}
