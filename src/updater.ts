import { createHash } from "node:crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { activateVersion, detectInstall, installVersion, pruneVersions, type InstallKind } from "./install.js";
import { verifyManifest } from "./signing.js";
import { readVersion } from "./version.js";

const GITHUB_REPO = "meddlin/taskfile";
const LATEST_RELEASE_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const DOWNLOAD_URL_PREFIX = `https://github.com/${GITHUB_REPO}/releases/download/`;
const CHECKSUMS_FILE = "SHA256SUMS";
const MANIFEST_FILE = "manifest.json";
const MANIFEST_SIGNATURE_FILE = "manifest.json.sig";
const CHECK_TIMEOUT_MS = 10_000;

export type InstallerPlatform = "macos" | "linux" | "windows";

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface Release {
  tag_name: string;
  html_url: string;
  assets: ReleaseAsset[];
}

export interface AvailableUpdate {
  status: "available";
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  /** Installer for this OS/arch, if the release has one. */
  asset?: ReleaseAsset;
  checksumsAsset?: ReleaseAsset;
  /** Everything attached to the release; self-updates look up the tarball named by the signed manifest. */
  assets: ReleaseAsset[];
}

export type UpdateCheck =
  | { status: "up-to-date"; currentVersion: string; latestVersion: string }
  | AvailableUpdate
  | { status: "error"; message: string };

interface Semver {
  core: [number, number, number];
  prerelease: string[];
}

function parseVersion(version: string): Semver | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(version.trim());
  if (!match) return undefined;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/** Semver precedence: negative if a < b, positive if a > b. Throws on versions that aren't semver. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) {
    throw new Error(`Cannot compare versions "${a}" and "${b}"`);
  }

  for (let i = 0; i < 3; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i]! - right.core[i]!;
  }

  // A release outranks any prerelease of the same version.
  if (left.prerelease.length === 0 || right.prerelease.length === 0) {
    return right.prerelease.length - left.prerelease.length;
  }

  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < length; i++) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNumeric = /^\d+$/.test(l);
    const rNumeric = /^\d+$/.test(r);
    if (lNumeric && rNumeric) return Number(l) - Number(r);
    if (lNumeric) return -1;
    if (rNumeric) return 1;
    return l < r ? -1 : 1;
  }
  return 0;
}

export function hostInstallerPlatform(nodePlatform: string = process.platform): InstallerPlatform | undefined {
  switch (nodePlatform) {
    case "darwin":
      return "macos";
    case "linux":
      return "linux";
    case "win32":
      return "windows";
    default:
      return undefined;
  }
}

/** Picks the installer built for this OS/arch. Names follow scripts/installers/targets.ts `artifactName`. */
export function selectInstallerAsset(
  assets: ReleaseAsset[],
  platform: InstallerPlatform | undefined = hostInstallerPlatform(),
  arch: string = process.arch,
): ReleaseAsset | undefined {
  if (!platform) return undefined;

  switch (platform) {
    case "macos":
      return assets.find((asset) => asset.name.endsWith(`-macos-${arch}.pkg`));
    case "linux": {
      const debArch = arch === "x64" ? "amd64" : arch;
      return assets.find((asset) => asset.name.endsWith(`_${debArch}.deb`));
    }
    case "windows":
      // Windows on ARM runs the x64 installer under emulation.
      return assets.find((asset) => asset.name.endsWith("-windows-x64-setup.exe"));
  }
}

export interface CheckOptions {
  fetchImpl?: typeof fetch;
  currentVersion?: string;
  platform?: InstallerPlatform;
  arch?: string;
}

export async function checkForUpdate(options: CheckOptions = {}): Promise<UpdateCheck> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const currentVersion = options.currentVersion ?? readVersion();

  try {
    const response = await fetchImpl(LATEST_RELEASE_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "taskfile-updater" },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (!response.ok) {
      return { status: "error", message: `GitHub returned ${response.status} ${response.statusText}`.trim() };
    }

    const release = (await response.json()) as Release;
    const latestVersion = release.tag_name.replace(/^v/, "");

    if (compareVersions(latestVersion, currentVersion) <= 0) {
      return { status: "up-to-date", currentVersion, latestVersion };
    }

    return {
      status: "available",
      currentVersion,
      latestVersion,
      releaseUrl: release.html_url,
      asset: selectInstallerAsset(release.assets, options.platform, options.arch),
      checksumsAsset: release.assets.find((asset) => asset.name === CHECKSUMS_FILE),
      assets: release.assets,
    };
  } catch (error) {
    return { status: "error", message: `Could not check for updates: ${errorMessage(error)}` };
  }
}

/** Finds the SHA-256 for `fileName` in `shasum -a 256` output (`<hash>  <name>` or `<hash> *<name>`). */
export function findChecksum(shasums: string, fileName: string): string | undefined {
  for (const line of shasums.split("\n")) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line.trim());
    if (match && match[2] === fileName) {
      return match[1]!.toLowerCase();
    }
  }
  return undefined;
}

export function getUpdatesDir(): string {
  return path.join(os.homedir(), ".taskfile", "updates");
}

export interface DownloadOptions {
  fetchImpl?: typeof fetch;
  dir?: string;
  onProgress?: (received: number, total: number | undefined) => void;
}

function assertTrustedAsset(asset: ReleaseAsset): void {
  if (!asset.browser_download_url.startsWith(DOWNLOAD_URL_PREFIX)) {
    throw new Error(`Refusing to download from ${asset.browser_download_url}`);
  }
  if (!/^[A-Za-z0-9._~+-]+$/.test(asset.name)) {
    throw new Error(`Unexpected release file name: ${asset.name}`);
  }
}

