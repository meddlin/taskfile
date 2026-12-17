import { describe, expect, it, vi } from "vitest";
import { createSoundPlayer, createSoundSetting, SOUND_STORAGE_KEY, type Sound } from "./sound";

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe("createSoundSetting", () => {
  it("is on until turned off, and the choice survives a reload", () => {
    const storage = memoryStorage();
    const setting = createSoundSetting(() => storage);
    expect(setting.isEnabled()).toBe(true);

    setting.setEnabled(false);
    expect(setting.isEnabled()).toBe(false);
    expect(storage.getItem(SOUND_STORAGE_KEY)).toBe("off");
    expect(createSoundSetting(() => storage).isEnabled()).toBe(false);

    setting.setEnabled(true);
    expect(createSoundSetting(() => storage).isEnabled()).toBe(true);
  });

  it("treats a corrupt saved value as on", () => {
    const storage = memoryStorage({ [SOUND_STORAGE_KEY]: "loud" });
    expect(createSoundSetting(() => storage).isEnabled()).toBe(true);
  });

  it("still honours the switch for this page where storage is blocked", () => {
    const setting = createSoundSetting(() => {
      throw new DOMException("localStorage is blocked", "SecurityError");
    });
    expect(setting.isEnabled()).toBe(true);

    expect(() => setting.setEnabled(false)).not.toThrow();
    expect(setting.isEnabled()).toBe(false);
  });
});

// Stands in for the browser's AudioContext: only the parts the player touches. `resumes` says
// whether resume() succeeds (browsers reject it when the page may not play audio).
function fakeAudioContext(state: AudioContextState, resumes = true) {
  const opened: FakeContext[] = [];
  class FakeContext {
    state = state;
    currentTime = 1.5;
    resume = vi.fn(async () => {
      if (!resumes) throw new Error("not allowed to start");
      this.state = "running";
    });
    constructor() {
      opened.push(this);
    }
  }
  return { Context: FakeContext as unknown as new () => AudioContext, opened };
}

describe("createSoundPlayer", () => {
  it("does nothing where Web Audio is unavailable, such as during server rendering", () => {
    const sound = vi.fn<Sound>();
    const play = createSoundPlayer(() => undefined);

    expect(() => play(sound)).not.toThrow();
    expect(sound).not.toHaveBeenCalled();
  });

  it("opens one context on first use and reuses it", () => {
    const { Context, opened } = fakeAudioContext("running");
    const sound = vi.fn<Sound>();
    const play = createSoundPlayer(() => Context);

    play(sound);
    play(sound);

    expect(opened).toHaveLength(1);
    expect(sound).toHaveBeenCalledTimes(2);
    expect(sound).toHaveBeenNthCalledWith(1, opened[0], 1.5);
    expect(sound).toHaveBeenNthCalledWith(2, opened[0], 1.5);
  });

  it("plays nothing and opens no audio context while sound is off, and needs no reload to turn back on", () => {
    const { Context, opened } = fakeAudioContext("running");
    const sound = vi.fn<Sound>();
    let enabled = false;
    const play = createSoundPlayer(() => Context, () => enabled);

    play(sound);
    expect(opened).toHaveLength(0);
    expect(sound).not.toHaveBeenCalled();

    enabled = true;
    play(sound);
    expect(sound).toHaveBeenCalledOnce();
  });

  it("resumes a suspended context before scheduling the sound", async () => {
    const { Context, opened } = fakeAudioContext("suspended");
    const sound = vi.fn<Sound>();
    const play = createSoundPlayer(() => Context);

    play(sound);
    expect(opened[0]!.resume).toHaveBeenCalledOnce();
    expect(sound).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(sound).toHaveBeenCalledOnce());
  });

  it("swallows audio failures so they never interrupt a card move", async () => {
    const blocked = createSoundPlayer(() => {
      throw new Error("AudioContext blocked");
    });
    expect(() => blocked(vi.fn())).not.toThrow();

    const { Context } = fakeAudioContext("running");
    const broken = createSoundPlayer(() => Context);
    expect(() => broken(() => { throw new Error("node creation failed"); })).not.toThrow();

    const refused = fakeAudioContext("suspended", false);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const sound = vi.fn<Sound>();
      createSoundPlayer(() => refused.Context)(sound);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(sound).not.toHaveBeenCalled();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
