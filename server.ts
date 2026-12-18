import express from 'express';
import http from 'http';
import path from 'path';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import type { OptionKey } from './src/types/exam.js';
import { createApiApp } from './api/_lib/app.js';
import type { LocalWsBroadcaster } from './api/_lib/realtime.js';
import { withAttemptLock } from './api/_lib/repository.js';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);

interface SocketMeta {
  role: 'admin' | 'student' | 'unknown';
  attemptId?: string;
}

const clientMeta = new Map<WebSocket, SocketMeta>();

const localWs: LocalWsBroadcaster = {
  broadcastToAdmins(payload: unknown) {
    const serialized = JSON.stringify(payload);
    for (const [ws, meta] of clientMeta.entries()) {
      if (meta.role === 'admin' && ws.readyState === WebSocket.OPEN) {
        ws.send(serialized);
      }
    }
  },
  broadcastToAll(payload: unknown) {
    const serialized = JSON.stringify(payload);
    for (const [ws] of clientMeta.entries()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(serialized);
      }
    }
  },
  sendToStudent(attemptId: string, payload: unknown) {
    const serialized = JSON.stringify(payload);
    for (const [ws, meta] of clientMeta.entries()) {
      if (
        meta.role === 'student' &&
        meta.attemptId === attemptId &&
        ws.readyState === WebSocket.OPEN
      ) {
        ws.send(serialized);
      }
    }
  },
};

const { app, repo, notifier } = createApiApp({ localWs });
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  clientMeta.set(ws, { role: 'unknown' });

  ws.on('message', async (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        type: string;
        attemptId?: string;
        answers?: Record<string, OptionKey>;
        doubtfulIds?: string[];
        currentQuestionIndex?: number;
      };

      if (msg.type === 'admin:join') {
        clientMeta.set(ws, { role: 'admin' });
        const [attempts, exams, participants, settings] = await Promise.all([
          repo.listAttempts(),
          repo.listExams(),
          repo.listParticipants(),
          repo.getSettings(),
        ]);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'monitor:init',
              attempts,
              exams,
              participants,
              settings,
            }),
          );
        }
        return;
      }

      if (msg.type === 'student:join' && msg.attemptId) {
        clientMeta.set(ws, { role: 'student', attemptId: msg.attemptId });
        const attempt = await repo.getAttemptById(msg.attemptId);
        if (attempt && attempt.status === 'in_progress') {
          attempt.isConnected = true;
          attempt.lastActiveAt = new Date().toISOString();
          await repo.saveAttempt(attempt);
          localWs.broadcastToAdmins({
            type: 'attempt:presence',
            attemptId: attempt.id,
            isConnected: true,
            lastActiveAt: attempt.lastActiveAt,
          });
          if (attempt.isBlocked && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'attempt:blocked', attempt }));
          }
        }
        return;
      }

      if (msg.type === 'student:progress' && msg.attemptId) {
        await withAttemptLock(msg.attemptId, async () => {
          const attempt = await repo.getAttemptById(msg.attemptId!);
          if (attempt && attempt.status === 'in_progress' && !attempt.isBlocked) {
            const patch: {
              answers?: Record<string, OptionKey>;
              doubtfulIds?: string[];
              currentQuestionIndex?: number;
              isConnected: boolean;
              lastActiveAt: string;
            } = {
              isConnected: true,
              lastActiveAt: new Date().toISOString(),
            };
            if (msg.answers && typeof msg.answers === 'object') {
              patch.answers = { ...msg.answers };
            }
            if (Array.isArray(msg.doubtfulIds)) {
              patch.doubtfulIds = [...msg.doubtfulIds];
            }
            if (typeof msg.currentQuestionIndex === 'number') {
              patch.currentQuestionIndex = msg.currentQuestionIndex;
            }
            const saved =
              (await repo.updateAttemptFields(attempt.id, patch)) ?? attempt;
            await notifier.notifyAttemptUpdated(saved, 'attempt:updated');
          }
        });
        return;
      }

      if (msg.type === 'student:tab_switch' && msg.attemptId) {
        await withAttemptLock(msg.attemptId, async () => {
          const [attempt, settings] = await Promise.all([
            repo.getAttemptById(msg.attemptId!),
            repo.getSettings(),
          ]);
          if (attempt && attempt.status === 'in_progress' && !attempt.isBlocked) {
            const nextCount = (attempt.tabSwitchCount || 0) + 1;
            const nowIso = new Date().toISOString();
            const threshold = Math.max(1, settings.tabSwitchLimit || 1);
            const shouldBlock = settings.blockTabSwitch && nextCount >= threshold;
            const saved =
              (await repo.updateAttemptFields(attempt.id, {
                tabSwitchCount: nextCount,
                lastActiveAt: nowIso,
                isBlocked: shouldBlock,
                blockedAt: shouldBlock ? nowIso : attempt.blockedAt,
              })) ?? attempt;
            await notifier.notifyAttemptUpdated(saved, 'attempt:updated');
            if (saved.isBlocked) {
              await notifier.notifyAttemptBlocked(saved);
            }
          }
        });
      }
    } catch (err) {
      console.error('WebSocket message error:', err);
    }
  });

  ws.on('close', async () => {
    const meta = clientMeta.get(ws);
    clientMeta.delete(ws);
    if (meta?.role === 'student' && meta.attemptId) {
      const stillConnected = Array.from(clientMeta.values()).some(
        (m) => m.role === 'student' && m.attemptId === meta.attemptId,
      );
      if (!stillConnected) {
        try {
          const attempt = await repo.getAttemptById(meta.attemptId);
          if (attempt) {
            attempt.isConnected = false;
            attempt.lastActiveAt = new Date().toISOString();
            await repo.saveAttempt(attempt);
            localWs.broadcastToAdmins({
              type: 'attempt:presence',
              attemptId: attempt.id,
              isConnected: false,
              lastActiveAt: attempt.lastActiveAt,
            });
          }
        } catch (err) {
          console.error('WebSocket close cleanup error:', err);
        }
      }
    }
  });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `ScolaUjian server (${repo.mode}) running on http://0.0.0.0:${PORT}`,
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
