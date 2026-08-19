// hitstop.js — pure hit-stop frame counter (node-testable, zero DOM).
// Hit-stop (step 10): a ~150 ms (@60 Hz) freeze of world updates on enemy
// death and player hit; main.js keeps RENDERING while the counter runs.
export const HITSTOP_FRAMES = 9; // 9 f @ 60 Hz = 150 ms

export function createHitStop(frames = HITSTOP_FRAMES) {
  let counter = 0;
  return {
    get active() {
      return counter > 0;
    },
    get remaining() {
      return counter;
    },
    // (Re)start the freeze at full duration.
    trigger() {
      counter = frames;
      return counter;
    },
    // Advance one game step; clamped at 0.
    tick() {
      if (counter > 0) counter--;
      return counter;
    },
    reset() {
      counter = 0;
    },
  };
}
