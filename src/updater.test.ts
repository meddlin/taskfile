import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  applyUpdate,
  checkForUpdate,
  compareVersions,
  downloadUpdate,
  findChecksum,
  installInstruction,
  selectInstallerAsset,
  type AvailableUpdate,
  type ReleaseAsset,
} from "./updater.js";

const BASE = "https://github.com/meddlin/taskfile/releases/download/v0.3.0";

function asset(name: string, size = 0): ReleaseAsset {
  return { name, size, browser_download_url: `${BASE}/${name}` };
}

const ASSETS = [
  asset("taskfile-0.3.0-macos-arm64.pkg"),
  asset("taskfile-0.3.0-macos-x64.pkg"),
  asset("taskfile_0.3.0_amd64.deb"),
  asset("taskfile_0.3.0_arm64.deb"),
  asset("taskfile-0.3.0-windows-x64-setup.exe"),
  asset("SHA256SUMS"),
];

function sha256(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

function fakeFetch(routes: Record<string, () => Response>): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0]) => {
    const route = routes[String(input)];
    if (!route) throw new Error(`Unexpected fetch: ${String(input)}`);
    return route();
  }) as typeof fetch;
}

describe("compareVersions", () => {
  it("orders by major, minor, then patch numerically", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "0.99.99")).toBeGreaterThan(0);
    expect(compareVersions("0.2.2", "0.2.10")).toBeLessThan(0);
    expect(compareVersions("v0.2.2", "0.2.2")).toBe(0);
  });

  it("ranks a prerelease below its release and orders prerelease identifiers", () => {
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0-rc.2", "1.0.0-rc.10")).toBeLessThan(0);
    expect(compareVersions("1.0.0-alpha", "1.0.0-alpha.1")).toBeLessThan(0);
    expect(compareVersions("1.0.0-alpha.1", "1.0.0-beta")).toBeLessThan(0);
  });

  it("throws on a version that isn't semver", () => {
    expect(() => compareVersions("nightly", "1.0.0")).toThrow(/Cannot compare/);
  });
});

describe("selectInstallerAsset", () => {
  it.each([
    ["macos", "arm64", "taskfile-0.3.0-macos-arm64.pkg"],
    ["macos", "x64", "taskfile-0.3.0-macos-x64.pkg"],
    ["linux", "x64", "taskfile_0.3.0_amd64.deb"],
    ["linux", "arm64", "taskfile_0.3.0_arm64.deb"],
    ["windows", "x64", "taskfile-0.3.0-windows-x64-setup.exe"],
    ["windows", "arm64", "taskfile-0.3.0-windows-x64-setup.exe"],
  ] as const)("picks the %s/%s installer", (platform, arch, expected) => {
    expect(selectInstallerAsset(ASSETS, platform, arch)?.name).toBe(expected);
  });

  it("returns undefined when the release has no installer for the architecture", () => {
    expect(selectInstallerAsset(ASSETS, "linux", "ia32")).toBeUndefined();
    expect(selectInstallerAsset(ASSETS.filter((a) => !a.name.endsWith(".pkg")), "macos", "arm64")).toBeUndefined();
  });
});

describe("findChecksum", () => {
  const hash = "a".repeat(64);

  it("reads text-mode and binary-mode shasum lines", () => {
    expect(findChecksum(`${hash}  one.pkg\n${"b".repeat(64)} *two.deb\n`, "one.pkg")).toBe(hash);
    expect(findChecksum(`${hash}  one.pkg\n${"B".repeat(64)} *two.deb\n`, "two.deb")).toBe("b".repeat(64));
  });

  it("does not match on a partial file name", () => {
    expect(findChecksum(`${hash}  one.pkg.sig\n`, "one.pkg")).toBeUndefined();
  });
});

describe("installInstruction", () => {
  it("quotes paths so a home directory with spaces or quotes can't break the command", () => {
    expect(installInstruction("/Users/a b/it's/x.pkg", "macos")).toBe(
      "sudo installer -pkg '/Users/a b/it'\\''s/x.pkg' -target /",
    );
    expect(installInstruction("/home/u/x.deb", "linux")).toBe("sudo apt install '/home/u/x.deb'");
  });
});

