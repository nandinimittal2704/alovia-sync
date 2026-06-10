import { ClientState, FocusSession, Subject, Task, SyncEvent } from './types';
import { loadState, saveState } from './storage';

// In-memory set to track offline state for client IDs
const offlineClients = new Set<string>();

export function setClientOffline(clientId: string, isOffline: boolean) {
  if (isOffline) {
    offlineClients.add(clientId);
  } else {
    offlineClients.delete(clientId);
  }
}

export function isClientOffline(clientId: string): boolean {
  return offlineClients.has(clientId);
}

// Rollup progress calculation functions
export function calculateRollupProgress(subjects: Subject[]): Subject[] {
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

// Conflict resolution: merges server tasks into client tasks
function mergeTasks(clientSubjects: Subject[], serverSubjects: Subject[]): Subject[] {
  // Map server tasks by taskId for fast lookup
  const serverTaskMap = new Map<string, Task>();
  for (const s of serverSubjects) {
    for (const c of s.chapters) {
      for (const t of c.tasks) {
        serverTaskMap.set(t.taskId, t);
      }
    }
  }

  const mergedSubjects = clientSubjects.map(subject => {
    const updatedChapters = subject.chapters.map(chapter => {
      const updatedTasks = chapter.tasks.map(clientTask => {
        const serverTask = serverTaskMap.get(clientTask.taskId);
        if (!serverTask) return clientTask;

        // Conflict resolution rules:
        // 1. Higher lamportClock wins
        // 2. Equal lamportClock: later updatedAt wins
        const clientClock = clientTask.lamportClock;
        const serverClock = serverTask.lamportClock;

        let serverWins = false;
        if (serverClock > clientClock) {
          serverWins = true;
        } else if (serverClock === clientClock) {
          const clientTime = new Date(clientTask.updatedAt).getTime();
          const serverTime = new Date(serverTask.updatedAt).getTime();
          if (serverTime > clientTime) {
            serverWins = true;
          }
        }

        if (serverWins) {
          return {
            ...clientTask,
            status: serverTask.status,
            lamportClock: serverTask.lamportClock,
            updatedAt: serverTask.updatedAt,
          };
        }

        return clientTask;
      });

      return { ...chapter, tasks: updatedTasks };
    });

    return { ...subject, chapters: updatedChapters };
  });

  return calculateRollupProgress(mergedSubjects);
}

// Conflict resolution: merges server sessions into client sessions
function mergeSessions(clientSessions: FocusSession[], serverSessions: FocusSession[]): FocusSession[] {
  const sessionMap = new Map<string, FocusSession>();

  // Load client sessions first
  for (const s of clientSessions) {
    sessionMap.set(s.sessionId, s);
  }

  // Merge server sessions
  for (const serverSession of serverSessions) {
    const clientSession = sessionMap.get(serverSession.sessionId);
    if (!clientSession) {
      sessionMap.set(serverSession.sessionId, serverSession);
    } else {
      // If session exists in both, compare clock
      if (serverSession.lamportClock >= clientSession.lamportClock) {
        sessionMap.set(serverSession.sessionId, serverSession);
      }
    }
  }

  return Array.from(sessionMap.values());
}

/**
 * Syncs the client state with the server.
 */
export async function syncToServer(clientId: string, force: boolean = false): Promise<ClientState | null> {
  // Check offline state
  if (isClientOffline(clientId)) {
    console.log(`[Sync - ${clientId}] Sync aborted: Client is currently offline.`);
    return null;
  }

  const localState = await loadState(clientId);
  if (!localState) {
    console.warn(`[Sync - ${clientId}] Sync aborted: State not initialized.`);
    return null;
  }

  // Reads pendingEvents from storage. If empty and not forced, returns early.
  const eventsToSend = localState.pendingEvents;
  if (!force && eventsToSend.length === 0) {
    console.log(`[Sync - ${clientId}] Sync skipped: No pending events to send.`);
    return null;
  }

  try {
    console.log(`[Sync - ${clientId}] Sending ${eventsToSend.length} events. Local clock: ${localState.lamportClock}`);

    const response = await fetch('http://localhost:3001/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        clientId,
        events: eventsToSend,
        lamportClock: localState.lamportClock,
      }),
    });

    if (!response.ok) {
      throw new Error(`Server returned status ${response.status}`);
    }

    const result = await response.json();
    const { mergedState: serverState, serverLamportClock } = result;

    // Load state again to make sure we don't overwrite changes made during network latency
    const currentState = await loadState(clientId) || localState;

    // Merge tasks & sessions
    const mergedSubjects = mergeTasks(currentState.subjects, serverState.subjects);
    const mergedSessions = mergeSessions(currentState.sessions, serverState.sessions);

    // Filter out successfully synced events from pendingEvents
    const sentEventIds = eventsToSend.map(e => e.eventId);
    const remainingPendingEvents = currentState.pendingEvents.filter(
      event => !sentEventIds.includes(event.eventId)
    );

    // Resolve Lamport Clock: Math.max(local, server) + 1
    const nextLamportClock = Math.max(currentState.lamportClock, serverLamportClock) + 1;

    const updatedState: ClientState = {
      sessions: mergedSessions,
      subjects: mergedSubjects,
      pendingEvents: remainingPendingEvents,
      lamportClock: nextLamportClock,
      lastSyncedAt: new Date().toISOString(),
      coins: serverState.coins,
      streak: serverState.streak,
    };

    await saveState(clientId, updatedState);
    console.log(`[Sync - ${clientId}] Sync completed successfully. New clock: ${nextLamportClock}`);
    return updatedState;
  } catch (error) {
    console.error(`[Sync - ${clientId}] Sync failed:`, error);
    return null;
  }
}
