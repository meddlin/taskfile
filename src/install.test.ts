import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { activateVersion, detectInstall, installVersion, pruneVersions } from "./install.js";

describe("install layout", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "taskfile-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function fakeVersion(root: string, version: string): string {
    const dir = path.join(root, "versions", version);
    fs.mkdirSync(path.join(dir, "runtime"), { recursive: true });
    fs.writeFileSync(path.join(dir, "runtime", "node"), "");
    return dir;
  }

  describe("detectInstall", () => {
    it("recognises a managed install, including when launched through the current symlink", () => {
      const root = path.join(tempDir, "taskfile");
      fakeVersion(root, "0.2.2");
      activateVersion(root, "0.2.2");

      const expected = { kind: "managed", root: fs.realpathSync(root), version: "0.2.2" };
      expect(detectInstall(path.join(root, "versions", "0.2.2", "runtime", "node"))).toEqual(expected);
      expect(detectInstall(path.join(root, "current", "runtime", "node"))).toEqual(expected);
    });

    it("recognises the system-wide installer layouts as not self-updatable", () => {
      expect(detectInstall("/usr/local/lib/taskfile/runtime/node")).toEqual({ kind: "system" });
      expect(detectInstall("/usr/lib/taskfile/runtime/node")).toEqual({ kind: "system" });
    });

    it("treats npm and dev runs (a plain node binary) as other", () => {
      expect(detectInstall("/usr/local/bin/node")).toEqual({ kind: "other" });
      expect(detectInstall(path.join(tempDir, "versions", "not-a-version", "runtime", "node"))).toEqual({
        kind: "other",
      });
    });
  });

  describe("installVersion", () => {
    const extractFixture = (files: Record<string, string>) => async (_tarball: string, dest: string) => {
      for (const [name, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dest, name)), { recursive: true });
        fs.writeFileSync(path.join(dest, name), content);
      }
    };
    const COMPLETE = { "runtime/node": "bin", "app/dist/index.js": "js" };

    it("exposes the version directory only once extraction is complete", async () => {
      const dir = await installVersion(tempDir, "0.3.0", "ignored.tar.gz", extractFixture(COMPLETE));

      expect(dir).toBe(path.join(tempDir, "versions", "0.3.0"));
      expect(fs.readFileSync(path.join(dir, "app/dist/index.js"), "utf8")).toBe("js");
      expect(fs.readdirSync(path.join(tempDir, "versions"))).toEqual(["0.3.0"]);
    });

    it("leaves nothing behind when the archive is incomplete or extraction fails", async () => {
      await expect(
        installVersion(tempDir, "0.3.0", "x", extractFixture({ "runtime/node": "bin" })),
      ).rejects.toThrow(/missing app/);
      await expect(
        installVersion(tempDir, "0.3.0", "x", async () => {
          throw new Error("tar exploded");
        }),
      ).rejects.toThrow(/tar exploded/);

      expect(fs.readdirSync(path.join(tempDir, "versions"))).toEqual([]);
    });

    it("refuses a version string that isn't a plain semver directory name", async () => {
      await expect(installVersion(tempDir, "../../evil", "x", extractFixture(COMPLETE))).rejects.toThrow(
        /unexpected version/,
      );
    });
  });

  describe("activateVersion / pruneVersions", () => {
    it("switches current between versions, replacing the previous link", () => {
      fakeVersion(tempDir, "0.2.2");
      fakeVersion(tempDir, "0.3.0");

      activateVersion(tempDir, "0.2.2");
      expect(fs.readlinkSync(path.join(tempDir, "current"))).toBe(path.join("versions", "0.2.2"));

      activateVersion(tempDir, "0.3.0");
      expect(fs.readlinkSync(path.join(tempDir, "current"))).toBe(path.join("versions", "0.3.0"));
      expect(fs.existsSync(path.join(tempDir, "current", "runtime", "node"))).toBe(true);
      expect(fs.readdirSync(tempDir).sort()).toEqual(["current", "versions"]);
    });

    it("removes every version except the ones kept", () => {
      for (const version of ["0.1.0", "0.2.2", "0.3.0"]) fakeVersion(tempDir, version);

      pruneVersions(tempDir, ["0.3.0", "0.2.2"]);

      expect(fs.readdirSync(path.join(tempDir, "versions")).sort()).toEqual(["0.2.2", "0.3.0"]);
    });
  });
});