describe("checkForUpdate", () => {
  const LATEST = "https://api.github.com/repos/meddlin/taskfile/releases/latest";

  function release(tag: string, assets = ASSETS): () => Response {
    return () => Response.json({ tag_name: tag, html_url: `https://github.com/meddlin/taskfile/releases/tag/${tag}`, assets });
  }

  it("reports an available update with the installer for this platform", async () => {
    const result = await checkForUpdate({
      fetchImpl: fakeFetch({ [LATEST]: release("v0.3.0") }),
      currentVersion: "0.2.2",
      platform: "macos",
      arch: "arm64",
    });

    expect(result).toMatchObject({
      status: "available",
      latestVersion: "0.3.0",
      currentVersion: "0.2.2",
      asset: { name: "taskfile-0.3.0-macos-arm64.pkg" },
      checksumsAsset: { name: "SHA256SUMS" },
    });
  });

  it("reports up-to-date when the latest release is the current or an older version", async () => {
    for (const latest of ["v0.2.2", "v0.1.0"]) {
      const result = await checkForUpdate({
        fetchImpl: fakeFetch({ [LATEST]: release(latest) }),
        currentVersion: "0.2.2",
      });
      expect(result.status).toBe("up-to-date");
    }
  });

  it("still reports the update, without an asset, when the release has no installer for this platform", async () => {
    const result = await checkForUpdate({
      fetchImpl: fakeFetch({ [LATEST]: release("v0.3.0", [asset("SHA256SUMS")]) }),
      currentVersion: "0.2.2",
      platform: "linux",
      arch: "x64",
    });

    expect(result).toMatchObject({ status: "available", asset: undefined });
  });

  it("returns an error result instead of throwing on HTTP and network failures", async () => {
    const httpError = await checkForUpdate({
      fetchImpl: fakeFetch({ [LATEST]: () => new Response("rate limited", { status: 403, statusText: "Forbidden" }) }),
      currentVersion: "0.2.2",
    });
    expect(httpError).toEqual({ status: "error", message: "GitHub returned 403 Forbidden" });

    const offline = await checkForUpdate({ fetchImpl: fakeFetch({}), currentVersion: "0.2.2" });
    expect(offline.status).toBe("error");
  });
});

