// Implements #3: Session management for interview WebSocket connections
import { WebSocket } from 'ws';
import type {
  SessionConfig,
  ServerMessage,
  ActiveSession,
  TranscriptEntry,
} from './types.js';
import { GeminiRelay } from './gemini-relay.js';
import {
  SILENCE_TIMEOUT_SECONDS,
  RMS_SILENCE_THRESHOLD,
  TRANSCRIPT_CHECKPOINT_INTERVAL_MS,
  GEMINI_CONNECT_TIMEOUT_MS,
  AUDIO_DRAIN_BUFFER_MS,
  AI_RESPONSE_GRACE_MS,
} from './constants.js';
import {
  shouldWarn,
  shouldAutoEnd,
  checkSilenceTimeout,
  formatTranscriptForCheckpoint,
  shouldResumeUserTurn,
} from './session-logic.js';

/** Maps client WebSocket connections to their active sessions + relays */
interface SessionEntry {
  session: ActiveSession;
  relay: GeminiRelay;
}

/**
 * Manages active interview sessions — tracks duration, silence,
 * transcript checkpoints, and coordinates Gemini relay connections.
 */
export class SessionManager {
  private sessions = new Map<WebSocket, SessionEntry>();

  /**
   * Creates a new interview session and connects to Gemini.
   */
  async createSession(ws: WebSocket, config: SessionConfig): Promise<void> {
    // Prevent duplicate sessions
    if (this.sessions.has(ws)) {
      await this.endSession(ws);
    }

    const now = Date.now();
    const session: ActiveSession = {
      interviewId: config.interviewId,
      userId: config.userId,
      topic: config.topic,
      targetUser: config.targetUser,
      transcript: [],
      startedAt: now,
      lastActivityAt: now,
      silenceStartedAt: null,
      aiReady: false,
      isUserTurn: false,
      lastAudioSentAt: null,
      awaitingAiSince: null,
      warningsSent: new Set(),
      checkpointTimer: null,
      durationTimer: null,
    };

    const relay = new GeminiRelay(
      ws,
      {
        onTranscript: (entry: TranscriptEntry) => {
          session.transcript.push(entry);
          session.lastActivityAt = Date.now();
          this.clearSilence(ws, session); // Reset silence on transcript activity
          if (!session.aiReady) session.aiReady = true;
        },
        onTurnComplete: () => {
          // AI finished speaking. Now it is the user's turn.
          session.isUserTurn = true;
          session.awaitingAiSince = null;
          this.clearSilence(ws, session);
        },
        onError: (error: string) => {
          console.error(`[SessionManager] Gemini error for ${config.interviewId}:`, error);
          this.sendToClient(ws, { type: 'error', message: `Gemini error: ${error}` });
        },
        onAudioSent: () => {
          session.lastAudioSentAt = Date.now();
          // The AI is answering — no need to hand the turn back to the user
          session.awaitingAiSince = null;
        },
      },
      config.sampleRate || 24000
    );

    // Build Mom Test system instruction
    const { buildInterviewPrompt } = await import('./prompt-bridge.js');
    const systemInstruction = buildInterviewPrompt(config.topic, config.targetUser);

    const connectWithTimeout = Promise.race([
      relay.connect(systemInstruction),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error('Gemini connection timed out — please try again')),
          GEMINI_CONNECT_TIMEOUT_MS,
        )
      ),
    ]);

    try {
      await connectWithTimeout;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to Gemini';
      this.sendToClient(ws, { type: 'error', message: msg });
      return;
    }

    // Start duration tracking (every second)
    session.durationTimer = setInterval(() => {
      this.checkDuration(ws);
    }, 1000);

    // Start transcript checkpoint (every 30s)
    session.checkpointTimer = setInterval(() => {
      this.saveCheckpoint(ws);
    }, TRANSCRIPT_CHECKPOINT_INTERVAL_MS);

    this.sessions.set(ws, { session, relay });

    this.sendToClient(ws, {
      type: 'session_started',
      message: `Session ${config.interviewId} started`,
    });

    console.log(`[SessionManager] Session created: ${config.interviewId}`);
  }

  /**
   * Forwards audio data to the Gemini relay.
   */
  handleAudio(ws: WebSocket, base64Audio: string): void {
    const entry = this.sessions.get(ws);
    if (!entry) return;

    entry.session.lastActivityAt = Date.now();
    entry.relay.sendAudio(base64Audio);
  }

  /**
   * Forwards a manual turn complete signal to the Gemini relay.
   */
  handleTurnComplete(ws: WebSocket): void {
    const entry = this.sessions.get(ws);
    if (!entry) return;

    entry.session.lastActivityAt = Date.now();
    // Reset silence timer since user concluded turn and we are waiting for AI
    entry.session.isUserTurn = false;
    // Implements #50: remember when we started waiting so a turn the AI never
    // answers (e.g. it was only a mic noise) can be handed back to the user
    entry.session.awaitingAiSince = Date.now();
    this.clearSilence(ws, entry.session);
    entry.relay.sendTurnComplete();
    // Flush user transcript promptly (~2.5s after user stops speaking),
    // decoupled from Gemini response latency which can be 120s+ in later turns
    entry.relay.triggerUserTranscriptFlush();
  }

  /**
   * Handles RMS (volume) values for silence detection.
   */
  handleRms(ws: WebSocket, rms: number): void {
    const entry = this.sessions.get(ws);
    if (!entry) return;

    const { session } = entry;

    // Don't track silence until AI has spoken at least once
    if (!session.aiReady) {
      this.clearSilence(ws, session);
      return;
    }

    // Only track silence during the user's turn. Implements #50: if the turn was handed
    // to the AI but it never started answering, give the turn back to the user —
    // otherwise silence tracking stays off and the session can never auto-end.
    if (!session.isUserTurn) {
      if (shouldResumeUserTurn(session.awaitingAiSince, Date.now(), AI_RESPONSE_GRACE_MS)) {
        session.isUserTurn = true;
        session.awaitingAiSince = null;
        console.log(
          `[SessionManager] No AI response after client_turn_complete — resuming user turn: ${session.interviewId}`,
        );
      } else {
        this.clearSilence(ws, session);
        return;
      }
    }

    // Don't count silence while AI audio is still draining on the client
    if (
      session.lastAudioSentAt !== null &&
      Date.now() - session.lastAudioSentAt < AUDIO_DRAIN_BUFFER_MS
    ) {
      this.clearSilence(ws, session);
      return;
    }

    const now = Date.now();

    if (rms < RMS_SILENCE_THRESHOLD) {
      // Below threshold — silence
      if (session.silenceStartedAt === null) {
        session.silenceStartedAt = now;
      }

      const silenceResult = checkSilenceTimeout(
        session.silenceStartedAt,
        now,
        SILENCE_TIMEOUT_SECONDS,
      );

      if (silenceResult) {
        if (silenceResult.shouldEnd) {
          this.sendToClient(ws, {
            type: 'silence_detected',
            message: 'Auto-ending due to extended silence',
            silenceSeconds: silenceResult.silenceSeconds,
          });
          void this.endSession(ws);
        } else if (silenceResult.silenceSeconds >= 5) {
          // Warn client about ongoing silence (after 5s)
          this.sendToClient(ws, {
            type: 'silence_detected',
            silenceSeconds: silenceResult.silenceSeconds,
          });
        }
      }
    } else {
      // Above threshold — speaking
      this.clearSilence(ws, session);
    }
  }

  /**
   * Ends a session, saves final transcript, and cleans up.
   * Removes session from map immediately to prevent double-call race conditions.
   */
  async endSession(ws: WebSocket): Promise<void> {
    const entry = this.sessions.get(ws);
    if (!entry) return;

    // Remove from map immediately to prevent concurrent calls
    this.sessions.delete(ws);

    const { session, relay } = entry;

    console.trace(`[SessionManager] endSession called for: ${session.interviewId}`);

    // Clear timers
    if (session.checkpointTimer) clearInterval(session.checkpointTimer);
    if (session.durationTimer) clearInterval(session.durationTimer);

    // Close Gemini connection
    await relay.close();

    // Calculate duration
    const durationSeconds = Math.round((Date.now() - session.startedAt) / 1000);

    // Save final transcript + auto-trigger analysis
    await this.saveFinalTranscript(session, durationSeconds);

    this.sendToClient(ws, {
      type: 'session_ended',
      message: 'Interview session ended',
      elapsedSeconds: durationSeconds,
    });

    console.log(
      `[SessionManager] Session ended: ${session.interviewId} (${durationSeconds}s)`,
    );
  }

  /**
   * Handles client disconnect — cleans up the session.
   */
  handleDisconnect(ws: WebSocket): void {
    void this.endSession(ws);
  }

  /**
   * Closes all active sessions (used during server shutdown).
   */
  closeAll(): void {
    for (const [ws] of this.sessions) {
      void this.endSession(ws);
    }
  }

  /**
   * Stops the running silence count and tells the client to reset its counter.
   * The client only updates the counter from server messages, so without this
   * it would stay frozen at the last value. No-op when no silence is being counted.
   */
  private clearSilence(ws: WebSocket, session: ActiveSession): void {
    if (session.silenceStartedAt === null) return;
    session.silenceStartedAt = null;
    this.sendToClient(ws, { type: 'silence_detected', silenceSeconds: 0 });
  }

  /** Checks interview duration and sends warnings or auto-ends */
  private checkDuration(ws: WebSocket): void {
    const entry = this.sessions.get(ws);
    if (!entry) return;

    const { session } = entry;
    const elapsedSeconds = Math.round((Date.now() - session.startedAt) / 1000);

    if (shouldAutoEnd(elapsedSeconds)) {
      this.sendToClient(ws, {
        type: 'warning',
        message: 'Interview auto-ending — maximum duration reached',
        elapsedSeconds,
      });
      void this.endSession(ws);
      return;
    }

    if (shouldWarn(elapsedSeconds, session.warningsSent)) {
      session.warningsSent.add('duration_warning');
      this.sendToClient(ws, {
        type: 'warning',
        message: 'Interview approaching time limit (12 minutes)',
        elapsedSeconds,
      });
    }
  }

  /** Saves a transcript checkpoint to Supabase */
  private async saveCheckpoint(ws: WebSocket): Promise<void> {
    const entry = this.sessions.get(ws);
    if (!entry) return;

    const { session } = entry;
    const transcriptJson = formatTranscriptForCheckpoint(session.transcript);

    try {
      // Dynamic import to avoid circular dependency issues
      const { updateTranscript } = await import('./supabase-ops.js');
      await updateTranscript(session.interviewId, transcriptJson);
      console.log(
        `[SessionManager] Checkpoint saved: ${session.interviewId} (${session.transcript.length} entries)`,
      );
    } catch (err) {
      console.error('[SessionManager] Checkpoint save failed:', err);
    }
  }

  /** Saves final transcript, updates interview status, then auto-triggers analysis */
  private async saveFinalTranscript(
    session: ActiveSession,
    durationSeconds: number,
  ): Promise<void> {
    const transcriptJson = formatTranscriptForCheckpoint(session.transcript);

    try {
      const { completeInterview } = await import('./supabase-ops.js');
      await completeInterview(session.interviewId, transcriptJson, durationSeconds);
      console.log(
        `[SessionManager] Final transcript saved: ${session.interviewId}`,
      );
    } catch (err) {
      console.error('[SessionManager] Final save failed:', err);
      return; // Don't trigger analysis if save failed
    }

    // Auto-trigger analysis pipeline (fire-and-forget, don't block session end)
    try {
      const { analyzeTranscript } = await import('./analysis.js');
      console.log(`[SessionManager] Starting analysis for: ${session.interviewId}`);
      analyzeTranscript(session.interviewId)
        .then(() => console.log(`[SessionManager] Analysis complete: ${session.interviewId}`))
        .catch((err: unknown) => console.error('[SessionManager] Analysis failed:', err));
    } catch (err) {
      console.error('[SessionManager] Failed to start analysis:', err);
    }
  }

  /** Sends a message to a client WebSocket */
  private sendToClient(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }
}