async function fetchBytes(asset: ReleaseAsset, fetchImpl: typeof fetch): Promise<Buffer> {
  assertTrustedAsset(asset);
  const response = await fetchImpl(asset.browser_download_url);
  if (!response.ok) {
    throw new Error(`Could not fetch ${asset.name} (${response.status})`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Streams a release asset to `<dir>/<name>`, only giving it its real name once its SHA-256 matches
 * `expected`. The URL and file name come from the GitHub API response, so both are validated rather
 * than trusted.
 */
async function downloadVerified(
  asset: ReleaseAsset,
  expected: string,
  options: DownloadOptions,
): Promise<string> {
  assertTrustedAsset(asset);
  const fetchImpl = options.fetchImpl ?? fetch;

  const response = await fetchImpl(asset.browser_download_url);
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (${response.status} ${response.statusText})`.trim());
  }
  const contentLength = Number(response.headers.get("content-length"));
  const total = contentLength > 0 ? contentLength : asset.size > 0 ? asset.size : undefined;

  const dir = options.dir ?? getUpdatesDir();
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, asset.name);
  const partPath = `${filePath}.part`;

  const hash = createHash("sha256");
  let received = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      received += chunk.length;
      options.onProgress?.(received, total);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(Readable.fromWeb(response.body as never), meter, fs.createWriteStream(partPath));

    if (hash.digest("hex") !== expected) {
      throw new Error(`Checksum mismatch for ${asset.name}; the download was discarded.`);
    }
    fs.renameSync(partPath, filePath);
  } catch (error) {
    fs.rmSync(partPath, { force: true });
    throw error;
  }
  return filePath;
}

/** Downloads the platform installer (.pkg/.deb/.exe) and verifies it against the release's SHA256SUMS. */
export async function downloadUpdate(
  update: AvailableUpdate,
  options: DownloadOptions = {},
): Promise<{ filePath: string }> {
  const { asset, checksumsAsset } = update;
  if (!asset) {
    throw new Error("This release has no installer for your platform.");
  }
  if (!checksumsAsset) {
    throw new Error(`This release has no ${CHECKSUMS_FILE}, so the download can't be verified.`);
  }

  assertTrustedAsset(asset);
  const checksums = await fetchBytes(checksumsAsset, options.fetchImpl ?? fetch);
  const expected = findChecksum(checksums.toString("utf8"), asset.name);
  if (!expected) {
    throw new Error(`${CHECKSUMS_FILE} has no entry for ${asset.name}`);
  }

  return { filePath: await downloadVerified(asset, expected, options) };
}

export interface ApplyOptions extends DownloadOptions {
  install?: Extract<InstallKind, { kind: "managed" }>;
  platform?: InstallerPlatform;
  arch?: string;
  publicKey?: string;
}

/**
 * Updates a managed install in place: verifies the release's signed manifest, downloads the
 * tarball it names, checks the hash the manifest lists, unpacks it next to the running version and
 * switches `current` over. The running process keeps its own version directory, so the new
 * version takes effect the next time taskfile starts.
 */
export async function applyUpdate(update: AvailableUpdate, options: ApplyOptions = {}): Promise<{ version: string }> {
  const detected = options.install ?? detectInstall();
  if (detected.kind !== "managed") {
    throw new Error("This copy of taskfile wasn't installed by the self-updating installer.");
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const manifestAsset = update.assets.find((asset) => asset.name === MANIFEST_FILE);
  const signatureAsset = update.assets.find((asset) => asset.name === MANIFEST_SIGNATURE_FILE);
  if (!manifestAsset || !signatureAsset) {
    throw new Error("This release has no signed manifest, so it can't be installed automatically.");
  }

  const [manifestBytes, signature] = await Promise.all([
    fetchBytes(manifestAsset, fetchImpl),
    fetchBytes(signatureAsset, fetchImpl),
  ]);
  const manifest = verifyManifest(manifestBytes, signature.toString("utf8"), options.publicKey);
  if (manifest.version !== update.latestVersion) {
    throw new Error(`Manifest is for v${manifest.version}, not v${update.latestVersion}; refusing to update.`);
  }

  const platform = options.platform ?? hostInstallerPlatform();
  const entry = manifest.assets[`${platform}-${options.arch ?? process.arch}`];
  const tarballAsset = entry && update.assets.find((asset) => asset.name === entry.name);
  if (!entry || !tarballAsset) {
    throw new Error("This release has no self-update package for your platform.");
  }

  const tarball = await downloadVerified(tarballAsset, entry.sha256, options);
  try {
    await installVersion(detected.root, manifest.version, tarball);
    activateVersion(detected.root, manifest.version);
    pruneVersions(detected.root, [manifest.version, detected.version]);
  } finally {
    fs.rmSync(tarball, { force: true });
  }
  return { version: manifest.version };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The command (or action) that installs a downloaded installer. These need elevated rights, so the user runs them. */
export function installInstruction(
  filePath: string,
  platform: InstallerPlatform | undefined = hostInstallerPlatform(),
): string {
  switch (platform) {
    case "macos":
      return `sudo installer -pkg ${shellQuote(filePath)} -target /`;
    case "linux":
      return `sudo apt install ${shellQuote(filePath)}`;
    default:
      return `Run ${filePath}`;
  }
}

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  // Node's fetch reports network failures as a bare "fetch failed" with the real reason in `cause`.
  const cause = (error as { cause?: unknown }).cause;
  return cause instanceof Error ? `${error.message} (${cause.message})` : error.message;
}
