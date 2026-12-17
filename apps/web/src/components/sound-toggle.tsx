import { useEffect, useState } from "react";
import { playCardDrop, soundSetting } from "~/lib/sound";

export function SoundToggle() {
  // On until mounted so server and client markup match; the saved choice lives in this browser.
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    setEnabled(soundSetting.isEnabled());
  }, []);

  function choose(next: boolean) {
    setEnabled(next);
    soundSetting.setEnabled(next);
    // Turning it on plays the click once, so you hear what you chose.
    if (next) playCardDrop();
  }

  return (
    <label className="flex items-center gap-2">
      <input
        type="checkbox"
        checked={enabled}
        onChange={(e) => choose(e.target.checked)}
        className="accent-[var(--accent)]"
      />
      play a soft click when a card lands in another column
    </label>
  );
}
