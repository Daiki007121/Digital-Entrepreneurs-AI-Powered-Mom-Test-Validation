import {
  INTERVIEW_WARNING_SECONDS,
  MAX_INTERVIEW_DURATION_SECONDS,
} from './constants.js';

interface TranscriptEntry {
  speaker: string;
  text: string;
  timestamp: number;
}

interface SilenceCheckResult {
  shouldEnd: boolean;
  silenceSeconds: number;
}

/**
 * Determines if a duration warning should be sent to the client.
 */
export function shouldWarn(
  elapsedSeconds: number,
  warningsSent: Set<string>,
): boolean {
  return (
    elapsedSeconds >= INTERVIEW_WARNING_SECONDS &&
    !warningsSent.has('duration_warning')
  );
}

/**
 * Determines if the interview should auto-end due to exceeding max duration.
 */
export function shouldAutoEnd(elapsedSeconds: number): boolean {
  return elapsedSeconds >= MAX_INTERVIEW_DURATION_SECONDS;
}

/**
 * Checks if continuous silence has exceeded the timeout.
 */
export function checkSilenceTimeout(
  silenceStartedAt: number | null,
  now: number,
  timeoutSeconds: number,
): SilenceCheckResult | null {
  if (silenceStartedAt === null) {
    return null;
  }

  const silenceSeconds = (now - silenceStartedAt) / 1000;
  return {
    shouldEnd: silenceSeconds >= timeoutSeconds,
    silenceSeconds,
  };
}

/**
 * Serializes transcript entries to JSON for Supabase checkpoint.
 */
export function formatTranscriptForCheckpoint(
  transcript: TranscriptEntry[],
): string {
  return JSON.stringify(transcript);
}

/**
 * Decides whether a turn that was handed to the AI should go back to the user
 * because the AI never started answering.
 * @param awaitingAiSince - When the client reported the user's turn as complete; null if the AI is not being waited on
 * @param now - Current time (ms)
 * @param graceMs - How long the AI gets to start answering
 */
export function shouldResumeUserTurn(
  awaitingAiSince: number | null,
  now: number,
  graceMs: number,
): boolean {
  return awaitingAiSince !== null && now - awaitingAiSince >= graceMs;
}