describe("downloadUpdate", () => {
  const CONTENT = "pretend this is an installer";
  const NAME = "taskfile-0.3.0-macos-arm64.pkg";
  let tempHome: string;
  let originalHome: string | undefined;
  let dir: string;

  beforeEach(() => {
    originalHome = process.env.HOME;
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "taskfile-test-"));
    process.env.HOME = tempHome;
    dir = path.join(tempHome, "updates");
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  });

  function update(overrides: Partial<AvailableUpdate> = {}): AvailableUpdate {
    return {
      status: "available",
      currentVersion: "0.2.2",
      latestVersion: "0.3.0",
      releaseUrl: "https://github.com/meddlin/taskfile/releases/tag/v0.3.0",
      asset: asset(NAME, CONTENT.length),
      checksumsAsset: asset("SHA256SUMS"),
      assets: ASSETS,
      ...overrides,
    };
  }

  function routes(content: string, checksum: string): Record<string, () => Response> {
    return {
      [`${BASE}/${NAME}`]: () => new Response(content),
      [`${BASE}/SHA256SUMS`]: () => new Response(`${checksum}  ${NAME}\n`),
    };
  }

  it("saves a verified installer under its real name and reports progress", async () => {
    const progress: number[] = [];

    const { filePath } = await downloadUpdate(update(), {
      fetchImpl: fakeFetch(routes(CONTENT, sha256(CONTENT))),
      dir,
      onProgress: (received) => progress.push(received),
    });

    expect(filePath).toBe(path.join(dir, NAME));
    expect(fs.readFileSync(filePath, "utf8")).toBe(CONTENT);
    expect(progress.at(-1)).toBe(CONTENT.length);
    expect(fs.readdirSync(dir)).toEqual([NAME]);
  });

  it("discards the file when the checksum doesn't match", async () => {
    await expect(
      downloadUpdate(update(), { fetchImpl: fakeFetch(routes("tampered", sha256(CONTENT))), dir }),
    ).rejects.toThrow(/Checksum mismatch/);

    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("refuses to download without a SHA256SUMS entry for the installer", async () => {
    await expect(downloadUpdate(update({ checksumsAsset: undefined }), { dir })).rejects.toThrow(/can't be verified/);

    await expect(
      downloadUpdate(update(), {
        fetchImpl: fakeFetch({
          ...routes(CONTENT, sha256(CONTENT)),
          [`${BASE}/SHA256SUMS`]: () => new Response(`${sha256(CONTENT)}  something-else.pkg\n`),
        }),
        dir,
      }),
    ).rejects.toThrow(/no entry for/);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it("refuses URLs outside this project's releases and file names that could escape the directory", async () => {
    const neverFetch = fakeFetch({});

    await expect(
      downloadUpdate(update({ asset: { ...asset(NAME), browser_download_url: `https://evil.example/${NAME}` } }), {
        fetchImpl: neverFetch,
        dir,
      }),
    ).rejects.toThrow(/Refusing to download/);

    await expect(
      downloadUpdate(update({ asset: { ...asset("../../.bashrc"), browser_download_url: `${BASE}/x` } }), {
        fetchImpl: neverFetch,
        dir,
      }),
    ).rejects.toThrow(/Unexpected release file name/);
  });

  it("explains when the release has no installer for this platform", async () => {
    await expect(downloadUpdate(update({ asset: undefined }), { dir })).rejects.toThrow(/no installer for your platform/);
  });
});

// Integration: exercises the real tar extraction, signature check and symlink switch together.
// Only the network is faked. Requires a `tar` binary (present on macOS and Linux).
describe("applyUpdate", () => {
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const TARBALL = "taskfile-0.3.0-macos-arm64.tar.gz";
  let tempHome: string;
  let originalHome: string | undefined;
  let root: string;
  let tarballBytes: Buffer;

  beforeEach(() => {
    originalHome = process.env.HOME;
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "taskfile-test-"));
    process.env.HOME = tempHome;

    // A managed install at 0.2.2, with a stale 0.1.0 that pruning should remove.
    root = path.join(tempHome, "taskfile");
    for (const version of ["0.1.0", "0.2.2"]) {
      fs.mkdirSync(path.join(root, "versions", version, "runtime"), { recursive: true });
      fs.writeFileSync(path.join(root, "versions", version, "runtime", "node"), "");
    }
    fs.symlinkSync(path.join("versions", "0.2.2"), path.join(root, "current"));

    const tree = path.join(tempHome, "tree");
    fs.mkdirSync(path.join(tree, "runtime"), { recursive: true });
    fs.mkdirSync(path.join(tree, "app", "dist"), { recursive: true });
    fs.writeFileSync(path.join(tree, "runtime", "node"), "node 0.3.0");
    fs.writeFileSync(path.join(tree, "app", "dist", "index.js"), "console.log('0.3.0')");
    execFileSync("tar", ["-czf", path.join(tempHome, TARBALL), "-C", tree, "."]);
    tarballBytes = fs.readFileSync(path.join(tempHome, TARBALL));
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  });

  function manifestFor(overrides: { version?: string; sha256?: string } = {}): Buffer {
    return Buffer.from(
      JSON.stringify({
        version: overrides.version ?? "0.3.0",
        assets: {
          "macos-arm64": {
            name: TARBALL,
            sha256: overrides.sha256 ?? createHash("sha256").update(tarballBytes).digest("hex"),
            size: tarballBytes.length,
          },
        },
      }),
    );
  }

  function run(manifest: Buffer, signingKey = keys.privateKey, tarball: Buffer = tarballBytes) {
    const update: AvailableUpdate = {
      status: "available",
      currentVersion: "0.2.2",
      latestVersion: "0.3.0",
      releaseUrl: "https://github.com/meddlin/taskfile/releases/tag/v0.3.0",
      assets: [asset(TARBALL), asset("manifest.json"), asset("manifest.json.sig")],
    };
    return applyUpdate(update, {
      install: { kind: "managed", root, version: "0.2.2" },
      platform: "macos",
      arch: "arm64",
      publicKey,
      dir: path.join(tempHome, "updates"),
      fetchImpl: fakeFetch({
        [`${BASE}/manifest.json`]: () => new Response(manifest),
        [`${BASE}/manifest.json.sig`]: () => new Response(sign(null, manifest, signingKey).toString("base64")),
        [`${BASE}/${TARBALL}`]: () => new Response(tarball),
      }),
    });
  }

  it("installs the new version, switches current to it, and prunes old versions but not the running one", async () => {
    await expect(run(manifestFor())).resolves.toEqual({ version: "0.3.0" });

    expect(fs.readlinkSync(path.join(root, "current"))).toBe(path.join("versions", "0.3.0"));
    expect(fs.readFileSync(path.join(root, "current", "runtime", "node"), "utf8")).toBe("node 0.3.0");
    expect(fs.readdirSync(path.join(root, "versions")).sort()).toEqual(["0.2.2", "0.3.0"]);
    expect(fs.readdirSync(path.join(tempHome, "updates"))).toEqual([]);
  });

  it("changes nothing when the tarball doesn't match the signed checksum", async () => {
    await expect(run(manifestFor(), keys.privateKey, Buffer.from("tampered"))).rejects.toThrow(/Checksum mismatch/);

    expect(fs.readlinkSync(path.join(root, "current"))).toBe(path.join("versions", "0.2.2"));
    expect(fs.readdirSync(path.join(root, "versions")).sort()).toEqual(["0.1.0", "0.2.2"]);
  });

  it("refuses a manifest signed with the wrong key before downloading anything", async () => {
    const attacker = generateKeyPairSync("ed25519").privateKey;

    await expect(run(manifestFor(), attacker)).rejects.toThrow(/signature is invalid/);
    expect(fs.existsSync(path.join(tempHome, "updates"))).toBe(false);
  });

  it("refuses a validly signed manifest for a different version than the release being installed", async () => {
    await expect(run(manifestFor({ version: "0.2.9" }))).rejects.toThrow(/not v0.3.0/);
  });

  it("refuses to run on installs it doesn't manage", async () => {
    const update = { status: "available", latestVersion: "0.3.0", assets: [] } as unknown as AvailableUpdate;

    await expect(applyUpdate(update, { install: { kind: "system" } as never })).rejects.toThrow(/wasn't installed/);
  });
});
