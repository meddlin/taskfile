import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "node:url";

// Integration test for scripts/install.sh, the first-install path of the per-user layout.
// It runs the real script with HOME pointed at a temp directory and a local `file://` release
// directory standing in for GitHub, so nothing touches the network or the developer's real home.
// The tarball's "node" is a shell script that echoes its arguments, which is enough to prove the
// generated launcher runs the right runtime against the right app entry point.
// Requires sh, curl, tar and sha256sum/shasum (macOS and Linux); skipped on Windows.
const INSTALL_SH = path.join(path.dirname(fileURLToPath(import.meta.url)), "install.sh");
const platform = process.platform === "darwin" ? "macos" : "linux";
const arch = process.arch === "arm64" ? "arm64" : "x64";

describe.skipIf(process.platform === "win32")("install.sh", () => {
  let tempDir: string;
  let home: string;
  let releases: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "taskfile-test-"));
    home = path.join(tempDir, "home");
    releases = path.join(tempDir, "releases");
    fs.mkdirSync(home);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** Publishes a fake release under both `latest/download` and `download/v<version>`. */
  function publish(version: string, options: { latest?: boolean; badChecksum?: boolean; platformKey?: string } = {}): void {
    const tree = path.join(tempDir, `tree-${version}`);
    fs.mkdirSync(path.join(tree, "runtime"), { recursive: true });
    fs.mkdirSync(path.join(tree, "app", "dist"), { recursive: true });
    fs.writeFileSync(path.join(tree, "runtime", "node"), '#!/bin/sh\necho "node $@"\n', { mode: 0o755 });
    fs.writeFileSync(path.join(tree, "app", "dist", "index.js"), "");

    const name = `taskfile-${version}-${options.platformKey ?? `${platform}-${arch}`}.tar.gz`;
    const tarball = path.join(tempDir, name);
    execFileSync("tar", ["-czf", tarball, "-C", tree, "."]);
    const hash = options.badChecksum ? "0".repeat(64) : createHash("sha256").update(fs.readFileSync(tarball)).digest("hex");

    const dirs = [path.join(releases, "download", `v${version}`)];
    if (options.latest !== false) dirs.push(path.join(releases, "latest", "download"));
    for (const dir of dirs) {
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(tarball, path.join(dir, name));
      fs.writeFileSync(path.join(dir, "SHA256SUMS"), `${hash}  ${name}\n`);
    }
  }

  function install(extraEnv: Record<string, string> = {}) {
    return spawnSync("sh", [INSTALL_SH], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: home, TASKFILE_RELEASE_BASE: `file://${releases}`, ...extraEnv },
    });
  }

  const root = () => path.join(home, ".local", "share", "taskfile");
  const launcher = () => path.join(home, ".local", "bin", "taskfile");

  it("installs the latest release for the current user and writes a launcher that runs it", () => {
    publish("0.3.0");

    const result = install();

    expect(result.status, result.stderr).toBe(0);
    expect(fs.readlinkSync(path.join(root(), "current"))).toBe(path.join("versions", "0.3.0"));
    const run = spawnSync(launcher(), ["--version"], { encoding: "utf8" });
    expect(run.stdout.trim()).toBe(`node ${root()}/current/app/dist/index.js --version`);
  });

  it("installing a newer release switches current over and keeps the previous version on disk", () => {
    publish("0.2.0", { latest: false });
    publish("0.3.0");

    expect(install({ TASKFILE_VERSION: "0.2.0" }).status).toBe(0);
    expect(fs.readlinkSync(path.join(root(), "current"))).toBe(path.join("versions", "0.2.0"));

    expect(install().status).toBe(0);
    expect(fs.readlinkSync(path.join(root(), "current"))).toBe(path.join("versions", "0.3.0"));
    expect(fs.readdirSync(path.join(root(), "versions")).sort()).toEqual(["0.2.0", "0.3.0"]);
  });

  it("installs nothing when the download doesn't match its published checksum", () => {
    publish("0.3.0", { badChecksum: true });

    const result = install();

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/checksum mismatch/);
    expect(fs.existsSync(root())).toBe(false);
    expect(fs.existsSync(launcher())).toBe(false);
  });

  it("explains when the release has no package for this platform", () => {
    publish("0.3.0", { platformKey: "freebsd-x64" });

    const result = install();

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/no package for/);
  });
});
