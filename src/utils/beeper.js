// Web Audio send-off beeps: short tones at 3, 2, 1 and a longer "go" tone.
// iOS only plays audio from an AudioContext created/resumed inside a user
// gesture, so call unlock() from the Start press before scheduling anything.

export function createBeeper() {
  let ctx = null;
  let scheduled = [];

  function unlock() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (!ctx) ctx = new AC();
      if (ctx.state === "suspended") ctx.resume();
      // Play a silent blip so Safari treats the context as user-activated.
      tone(ctx.currentTime, 0.01, 440, 0);
      return true;
    } catch {
      return false;
    }
  }

  function tone(when, duration, freq, volume = 0.3) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, when);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + duration + 0.02);
    scheduled.push(osc);
    osc.onended = () => {
      scheduled = scheduled.filter((o) => o !== osc);
    };
  }

  /**
   * Schedule 3-2-1-go for each distinct send-off. The audio clock does the
   * timing, so beeps stay accurate even if the page's frame loop is throttled.
   * @param {number[]} offsetsSec send-off offsets in seconds
   * @param {number} elapsedSec   seconds already elapsed since Start
   */
  function schedule(offsetsSec, elapsedSec = 0) {
    if (!ctx) return;
    cancel();
    const base = ctx.currentTime - elapsedSec;
    for (const off of new Set(offsetsSec)) {
      for (const n of [3, 2, 1]) {
        const at = base + off - n;
        if (at >= ctx.currentTime) tone(at, 0.12, 880);
      }
      const go = base + off;
      if (go >= ctx.currentTime - 0.05) tone(Math.max(go, ctx.currentTime), 0.5, 1320, 0.4);
    }
  }

  function cancel() {
    for (const osc of scheduled) {
      try {
        osc.onended = null;
        osc.stop();
      } catch {
        // already stopped
      }
    }
    scheduled = [];
  }

  function close() {
    cancel();
    try {
      if (ctx) ctx.close();
    } catch {
      // ignore
    }
    ctx = null;
  }

  return { unlock, schedule, cancel, close, isUnlocked: () => !!ctx };
}

export function vibrate(ms = 30) {
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {
    // unsupported
  }
}
