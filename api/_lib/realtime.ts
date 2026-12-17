import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppSettings, StudentAttempt } from '../../src/types/exam.js';

export interface LocalWsBroadcaster {
  broadcastToAdmins: (payload: unknown) => void;
  broadcastToAll: (payload: unknown) => void;
  sendToStudent: (attemptId: string, payload: unknown) => void;
}

export class RealtimeNotifier {
  private supabase: SupabaseClient | null;
  private localWs?: LocalWsBroadcaster;

  constructor(supabase: SupabaseClient | null, localWs?: LocalWsBroadcaster) {
    this.supabase = supabase;
    this.localWs = localWs;
  }

  private async emitSupabaseBroadcast(
    channelName: string,
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (!this.supabase) return;
    const channel = this.supabase.channel(channelName);
    try {
      await channel.httpSend(event, payload);
    } catch {
      try {
        await channel.send({
          type: 'broadcast',
          event,
          payload,
        });
      } catch (err) {
        console.error(`Supabase broadcast error (${channelName}/${event}):`, err);
      }
    } finally {
      try {
        await this.supabase.removeChannel(channel);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  async notifySettingsUpdated(settings: AppSettings): Promise<void> {
    this.localWs?.broadcastToAll({ type: 'settings:updated', settings });
    await this.emitSupabaseBroadcast('exa-settings', 'settings:updated', {
      settings,
    });
  }

  async notifyParticipantsChanged(participants: unknown[]): Promise<void> {
    this.localWs?.broadcastToAdmins({
      type: 'participants:updated',
      participants,
    });
    await this.emitSupabaseBroadcast(
      'exa-admin-monitor',
      'participants:changed',
      { updatedAt: new Date().toISOString() },
    );
  }

  async notifyExamsChanged(exams: unknown[]): Promise<void> {
    this.localWs?.broadcastToAdmins({ type: 'exam:updated', exams });
    await this.emitSupabaseBroadcast('exa-admin-monitor', 'exam:changed', {
      updatedAt: new Date().toISOString() },
    );
  }

  async notifyAttemptUpdated(
    attempt: StudentAttempt,
    eventType: 'attempt:updated' | 'attempt:submitted' = 'attempt:updated',
  ): Promise<void> {
    this.localWs?.broadcastToAdmins({ type: eventType, attempt });
    await this.emitSupabaseBroadcast('exa-admin-monitor', eventType, {
      attempt,
    });
  }

  async notifyAttemptForceSubmitted(attempt: StudentAttempt): Promise<void> {
    this.localWs?.broadcastToAdmins({ type: 'attempt:submitted', attempt });
    this.localWs?.sendToStudent(attempt.id, {
      type: 'attempt:submitted',
      attempt,
    });
    await Promise.all([
      this.emitSupabaseBroadcast('exa-admin-monitor', 'attempt:submitted', {
        attempt,
      }),
      this.emitSupabaseBroadcast(
        `exa-attempt-${attempt.id}`,
        'attempt:submitted',
        { attempt },
      ),
    ]);
  }

  async notifyAttemptBlocked(attempt: StudentAttempt): Promise<void> {
    this.localWs?.sendToStudent(attempt.id, {
      type: 'attempt:blocked',
      attempt,
    });
    await this.emitSupabaseBroadcast(
      `exa-attempt-${attempt.id}`,
      'attempt:blocked',
      { attempt },
    );
  }

  async notifyAttemptUnblocked(attempt: StudentAttempt): Promise<void> {
    this.localWs?.sendToStudent(attempt.id, {
      type: 'attempt:unblocked',
      attempt,
    });
    await this.emitSupabaseBroadcast(
      `exa-attempt-${attempt.id}`,
      'attempt:unblocked',
      { attempt },
    );
  }

  async notifyAttemptDeleted(attemptId: string): Promise<void> {
    this.localWs?.broadcastToAdmins({ type: 'attempt:deleted', attemptId });
    this.localWs?.sendToStudent(attemptId, {
      type: 'attempt:reset',
      attemptId,
    });
    await Promise.all([
      this.emitSupabaseBroadcast('exa-admin-monitor', 'attempt:deleted', {
        attemptId,
      }),
      this.emitSupabaseBroadcast(`exa-attempt-${attemptId}`, 'attempt:reset', {
        attemptId,
      }),
    ]);
  }
}
