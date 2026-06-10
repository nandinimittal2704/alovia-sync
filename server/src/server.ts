import express, { Request, Response } from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import axios from 'axios';

// --- Type Definitions ---
interface FocusSession {
  sessionId: string;
  clientId: string;
  studentId: string;
  targetDuration: number;
  startedAt: string;
  completedAt?: string | null;
  status: 'ongoing' | 'success' | 'failed';
  failReason?: 'give_up' | 'app_switch';
  lamportClock: number;
}

interface Task {
  taskId: string;
  subjectId: string;
  chapterId: string;
  title: string;
  status: 'not_started' | 'in_progress' | 'done';
  lamportClock: number;
  updatedAt: string;
}

interface Chapter {
  chapterId: string;
  subjectId: string;
  title: string;
  tasks: Task[];
  progress: number;
}

interface Subject {
  subjectId: string;
  title: string;
  chapters: Chapter[];
  progress: number;
}

interface SyncEvent {
  eventId: string;
  clientId: string;
  type: 'SESSION_STARTED' | 'SESSION_COMPLETED' | 'SESSION_FAILED' | 'TASK_UPDATED';
  payload: any; // FocusSession or Task
  lamportClock: number;
  createdAt: string;
}

interface ServerDb {
  rewardedSessions: string[];
  sessions: FocusSession[];
  subjects: Subject[];
  coins: number;
  streak: number;
  serverLamportClock: number;
}

// --- Server Setup ---
const app = express();
app.use(cors());
app.use(express.json());

const PORT = 3001;
const DB_PATH = path.join(__dirname, '../db.json');

// --- Helper Functions ---
let dbCache: ServerDb | null = null;

function getDbSync(): ServerDb {
  if (!dbCache) {
    const data = fs.readFileSync(DB_PATH, 'utf-8');
    dbCache = JSON.parse(data) as ServerDb;
  }
  return dbCache;
}

async function readDb(): Promise<ServerDb> {
  return getDbSync();
}

async function writeDb(db: ServerDb): Promise<void> {
  dbCache = db;
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf-8');
}

// Recalculates chapter and subject progress rollups
function calculateRollupProgress(subjects: Subject[]): Subject[] {
  return subjects.map(subject => {
    let totalTasks = 0;
    let doneTasks = 0;

    const updatedChapters = subject.chapters.map(chapter => {
      const chapterTotal = chapter.tasks.length;
      const chapterDone = chapter.tasks.filter(t => t.status === 'done').length;
      
      totalTasks += chapterTotal;
      doneTasks += chapterDone;

      const progress = chapterTotal > 0 ? Math.round((chapterDone / chapterTotal) * 100) : 0;
      return { ...chapter, progress };
    });

    const progress = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
    return {
      ...subject,
      chapters: updatedChapters,
      progress,
    };
  });
}

// --- Endpoints ---

// 1. Health Check
app.get('/ping', (req: Request, res: Response) => {
  res.json({ status: 'ok', message: 'pong' });
});

