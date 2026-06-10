import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  AppState,
  AppStateStatus,
} from 'react-native';
import { FocusSession, Task, Subject, Chapter, ClientState, SyncEvent } from './src/types';
import { loadState, saveState, addPendingEvent } from './src/storage';
import { syncToServer, setClientOffline, isClientOffline, calculateRollupProgress } from './src/sync';

// Default Syllabus Seed Data
const INITIAL_SUBJECTS: Subject[] = [
  {
    subjectId: 'sub-math',
    title: 'Mathematics',
    progress: 0,
    chapters: [
      {
        chapterId: 'ch-math-calc',
        subjectId: 'sub-math',
        title: 'Calculus',
        progress: 0,
        tasks: [
          { taskId: 'task-math-calc-1', subjectId: 'sub-math', chapterId: 'ch-math-calc', title: 'Limits & Continuity', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
          { taskId: 'task-math-calc-2', subjectId: 'sub-math', chapterId: 'ch-math-calc', title: 'Derivatives', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
          { taskId: 'task-math-calc-3', subjectId: 'sub-math', chapterId: 'ch-math-calc', title: 'Integrals', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
        ],
      },
      {
        chapterId: 'ch-math-alg',
        subjectId: 'sub-math',
        title: 'Linear Algebra',
        progress: 0,
        tasks: [
          { taskId: 'task-math-alg-1', subjectId: 'sub-math', chapterId: 'ch-math-alg', title: 'Linear Equations', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
          { taskId: 'task-math-alg-2', subjectId: 'sub-math', chapterId: 'ch-math-alg', title: 'Matrices & Determinants', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
          { taskId: 'task-math-alg-3', subjectId: 'sub-math', chapterId: 'ch-math-alg', title: 'Vector Spaces', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
        ],
      },
    ],
  },
  {
    subjectId: 'sub-cs',
    title: 'Computer Science',
    progress: 0,
    chapters: [
      {
        chapterId: 'ch-cs-algo',
        subjectId: 'sub-cs',
        title: 'Algorithms',
        progress: 0,
        tasks: [
          { taskId: 'task-cs-algo-1', subjectId: 'sub-cs', chapterId: 'ch-cs-algo', title: 'Sorting & Searching', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
          { taskId: 'task-cs-algo-2', subjectId: 'sub-cs', chapterId: 'ch-cs-algo', title: 'Graph Algorithms', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
          { taskId: 'task-cs-algo-3', subjectId: 'sub-cs', chapterId: 'ch-cs-algo', title: 'Dynamic Programming', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
        ],
      },
      {
        chapterId: 'ch-cs-db',
        subjectId: 'sub-cs',
        title: 'Databases',
        progress: 0,
        tasks: [
          { taskId: 'task-cs-db-1', subjectId: 'sub-cs', chapterId: 'ch-cs-db', title: 'SQL Queries', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
          { taskId: 'task-cs-db-2', subjectId: 'sub-cs', chapterId: 'ch-cs-db', title: 'Normalization (1NF-3NF)', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
          { taskId: 'task-cs-db-3', subjectId: 'sub-cs', chapterId: 'ch-cs-db', title: 'Indexes & Query Optimization', status: 'not_started', lamportClock: 0, updatedAt: new Date().toISOString() },
        ],
      },
    ],
  },
];

const DEFAULT_STATE = (clientId: string): ClientState => ({
  sessions: [],
  subjects: calculateRollupProgress(INITIAL_SUBJECTS),
  pendingEvents: [],
  lamportClock: 0,
  lastSyncedAt: null,
  coins: 0,
  streak: 0,
});

export default function App() {
  const [clientId, setClientId] = useState<string>('clientA');
  const [state, setState] = useState<ClientState | null>(null);
  const [offline, setOffline] = useState<boolean>(false);
  const [devPanelOpen, setDevPanelOpen] = useState<boolean>(true);

  // Focus Session State
  const [selectedDuration, setSelectedDuration] = useState<number>(25); // in minutes
  const [activeSession, setActiveSession] = useState<FocusSession | null>(null);
  const [timeLeft, setTimeLeft] = useState<number>(0);

  // Dual Device State for Dev Panel
  const [clientAState, setClientAState] = useState<ClientState | null>(null);
  const [clientBState, setClientBState] = useState<ClientState | null>(null);

  // Refs for tracking timer and AppState
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const backgroundTimeRef = useRef<number | null>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  // Initialize and load client state
  const loadClientState = async (id: string) => {
    let loaded = await loadState(id);
    if (!loaded || !Array.isArray(loaded.subjects) || !Array.isArray(loaded.sessions)) {
      loaded = DEFAULT_STATE(id);
      await saveState(id, loaded);
    }
    setState(loaded);
    setOffline(isClientOffline(id));

    // Handle ongoing session if exists
    const ongoing = loaded.sessions.find(s => s.status === 'ongoing');
    if (ongoing) {
      // Check if it survived a refresh or failed in background
      const startedTime = new Date(ongoing.startedAt).getTime();
      const elapsedSeconds = Math.floor((Date.now() - startedTime) / 1000);

      // We store lastTickAt inside AsyncStorage as a separate item to detect offline background time
      const lastTickKey = `@lastTick_${id}`;
      const lastTickStr = localStorage.getItem(lastTickKey);
      const lastTick = lastTickStr ? parseInt(lastTickStr, 10) : startedTime;
      const offlineTime = Date.now() - lastTick;

      if (offlineTime > 5500) {
        // App was closed/backgrounded for > 5s -> FAIL session
        await handleSessionFailure(loaded, ongoing, 'app_switch');
      } else {
        // Resume session
        const remaining = ongoing.targetDuration - elapsedSeconds;
        if (remaining <= 0) {
          // Completed while offline!
          await handleSessionSuccess(loaded, ongoing);
        } else {
          setActiveSession(ongoing);
          setTimeLeft(remaining);
        }
      }
    } else {
      setActiveSession(null);
      setTimeLeft(0);
    }
  };

  useEffect(() => {
    loadClientState(clientId);
  }, [clientId]);

  // Sync background visibility tracker (AppState)
  useEffect(() => {
    const handleAppStateChange = async (nextAppState: AppStateStatus) => {
      console.log(`AppState changed from ${appStateRef.current} to ${nextAppState}`);
      if (
        appStateRef.current === 'active' &&
        nextAppState.match(/inactive|background/)
      ) {
        // App going to background
        backgroundTimeRef.current = Date.now();
      } else if (
        appStateRef.current.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        // App returned to foreground
        if (backgroundTimeRef.current && activeSession) {
          const timeSpentInBackground = (Date.now() - backgroundTimeRef.current) / 1000;
          if (timeSpentInBackground > 5) {
            console.log(`Failed session: client spent ${timeSpentInBackground}s in background.`);
            // Reload state and fail session
            const freshState = await loadState(clientId);
            if (freshState && activeSession) {
              await handleSessionFailure(freshState, activeSession, 'app_switch');
            }
          }
        }
        backgroundTimeRef.current = null;
      }
      appStateRef.current = nextAppState;
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, [activeSession, clientId]);

  // Countdown timer logic
  useEffect(() => {
    if (activeSession) {
      // Reset any existing timer interval
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);

      let saveCounter = 0;

      timerIntervalRef.current = setInterval(async () => {
        const startedTime = new Date(activeSession.startedAt).getTime();
        const elapsed = Math.floor((Date.now() - startedTime) / 1000);
        const remaining = activeSession.targetDuration - elapsed;

        // Save last tick to check offline background failures
        localStorage.setItem(`@lastTick_${clientId}`, Date.now().toString());

        if (remaining <= 0) {
          clearInterval(timerIntervalRef.current!);
          timerIntervalRef.current = null;
          const freshState = await loadState(clientId);
          if (freshState) {
            await handleSessionSuccess(freshState, activeSession);
          }
        } else {
          setTimeLeft(remaining);

          // Rule: Persist to storage every 10s so it survives a refresh
          saveCounter++;
          if (saveCounter >= 10) {
            saveCounter = 0;
            const freshState = await loadState(clientId);
            if (freshState) {
              await saveState(clientId, freshState);
            }
          }
        }
      }, 1000);
    } else {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
    }

    return () => {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    };
  }, [activeSession, clientId]);

  // Load both states for comparison in Dev Panel
  useEffect(() => {
    const interval = setInterval(async () => {
      const stateA = await loadState('clientA');
      const stateB = await loadState('clientB');
      setClientAState(stateA);
      setClientBState(stateB);
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  // Set up auto-sync: every 30s if online
  useEffect(() => {
    const interval = setInterval(async () => {
      if (!isClientOffline(clientId)) {
        console.log(`[Auto-Sync] Triggering auto-sync for ${clientId}`);
        const updated = await syncToServer(clientId);
        if (updated) {
          setState(updated);
        }
      }
    }, 30000);

    return () => clearInterval(interval);
  }, [clientId]);

  // Start a new focus session
  const startSession = async () => {
    if (!state) return;

    // Increment local lamport clock
    const nextClock = state.lamportClock + 1;
    const sessionId = `session-${clientId}-${Date.now()}`;
    const newSession: FocusSession = {
      sessionId,
      clientId,
      studentId: 'student-001',
      targetDuration: selectedDuration * 60, // in seconds
      startedAt: new Date().toISOString(),
      status: 'ongoing',
      lamportClock: nextClock,
    };

    // Create SyncEvent for SESSION_STARTED
    const syncEvent: SyncEvent = {
      eventId: `event-${clientId}-${Date.now()}`,
      clientId,
      type: 'SESSION_STARTED',
      payload: newSession,
      lamportClock: nextClock,
      createdAt: new Date().toISOString(),
    };

    const updatedState: ClientState = {
      ...state,
      sessions: [...state.sessions, newSession],
      pendingEvents: [...state.pendingEvents, syncEvent],
      lamportClock: nextClock,
    };

    localStorage.setItem(`@lastTick_${clientId}`, Date.now().toString());
    await saveState(clientId, updatedState);
    setState(updatedState);
    setActiveSession(newSession);
    setTimeLeft(selectedDuration * 60);

    // Trigger immediate sync
    triggerSync(clientId);
  };

  // Give Up current session
  const giveUpSession = async () => {
    if (!state || !activeSession) return;
    await handleSessionFailure(state, activeSession, 'give_up');
  };

  // Complete session successfully
  const handleSessionSuccess = async (currentState: ClientState, session: FocusSession) => {
    const nextClock = currentState.lamportClock + 1;
    const updatedSession: FocusSession = {
      ...session,
      status: 'success',
      completedAt: new Date().toISOString(),
      lamportClock: nextClock,
    };

    const updatedSessions = currentState.sessions.map(s =>
      s.sessionId === session.sessionId ? updatedSession : s
    );

    // Create SyncEvent for SESSION_COMPLETED
    const syncEvent: SyncEvent = {
      eventId: `event-${clientId}-${Date.now()}`,
      clientId,
      type: 'SESSION_COMPLETED',
      payload: updatedSession,
      lamportClock: nextClock,
      createdAt: new Date().toISOString(),
    };

    const updatedState: ClientState = {
      ...currentState,
      sessions: updatedSessions,
      pendingEvents: [...currentState.pendingEvents, syncEvent],
      lamportClock: nextClock,
      coins: currentState.coins + 50,
      streak: currentState.streak + 1,
    };

    await saveState(clientId, updatedState);
    setState(updatedState);
    setActiveSession(null);
    setTimeLeft(0);

    // Trigger immediate sync
    triggerSync(clientId);
  };

  // Fail session (give up or app switch)
  const handleSessionFailure = async (
    currentState: ClientState,
    session: FocusSession,
    reason: 'give_up' | 'app_switch'
  ) => {
    const nextClock = currentState.lamportClock + 1;
    const updatedSession: FocusSession = {
      ...session,
      status: 'failed',
      failReason: reason,
      completedAt: new Date().toISOString(),
      lamportClock: nextClock,
    };

    const updatedSessions = currentState.sessions.map(s =>
      s.sessionId === session.sessionId ? updatedSession : s
    );

    // Create SyncEvent for SESSION_FAILED
    const syncEvent: SyncEvent = {
      eventId: `event-${clientId}-${Date.now()}`,
      clientId,
      type: 'SESSION_FAILED',
      payload: updatedSession,
      lamportClock: nextClock,
      createdAt: new Date().toISOString(),
    };

    const updatedState: ClientState = {
      ...currentState,
      sessions: updatedSessions,
      pendingEvents: [...currentState.pendingEvents, syncEvent],
      lamportClock: nextClock,
    };

    await saveState(clientId, updatedState);
    setState(updatedState);
    setActiveSession(null);
    setTimeLeft(0);

    // Trigger immediate sync
    triggerSync(clientId);
  };

  // Syllabus: cycle task status
  const cycleTaskStatus = async (task: Task) => {
    if (!state) return;

    const nextStatusMap: Record<Task['status'], Task['status']> = {
      not_started: 'in_progress',
      in_progress: 'done',
      done: 'not_started',
    };

    const nextStatus = nextStatusMap[task.status];
    const nextClock = state.lamportClock + 1;

    const updatedTask: Task = {
      ...task,
      status: nextStatus,
      lamportClock: nextClock,
      updatedAt: new Date().toISOString(),
    };

    // Update subjects structure
    const updatedSubjects = state.subjects.map(subject => {
      if (subject.subjectId !== task.subjectId) return subject;

      const updatedChapters = subject.chapters.map(chapter => {
        if (chapter.chapterId !== task.chapterId) return chapter;

        const updatedTasks = chapter.tasks.map(t =>
          t.taskId === task.taskId ? updatedTask : t
        );

        return { ...chapter, tasks: updatedTasks };
      });

      return { ...subject, chapters: updatedChapters };
    });

    // Create SyncEvent for TASK_UPDATED
    const syncEvent: SyncEvent = {
      eventId: `event-${clientId}-${Date.now()}`,
      clientId,
      type: 'TASK_UPDATED',
      payload: updatedTask,
      lamportClock: nextClock,
      createdAt: new Date().toISOString(),
    };

    const nextState: ClientState = {
      ...state,
      subjects: calculateRollupProgress(updatedSubjects),
      pendingEvents: [...state.pendingEvents, syncEvent],
      lamportClock: nextClock,
    };

    await saveState(clientId, nextState);
    setState(nextState);

    // Trigger immediate sync
    triggerSync(clientId);
  };

  // Perform Force Sync
  const triggerSync = async (id: string) => {
    const updated = await syncToServer(id, true);
    if (updated) {
      setState(updated);
    }
  };

  // Toggle offline mode
  const toggleOffline = (isOffline: boolean) => {
    setOffline(isOffline);
    setClientOffline(clientId, isOffline);
  };

  // Reset to initial state (utility)
  const resetClientState = async () => {
    // Reset server state first
    try {
      await fetch('http://localhost:3001/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error) {
      console.error('Failed to reset server state:', error);
    }

    const clearedA = DEFAULT_STATE('clientA');
    const clearedB = DEFAULT_STATE('clientB');
    await saveState('clientA', clearedA);
    await saveState('clientB', clearedB);

    localStorage.removeItem('@lastTick_clientA');
    localStorage.removeItem('@lastTick_clientB');

    const activeCleared = clientId === 'clientA' ? clearedA : clearedB;
    setState(activeCleared);
    setActiveSession(null);
    setTimeLeft(0);
  };

  // Helper formatting for timer
  const formatTime = (seconds: number) => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return [
      hrs > 0 ? String(hrs).padStart(2, '0') : null,
      String(mins).padStart(2, '0'),
      String(secs).padStart(2, '0'),
    ]
      .filter(Boolean)
      .join(':');
  };

  if (!state) {
    return (
      <View style={styles.loadingContainer}>
        <Text style={styles.loadingText}>Initializing Alcovia Sync...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Top Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Alcovia Sync</Text>
          <Text style={styles.headerSubtitle}>Student ID: student-001</Text>
        </View>
        <View style={styles.statsContainer}>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Coins</Text>
            <Text style={styles.statValue}>{state.coins}</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Streak</Text>
            <Text style={styles.statValue}>{state.streak} days</Text>
          </View>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.workspace}>
          {/* Feature A - Focus Session */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Focus Session</Text>
            {activeSession ? (
              <View style={styles.timerWrapper}>
                <Text style={styles.timerText}>{formatTime(timeLeft)}</Text>
                <Text style={styles.timerStatus}>
                  Target: {activeSession.targetDuration / 60} min ({activeSession.status})
                </Text>
                <TouchableOpacity style={styles.dangerButton} onPress={giveUpSession}>
                  <Text style={styles.buttonText}>Give Up</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.durationSelector}>
                <Text style={styles.label}>Select Duration:</Text>
                <View style={styles.durationRow}>
                  {[0.1, 25, 45, 60, 90, 120].map(duration => (
                    <TouchableOpacity
                      key={duration}
                      style={[
                        styles.durationBtn,
                        selectedDuration === duration && styles.durationBtnActive,
                      ]}
                      onPress={() => setSelectedDuration(duration)}
                    >
                      <Text
                        style={[
                          styles.durationBtnText,
                          selectedDuration === duration && styles.durationBtnTextActive,
                        ]}
                      >
                        {duration === 0.1 ? '6s' : `${duration}m`}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TouchableOpacity style={styles.successButton} onPress={startSession}>
                  <Text style={styles.buttonText}>Start Focus Session</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Feature B - Syllabus Screen */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Syllabus Progress Tracker</Text>
            {state.subjects.map(subject => (
              <View key={subject.subjectId} style={styles.subjectContainer}>
                <View style={styles.progressHeader}>
                  <Text style={styles.subjectTitle}>{subject.title}</Text>
                  <Text style={styles.progressPercent}>{subject.progress}%</Text>
                </View>
                <View style={styles.progressBarBg}>
                  <View style={[styles.progressBarFill, { width: `${subject.progress}%` }]} />
                </View>

                {subject.chapters.map(chapter => (
                  <View key={chapter.chapterId} style={styles.chapterContainer}>
                    <View style={styles.progressHeader}>
                      <Text style={styles.chapterTitle}>{chapter.title}</Text>
                      <Text style={styles.chapterProgressPercent}>{chapter.progress}%</Text>
                    </View>
                    <View style={styles.progressBarBgSub}>
                      <View style={[styles.progressBarFillSub, { width: `${chapter.progress}%` }]} />
                    </View>

                    <View style={styles.taskList}>
                      {chapter.tasks.map(task => {
                        const statusColors: Record<Task['status'], string> = {
                          not_started: '#4a5568',
                          in_progress: '#d69e2e',
                          done: '#319795',
                        };
                        const statusLabel: Record<Task['status'], string> = {
                          not_started: 'Not Started',
                          in_progress: 'In Progress',
                          done: 'Completed',
                        };

                        return (
                          <TouchableOpacity
                            key={task.taskId}
                            style={styles.taskItem}
                            onPress={() => cycleTaskStatus(task)}
                          >
                            <Text style={styles.taskTitle}>{task.title}</Text>
                            <View
                              style={[
                                styles.taskStatusBadge,
                                { backgroundColor: statusColors[task.status] },
                              ]}
                            >
                              <Text style={styles.taskStatusText}>{statusLabel[task.status]}</Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </View>
      </ScrollView>

      {/* Collapsible Dev Panel */}
      <View style={[styles.devPanel, !devPanelOpen && styles.devPanelClosed]}>
        <TouchableOpacity
          style={styles.devPanelHeader}
          onPress={() => setDevPanelOpen(!devPanelOpen)}
        >
          <Text style={styles.devPanelHeaderTitle}>Dev Panel - Multi-Client Manager</Text>
          <Text style={styles.devPanelToggleBtn}>{devPanelOpen ? 'Hide' : 'Show'}</Text>
        </TouchableOpacity>

        {devPanelOpen && (
          <View style={styles.devPanelContent}>
            {/* Control Row */}
            <View style={styles.controlRow}>
              <View style={styles.controlGroup}>
                <Text style={styles.controlLabel}>Active Tab Instance:</Text>
                <View style={styles.btnGroup}>
                  {['clientA', 'clientB'].map(id => (
                    <TouchableOpacity
                      key={id}
                      style={[
                        styles.toggleBtn,
                        clientId === id && styles.toggleBtnActive,
                      ]}
                      onPress={() => {
                        setActiveSession(null);
                        setTimeLeft(0);
                        setState(null);
                        setClientId(id);
                      }}
                    >
                      <Text
                        style={[
                          styles.toggleBtnText,
                          clientId === id && styles.toggleBtnTextActive,
                        ]}
                      >
                        {id.toUpperCase()}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={styles.controlGroup}>
                <Text style={styles.controlLabel}>Connection State:</Text>
                <View style={styles.btnGroup}>
                  <TouchableOpacity
                    style={[styles.toggleBtn, !offline && styles.onlineBtnActive]}
                    onPress={() => toggleOffline(false)}
                  >
                    <Text style={[styles.toggleBtnText, !offline && styles.toggleBtnTextActive]}>
                      Online
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.toggleBtn, offline && styles.offlineBtnActive]}
                    onPress={() => toggleOffline(true)}
                  >
                    <Text style={[styles.toggleBtnText, offline && styles.toggleBtnTextActive]}>
                      Offline
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.actionGroup}>
                <TouchableOpacity
                  style={styles.syncBtn}
                  onPress={() => triggerSync(clientId)}
                >
                  <Text style={styles.syncBtnText}>Force Sync</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.resetBtn}
                  onPress={resetClientState}
                >
                  <Text style={styles.resetBtnText}>Reset State</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Info Row */}
            <View style={styles.infoRow}>
              <Text style={styles.infoText}>
                <Text style={styles.bold}>Client clock:</Text> {state.lamportClock}
              </Text>
              <Text style={styles.infoText}>
                <Text style={styles.bold}>Pending Events:</Text> {state.pendingEvents.length}
              </Text>
              <Text style={styles.infoText}>
                <Text style={styles.bold}>Last Synced:</Text>{' '}
                {state.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleTimeString() : 'Never'}
              </Text>
            </View>

            {/* Side by side state comparator */}
            <Text style={styles.sectionTitleSmall}>Shared State Comparator (LocalStorage Monitor)</Text>
            <View style={styles.comparatorContainer}>
              <View style={styles.comparatorCol}>
                <Text style={styles.comparatorColTitle}>Client A (Device 1)</Text>
                {clientAState ? (
                  <View style={styles.comparatorData}>
                    <Text style={styles.compItem}>Coins: {clientAState?.coins}</Text>
                    <Text style={styles.compItem}>Streak: {clientAState?.streak}</Text>
                    <Text style={styles.compItem}>Lamport Clock: {clientAState?.lamportClock}</Text>
                    <Text style={styles.compItem}>Pending Events: {clientAState?.pendingEvents?.length || 0}</Text>
                    <Text style={styles.compItem}>Synced: {clientAState?.lastSyncedAt ? new Date(clientAState.lastSyncedAt).toLocaleTimeString() : 'Never'}</Text>
                    <Text style={styles.compItem}>
                      Calculus Tasks: {
                        clientAState?.subjects?.find(s => s.subjectId === 'sub-math')
                          ?.chapters?.find(c => c.chapterId === 'ch-math-calc')
                          ?.tasks?.map(t => `${t.title.slice(0,6)}: ${t.status.slice(0,3)}`).join(' | ') || 'None'
                      }
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.noData}>No Client A State Found</Text>
                )}
              </View>

              <View style={styles.comparatorCol}>
                <Text style={styles.comparatorColTitle}>Client B (Device 2)</Text>
                {clientBState ? (
                  <View style={styles.comparatorData}>
                    <Text style={styles.compItem}>Coins: {clientBState?.coins}</Text>
                    <Text style={styles.compItem}>Streak: {clientBState?.streak}</Text>
                    <Text style={styles.compItem}>Lamport Clock: {clientBState?.lamportClock}</Text>
                    <Text style={styles.compItem}>Pending Events: {clientBState?.pendingEvents?.length || 0}</Text>
                    <Text style={styles.compItem}>Synced: {clientBState?.lastSyncedAt ? new Date(clientBState.lastSyncedAt).toLocaleTimeString() : 'Never'}</Text>
                    <Text style={styles.compItem}>
                      Calculus Tasks: {
                        clientBState?.subjects?.find(s => s.subjectId === 'sub-math')
                          ?.chapters?.find(c => c.chapterId === 'ch-math-calc')
                          ?.tasks?.map(t => `${t.title.slice(0,6)}: ${t.status.slice(0,3)}`).join(' | ') || 'None'
                      }
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.noData}>No Client B State Found</Text>
                )}
              </View>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#121214',
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: '#121214',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: 'bold',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderColor: '#2d3748',
    backgroundColor: '#1a1a20',
  },
  headerTitle: {
    color: '#ffffff',
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  headerSubtitle: {
    color: '#718096',
    fontSize: 13,
    marginTop: 4,
  },
  statsContainer: {
    flexDirection: 'row',
  },
  statBox: {
    backgroundColor: '#2d3748',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginLeft: 12,
    alignItems: 'center',
    minWidth: 85,
  },
  statLabel: {
    color: '#a0aec0',
    fontSize: 10,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  statValue: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  scrollContent: {
    paddingBottom: 280, // buffer for the dev panel
  },
  workspace: {
    padding: 24,
  },
  card: {
    backgroundColor: '#1e1e24',
    borderRadius: 16,
    padding: 20,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: '#2e2e38',
  },
  cardTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 16,
    borderBottomWidth: 1,
    borderColor: '#2d3748',
    paddingBottom: 8,
  },
  timerWrapper: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  timerText: {
    color: '#6366f1',
    fontSize: 48,
    fontWeight: 'bold',
    letterSpacing: 2,
    fontFamily: 'monospace',
    marginBottom: 12,
  },
  timerStatus: {
    color: '#a0aec0',
    fontSize: 14,
    marginBottom: 20,
  },
  durationSelector: {
    paddingVertical: 4,
  },
  label: {
    color: '#a0aec0',
    fontSize: 14,
    marginBottom: 10,
  },
  durationRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 20,
  },
  durationBtn: {
    backgroundColor: '#2d3748',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 8,
    marginRight: 10,
    marginBottom: 10,
  },
  durationBtnActive: {
    backgroundColor: '#6366f1',
  },
  durationBtnText: {
    color: '#a0aec0',
    fontSize: 14,
    fontWeight: 'bold',
  },
  durationBtnTextActive: {
    color: '#ffffff',
  },
  successButton: {
    backgroundColor: '#10b981',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  dangerButton: {
    backgroundColor: '#ef4444',
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: 10,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: 'bold',
  },
  subjectContainer: {
    marginBottom: 24,
  },
  progressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  subjectTitle: {
    color: '#e2e8f0',
    fontSize: 16,
    fontWeight: 'bold',
  },
  progressPercent: {
    color: '#10b981',
    fontWeight: 'bold',
    fontSize: 14,
  },
  progressBarBg: {
    height: 10,
    backgroundColor: '#2d3748',
    borderRadius: 5,
    overflow: 'hidden',
    marginBottom: 16,
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#10b981',
  },
  chapterContainer: {
    paddingLeft: 12,
    borderLeftWidth: 2,
    borderColor: '#4a5568',
    marginBottom: 16,
  },
  chapterTitle: {
    color: '#cbd5e0',
    fontSize: 14,
    fontWeight: '600',
  },
  chapterProgressPercent: {
    color: '#319795',
    fontWeight: '600',
    fontSize: 12,
  },
  progressBarBgSub: {
    height: 6,
    backgroundColor: '#2d3748',
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 10,
  },
  progressBarFillSub: {
    height: '100%',
    backgroundColor: '#319795',
  },
  taskList: {
    marginTop: 8,
  },
  taskItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#2d3748',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 6,
    cursor: 'pointer',
  },
  taskTitle: {
    color: '#e2e8f0',
    fontSize: 13,
  },
  taskStatusBadge: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  taskStatusText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: 'bold',
  },
  devPanel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#1a1a24',
    borderTopWidth: 2,
    borderColor: '#4f4f64',
    zIndex: 1000,
  },
  devPanelClosed: {
    height: 48,
  },
  devPanelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#2d2d3d',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  devPanelHeaderTitle: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 14,
  },
  devPanelToggleBtn: {
    color: '#6366f1',
    fontWeight: 'bold',
    fontSize: 12,
  },
  devPanelContent: {
    padding: 16,
    maxHeight: 250,
    overflow: 'scroll',
  },
  controlRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginBottom: 12,
  },
  controlGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 16,
    marginBottom: 8,
  },
  controlLabel: {
    color: '#a0aec0',
    fontSize: 12,
    marginRight: 8,
  },
  btnGroup: {
    flexDirection: 'row',
    backgroundColor: '#2d3748',
    borderRadius: 6,
    overflow: 'hidden',
  },
  toggleBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: 'transparent',
  },
  toggleBtnActive: {
    backgroundColor: '#6366f1',
  },
  onlineBtnActive: {
    backgroundColor: '#10b981',
  },
  offlineBtnActive: {
    backgroundColor: '#e53e3e',
  },
  toggleBtnText: {
    color: '#cbd5e0',
    fontSize: 11,
    fontWeight: 'bold',
  },
  toggleBtnTextActive: {
    color: '#ffffff',
  },
  actionGroup: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  syncBtn: {
    backgroundColor: '#6366f1',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 6,
    marginRight: 8,
  },
  syncBtnText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: 'bold',
  },
  resetBtn: {
    backgroundColor: '#4a5568',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 6,
  },
  resetBtnText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: 'bold',
  },
  infoRow: {
    flexDirection: 'row',
    backgroundColor: '#111116',
    padding: 10,
    borderRadius: 6,
    marginBottom: 12,
    justifyContent: 'space-around',
  },
  infoText: {
    color: '#cbd5e0',
    fontSize: 11,
  },
  bold: {
    fontWeight: 'bold',
    color: '#a0aec0',
  },
  sectionTitleSmall: {
    color: '#a0aec0',
    fontSize: 11,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  comparatorContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  comparatorCol: {
    flex: 1,
    backgroundColor: '#111116',
    padding: 8,
    borderRadius: 6,
    marginHorizontal: 4,
    borderWidth: 1,
    borderColor: '#2e2e38',
  },
  comparatorColTitle: {
    color: '#e2e8f0',
    fontSize: 11,
    fontWeight: 'bold',
    borderBottomWidth: 1,
    borderColor: '#2d3748',
    paddingBottom: 4,
    marginBottom: 6,
    textAlign: 'center',
  },
  comparatorData: {
    gap: 4,
  },
  compItem: {
    color: '#cbd5e0',
    fontSize: 10,
  },
  noData: {
    color: '#718096',
    fontSize: 10,
    textAlign: 'center',
    paddingVertical: 12,
  },
});
