export interface FocusSession {
  sessionId: string;
  clientId: string;
  studentId: string;
  targetDuration: number; // in seconds
  startedAt: string; // ISO timestamp
  completedAt?: string | null; // ISO timestamp
  status: 'ongoing' | 'success' | 'failed';
  failReason?: 'give_up' | 'app_switch';
  lamportClock: number;
}

export interface Task {
  taskId: string;
  subjectId: string;
  chapterId: string;
  title: string;
  status: 'not_started' | 'in_progress' | 'done';
  lamportClock: number;
  updatedAt: string; // ISO timestamp
}

export interface Chapter {
  chapterId: string;
  subjectId: string;
  title: string;
  tasks: Task[];
  progress: number; // Percentage: 0 to 100
}

export interface Subject {
  subjectId: string;
  title: string;
  chapters: Chapter[];
  progress: number; // Percentage: 0 to 100
}

export interface SyncEvent {
  eventId: string;
  clientId: string;
  type: 'SESSION_STARTED' | 'SESSION_COMPLETED' | 'SESSION_FAILED' | 'TASK_UPDATED';
  payload: FocusSession | Task;
  lamportClock: number;
  createdAt: string; // ISO timestamp
}

export interface ClientState {
  sessions: FocusSession[];
  subjects: Subject[];
  pendingEvents: SyncEvent[];
  lamportClock: number;
  lastSyncedAt: string | null;
  coins: number;
  streak: number;
}