// 2. GET Full Student State
app.get('/state', async (req: Request, res: Response) => {
  try {
    const db = await readDb();
    res.json({
      sessions: db.sessions,
      subjects: db.subjects,
      coins: db.coins,
      streak: db.streak,
      serverLamportClock: db.serverLamportClock,
    });
  } catch (error) {
    console.error('Error fetching state:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// 3. POST Sync Endpoint
app.post('/sync', async (req: Request, res: Response) => {
  const { clientId, events, lamportClock } = req.body as {
    clientId: string;
    events: SyncEvent[];
    lamportClock: number;
  };

  if (!clientId || !Array.isArray(events)) {
    return res.status(400).json({ error: 'Invalid body parameters' });
  }

  try {
    const db = await readDb();

    // 1. Resolve Server Lamport Clock
    db.serverLamportClock = Math.max(db.serverLamportClock, lamportClock) + 1;

    console.log(`[Sync Request] Client: ${clientId}, Events: ${events.length}, Client Clock: ${lamportClock}, Server Clock now: ${db.serverLamportClock}`);

    // Sort incoming events by lamportClock to process them in chronological order
    const sortedEvents = [...events].sort((a, b) => a.lamportClock - b.lamportClock);

    for (const event of sortedEvents) {
      if (event.type === 'SESSION_COMPLETED') {
        const session = event.payload as FocusSession;
        
        // Idempotency check: see if session has already been rewarded
        if (!db.rewardedSessions.includes(session.sessionId)) {
          db.rewardedSessions.push(session.sessionId);
          
          // Reward user
          db.coins += 50;
          db.streak += 1;

          console.log(`[Reward Success] Session: ${session.sessionId} rewarded! Coins: +50 (Total: ${db.coins}), Streak: ${db.streak}`);

          // Fire Webhook to n8n URL from env (non-blocking)
          const n8nWebhookUrl = process.env.N8N_WEBHOOK_URL || 'http://localhost:5678/webhook-test/focus-session-success';
          console.log(`[Webhook] Dispatching session completed to n8n: ${n8nWebhookUrl}`);
          
          axios.post(n8nWebhookUrl, {
            sessionId: session.sessionId,
            streak: db.streak,
            coins: db.coins,
          }).catch(err => {
            console.error(`[Webhook Error] Failed to contact n8n at ${n8nWebhookUrl}:`, err.message);
          });
        } else {
          console.log(`[Idempotent Check] Session ${session.sessionId} already rewarded. Skipping.`);
        }

        // Upsert Session in DB
        const idx = db.sessions.findIndex(s => s.sessionId === session.sessionId);
        if (idx >= 0) {
          if (session.lamportClock >= db.sessions[idx].lamportClock) {
            db.sessions[idx] = session;
          }
        } else {
          db.sessions.push(session);
        }

      } else if (event.type === 'SESSION_FAILED') {
        const session = event.payload as FocusSession;
        
        // Upsert Session in DB
        const idx = db.sessions.findIndex(s => s.sessionId === session.sessionId);
        if (idx >= 0) {
          if (session.lamportClock >= db.sessions[idx].lamportClock) {
            db.sessions[idx] = session;
          }
        } else {
          db.sessions.push(session);
        }

      } else if (event.type === 'SESSION_STARTED') {
        const session = event.payload as FocusSession;
        
        // Upsert Session in DB
        const idx = db.sessions.findIndex(s => s.sessionId === session.sessionId);
        if (idx >= 0) {
          if (session.lamportClock >= db.sessions[idx].lamportClock) {
            db.sessions[idx] = session;
          }
        } else {
          db.sessions.push(session);
        }

      } else if (event.type === 'TASK_UPDATED') {
        const task = event.payload as Task;

        // Apply conflict resolution to syllabus
        db.subjects = db.subjects.map(subject => {
          if (subject.subjectId !== task.subjectId) return subject;

          const updatedChapters = subject.chapters.map(chapter => {
            if (chapter.chapterId !== task.chapterId) return chapter;

            const updatedTasks = chapter.tasks.map(t => {
              if (t.taskId !== task.taskId) return t;

              // Conflict resolution logic:
              // 1. Higher lamportClock wins
              // 2. Equal lamportClock: later updatedAt wins
              const serverClock = t.lamportClock;
              const incomingClock = task.lamportClock;

              let incomingWins = false;
              if (incomingClock > serverClock) {
                incomingWins = true;
              } else if (incomingClock === serverClock) {
                const incomingTime = new Date(task.updatedAt).getTime();
                const serverTime = new Date(t.updatedAt).getTime();
                if (incomingTime > serverTime) {
                  incomingWins = true;
                }
              }

              if (incomingWins) {
                console.log(`[Conflict Resolution] Task ${task.taskId} updated on server: ${t.status} -> ${task.status}`);
                return {
                  ...t,
                  status: task.status,
                  lamportClock: task.lamportClock,
                  updatedAt: task.updatedAt,
                };
              } else {
                console.log(`[Conflict Resolution] Task ${task.taskId} incoming update rejected. Server version wins.`);
              }
              return t;
            });

            return { ...chapter, tasks: updatedTasks };
          });

          return { ...subject, chapters: updatedChapters };
        });
      }
    }

    // 3. Recalculate progress rollup
    db.subjects = calculateRollupProgress(db.subjects);

    // 4. Save DB
    await writeDb(db);

    // 5. Respond with merged state
    res.json({
      mergedState: {
        sessions: db.sessions,
        subjects: db.subjects,
        coins: db.coins,
        streak: db.streak,
      },
      serverLamportClock: db.serverLamportClock,
    });

  } catch (error) {
    console.error('Error during sync:', error);
    res.status(500).json({ error: 'Internal server error during sync' });
  }
});

// 4. POST reset server state
app.post('/reset', async (req: Request, res: Response) => {
  try {
    const db = await readDb();
    db.rewardedSessions = [];
    db.sessions = [];
    db.coins = 0;
    db.streak = 0;
    db.serverLamportClock = 0;

    // Reset all tasks to not_started
    db.subjects = db.subjects.map(subject => {
      const updatedChapters = subject.chapters.map(chapter => {
        const updatedTasks = chapter.tasks.map(task => ({
          ...task,
          status: 'not_started' as const,
          lamportClock: 0,
          updatedAt: new Date().toISOString()
        }));
        return { ...chapter, tasks: updatedTasks, progress: 0 };
      });
      return { ...subject, chapters: updatedChapters, progress: 0 };
    });

    await writeDb(db);
    console.log('[System Reset] Database cleared successfully.');
    res.json({ success: true, message: 'Database reset successfully' });
  } catch (error) {
    console.error('Error resetting database:', error);
    res.status(500).json({ error: 'Failed to reset database' });
  }
});

// 5. POST n8n notify-log (mock n8n log sink)
app.post('/notify-log', (req: Request, res: Response) => {
  console.log('\n=========================================');
  console.log('[MOCK N8N SINK RECEIVED PAYLOAD]');
  console.log(req.body);
  console.log('=========================================\n');
  res.json({ received: true });
});

// --- Start Server ---
app.listen(PORT, () => {
  console.log(`Alcovia Server listening on http://localhost:${PORT}`);
  console.log(`Hardcoded Student ID: student-001`);
});
