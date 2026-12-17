import type { RealtimeChannel } from '@supabase/supabase-js';
import type {
  AppSettings,
  Exam,
  OptionKey,
  ServerWsEvent,
  StudentAttempt,
  StudentParticipant,
} from '../types/exam';
import { getWebSocketUrl } from './api';
import { supabaseClient } from './supabaseClient';

export interface AdminRealtimeCallbacks {
  onConnectionChange: (connected: boolean) => void;
  onMonitorInit: (data: {
    attempts: StudentAttempt[];
    exams: Exam[];
    participants: StudentParticipant[];
    settings?: AppSettings;
  }) => void;
  onAttemptUpdated: (attempt: StudentAttempt) => void;
  onAttemptPresence: (
    attemptId: string,
    isConnected: boolean,
    lastActiveAt: string,
  ) => void;
  onPresenceSync: (onlineAttemptIds: Set<string>) => void;
  onAttemptDeleted: (attemptId: string) => void;
  onExamsUpdated: (exams?: Exam[]) => void;
  onParticipantsUpdated: (participants?: StudentParticipant[]) => void;
  onSettingsUpdated: (settings: AppSettings) => void;
}

export function subscribeAdminRealtime(
  callbacks: AdminRealtimeCallbacks,
): () => void {
  if (supabaseClient) {
    const client = supabaseClient;
    let disposed = false;

    const monitorChannel = client
      .channel('exa-admin-monitor')
      .on('broadcast', { event: 'attempt:updated' }, ({ payload }) => {
        const attempt = (payload as { attempt?: StudentAttempt })?.attempt;
        if (attempt) callbacks.onAttemptUpdated(attempt);
      })
      .on('broadcast', { event: 'attempt:submitted' }, ({ payload }) => {
        const attempt = (payload as { attempt?: StudentAttempt })?.attempt;
        if (attempt) callbacks.onAttemptUpdated(attempt);
      })
      .on('broadcast', { event: 'attempt:deleted' }, ({ payload }) => {
        const attemptId = (payload as { attemptId?: string })?.attemptId;
        if (attemptId) callbacks.onAttemptDeleted(attemptId);
      })
      .on('broadcast', { event: 'exam:changed' }, () => {
        callbacks.onExamsUpdated();
      })
      .on('broadcast', { event: 'participants:changed' }, () => {
        callbacks.onParticipantsUpdated();
      })
      .subscribe((status) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          callbacks.onConnectionChange(true);
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR') {
          callbacks.onConnectionChange(false);
        }
      });

    const presenceChannel = client
      .channel('exa-presence')
      .on('presence', { event: 'sync' }, () => {
        if (disposed) return;
        const state = presenceChannel.presenceState<{ attemptId?: string }>();
        const onlineIds = new Set<string>();
        for (const [key, presences] of Object.entries(state)) {
          if (key) onlineIds.add(key);
          for (const item of presences) {
            if (item.attemptId) onlineIds.add(item.attemptId);
          }
        }
        callbacks.onPresenceSync(onlineIds);
      })
      .subscribe();

    return () => {
      disposed = true;
      callbacks.onConnectionChange(false);
      void client.removeChannel(monitorChannel);
      void client.removeChannel(presenceChannel);
    };
  }

  // Fallback ke WebSocket lokal saat berjalan tanpa Supabase (offline/LAN/preview)
  let closedByUser = false;
  let reconnectTimer: number | undefined;
  let ws: WebSocket | null = null;

  const connect = () => {
    ws = new WebSocket(getWebSocketUrl());

    ws.onopen = () => {
      callbacks.onConnectionChange(true);
      ws?.send(JSON.stringify({ type: 'admin:join' }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as ServerWsEvent;
        if (msg.type === 'monitor:init') {
          callbacks.onMonitorInit({
            attempts: msg.attempts,
            exams: msg.exams,
            participants: msg.participants,
            settings: msg.settings,
          });
        } else if (
          msg.type === 'attempt:updated' ||
          msg.type === 'attempt:submitted'
        ) {
          callbacks.onAttemptUpdated(msg.attempt);
        } else if (msg.type === 'attempt:presence') {
          callbacks.onAttemptPresence(
            msg.attemptId,
            msg.isConnected,
            msg.lastActiveAt,
          );
        } else if (msg.type === 'attempt:deleted') {
          callbacks.onAttemptDeleted(msg.attemptId);
        } else if (msg.type === 'exam:updated') {
          callbacks.onExamsUpdated(msg.exams);
        } else if (msg.type === 'participants:updated') {
          callbacks.onParticipantsUpdated(msg.participants);
        } else if (msg.type === 'settings:updated') {
          callbacks.onSettingsUpdated(msg.settings);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      callbacks.onConnectionChange(false);
      if (!closedByUser) {
        reconnectTimer = window.setTimeout(connect, 2500);
      }
    };
  };

  connect();

  return () => {
    closedByUser = true;
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    ws?.close();
  };
}

export interface StudentRealtimeHandle {
  sendProgress: (payload: {
    answers: Record<string, OptionKey>;
    doubtfulIds: string[];
    currentQuestionIndex: number;
  }) => boolean;
  sendTabSwitch: () => boolean;
  cleanup: () => void;
}

export interface StudentRealtimeCallbacks {
  onBlocked: (attempt: StudentAttempt) => void;
  onUnblocked: (attempt: StudentAttempt) => void;
  onForceSubmitted?: (attempt: StudentAttempt) => void;
  onReset: () => void;
  onSettingsUpdated: (settings: AppSettings) => void;
}

export function connectStudentRealtime(
  attemptId: string,
  examId: string,
  callbacks: StudentRealtimeCallbacks,
): StudentRealtimeHandle {
  if (supabaseClient) {
    const client = supabaseClient;
    let disposed = false;

    const attemptChannel: RealtimeChannel = client
      .channel(`exa-attempt-${attemptId}`)
      .on('broadcast', { event: 'attempt:blocked' }, ({ payload }) => {
        const attempt = (payload as { attempt?: StudentAttempt })?.attempt;
        if (attempt) callbacks.onBlocked(attempt);
      })
      .on('broadcast', { event: 'attempt:unblocked' }, ({ payload }) => {
        const attempt = (payload as { attempt?: StudentAttempt })?.attempt;
        if (attempt) callbacks.onUnblocked(attempt);
      })
      .on('broadcast', { event: 'attempt:submitted' }, ({ payload }) => {
        const attempt = (payload as { attempt?: StudentAttempt })?.attempt;
        if (attempt) callbacks.onForceSubmitted?.(attempt);
      })
      .on('broadcast', { event: 'attempt:reset' }, () => {
        callbacks.onReset();
      })
      .subscribe();

    const presenceChannel = client
      .channel('exa-presence', {
        config: { presence: { key: attemptId } },
      })
      .subscribe((status) => {
        if (!disposed && status === 'SUBSCRIBED') {
          void presenceChannel.track({
            attemptId,
            onlineAt: new Date().toISOString(),
          });
        }
      });

    return {
      // Pada mode Supabase/Vercel, mutasi progres & tab switch dikirim lewat REST API /api/*
      sendProgress: () => false,
      sendTabSwitch: () => false,
      cleanup: () => {
        disposed = true;
        void client.removeChannel(attemptChannel);
        void client.removeChannel(presenceChannel);
      },
    };
  }

  // Fallback ke WebSocket lokal
  let closedByUser = false;
  let reconnectTimer: number | undefined;
  let ws: WebSocket | null = null;

  const connect = () => {
    ws = new WebSocket(getWebSocketUrl());

    ws.onopen = () => {
      ws?.send(
        JSON.stringify({
          type: 'student:join',
          attemptId,
          examId,
        }),
      );
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as
          | { type: 'attempt:blocked'; attempt: StudentAttempt }
          | { type: 'attempt:unblocked'; attempt: StudentAttempt }
          | { type: 'attempt:submitted'; attempt: StudentAttempt }
          | { type: 'attempt:reset'; attemptId: string }
          | { type: 'settings:updated'; settings: AppSettings };

        if (msg.type === 'attempt:blocked') {
          callbacks.onBlocked(msg.attempt);
        } else if (msg.type === 'attempt:unblocked') {
          callbacks.onUnblocked(msg.attempt);
        } else if (msg.type === 'attempt:submitted') {
          callbacks.onForceSubmitted?.(msg.attempt);
        } else if (msg.type === 'attempt:reset') {
          callbacks.onReset();
        } else if (msg.type === 'settings:updated') {
          callbacks.onSettingsUpdated(msg.settings);
        }
      } catch {
        // Ignore malformed WS message
      }
    };

    ws.onclose = () => {
      if (!closedByUser) {
        reconnectTimer = window.setTimeout(connect, 2500);
      }
    };
  };

  connect();

  return {
    sendProgress(payload) {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'student:progress',
            attemptId,
            ...payload,
          }),
        );
        return true;
      }
      return false;
    },
    sendTabSwitch() {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'student:tab_switch',
            attemptId,
          }),
        );
        return true;
      }
      return false;
    },
    cleanup() {
      closedByUser = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    },
  };
}
