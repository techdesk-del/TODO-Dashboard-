/**
 * lib/sound.ts — Web Audio API Synthesizer
 *
 * Generates crisp, premium enterprise acoustic alert chimes in the browser
 * without relying on external mp3 files or third-party audio CDNs.
 */

class SoundEngine {
  /**
   * Muted per UX preference: no unsolicited browser audio/popping chimes on login or task events.
   */
  playSuccessChime() {
    // Intentionally silent
  }

  playUrgentDeadlineChime() {
    // Intentionally silent
  }
}

export const soundEngine = new SoundEngine();
