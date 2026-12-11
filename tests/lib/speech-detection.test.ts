// Implements #50: Silence auto-end never fires after a brief mic noise
import { MIN_SPEECH_MS } from '@/lib/constants';
import { isSustainedSpeech } from '@/lib/session-logic';

describe('isSustainedSpeech', () => {
  it('returns false when no loud audio is in progress', () => {
    expect(isSustainedSpeech(null, 5_000, MIN_SPEECH_MS)).toBe(false);
  });

  it('returns false for a blip shorter than the minimum', () => {
    expect(isSustainedSpeech(1_000, 1_000 + MIN_SPEECH_MS - 1, MIN_SPEECH_MS)).toBe(false);
  });

  it('returns true once loud audio has lasted the minimum duration', () => {
    expect(isSustainedSpeech(1_000, 1_000 + MIN_SPEECH_MS, MIN_SPEECH_MS)).toBe(true);
    expect(isSustainedSpeech(1_000, 9_000, MIN_SPEECH_MS)).toBe(true);
  });
});
