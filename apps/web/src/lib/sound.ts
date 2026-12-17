// Sound effects, synthesised with Web Audio: there are no audio files to ship or load, and
// nothing touches the audio hardware until the first sound plays.

// Schedules a sound on `ctx`, starting at `at` (seconds on the context's clock).
export type Sound = (ctx: BaseAudioContext, at: number) => void;

type AudioContextClass = new () => AudioContext;

type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

export const SOUND_STORAGE_KEY = "taskfile-sound";

function browserAudioContext(): AudioContextClass | undefined {
  return typeof window === "undefined" ? undefined : window.AudioContext;
}

// Touching localStorage throws where the browser blocks it, so callers read it inside a try.
function browserStorage(): PreferenceStorage | undefined {
  return typeof window === "undefined" ? undefined : window.localStorage;
}

export interface SoundSetting {
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
}

// Sound effects are on unless the Settings page turned them off; the choice is saved per browser.
// Where storage is blocked or the save fails, the choice still holds until the page reloads.
export function createSoundSetting(getStorage: () => PreferenceStorage | undefined = browserStorage): SoundSetting {
  let thisPage: boolean | undefined;
  return {
    isEnabled() {
      try {
        const saved = getStorage()?.getItem(SOUND_STORAGE_KEY);
        if (saved === "on" || saved === "off") return saved === "on";
      } catch {
        // Fall through to this page's choice.
      }
      return thisPage ?? true;
    },
    setEnabled(enabled) {
      thisPage = enabled;
      try {
        getStorage()?.setItem(SOUND_STORAGE_KEY, enabled ? "on" : "off");
      } catch {
        // Kept for this page view only.
      }
    },
  };
}

export const soundSetting = createSoundSetting();

// Returns a function that plays sounds on one shared AudioContext, opened on first use: browsers
// only allow audio after a user gesture and limit how many contexts a page may open. Sound
// effects are decoration, so where Web Audio is missing or fails, playing does nothing.
// `isEnabled` is asked before every sound, so turning sound off needs no reload, and while it is
// off no AudioContext is ever opened.
export function createSoundPlayer(
  getContextClass: () => AudioContextClass | undefined = browserAudioContext,
  isEnabled: () => boolean = () => soundSetting.isEnabled(),
): (sound: Sound) => void {
  let ctx: AudioContext | undefined;
  return (sound) => {
    try {
      if (!isEnabled()) return;
      if (!ctx) {
        const Context = getContextClass();
        if (!Context) return;
        ctx = new Context();
      }
      const context = ctx;
      const play = (): void => sound(context, context.currentTime);
      // A context opened before the page had a user gesture starts suspended.
      if (context.state === "suspended") context.resume().then(play).catch(() => {});
      else play();
    } catch {
      // Never let a sound effect get in the way of what the user is doing.
    }
  };
}

// A soft button click: a short sine "thock" that drops in pitch, topped with a few milliseconds of
// band-passed noise for the crisp edge, all through a low-pass filter so it never sounds harsh.
// Under 100 ms long, peaking around -14 dBFS.
export function softClick(ctx: BaseAudioContext, at: number): void {
  const output = ctx.createGain();
  output.gain.value = 0.22;
  output.connect(ctx.destination);
  const soften = ctx.createBiquadFilter();
  soften.type = "lowpass";
  soften.frequency.value = 3200;
  soften.connect(output);

  const body = ctx.createOscillator();
  body.type = "sine";
  body.frequency.setValueAtTime(420, at);
  body.frequency.exponentialRampToValueAtTime(170, at + 0.07);
  const bodyLevel = ctx.createGain();
  bodyLevel.gain.setValueAtTime(0.0001, at);
  bodyLevel.gain.exponentialRampToValueAtTime(0.9, at + 0.003);
  bodyLevel.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
  body.connect(bodyLevel).connect(soften);
  body.start(at);
  body.stop(at + 0.13);

  const length = Math.ceil(ctx.sampleRate * 0.02);
  const noise = ctx.createBuffer(1, length, ctx.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;
  const tick = ctx.createBufferSource();
  tick.buffer = noise;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 2400;
  band.Q.value = 0.9;
  const tickLevel = ctx.createGain();
  tickLevel.gain.setValueAtTime(0.0001, at);
  tickLevel.gain.exponentialRampToValueAtTime(0.5, at + 0.001);
  tickLevel.gain.exponentialRampToValueAtTime(0.0001, at + 0.018);
  tick.connect(band).connect(tickLevel).connect(soften);
  tick.start(at);
}

const playSound = createSoundPlayer();

// Played when a board card lands in another column.
export function playCardDrop(): void {
  playSound(softClick);
}
