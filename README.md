# Alcovia Focus & Syllabus Sync Monorepo

This monorepo implements a focus timer screen and a syllabus progress tracker, syncable across multiple device clients using a custom synchronization layer based on Lamport Clocks and update timestamps, integrated with an Express server and an n8n webhook workflow.

## Structure
- `/client`: React Native Expo client configured for web.
- `/server`: Express server with SQLite/db.json style storage.
- `n8n-workflow.json`: Exported n8n workflow for focus session reward processing.

## How to Run

1. **Install dependencies**:
   ```bash
   cd alcovia-sync
   npm install
   ```
2. **Start the Express Server**:
   ```bash
   npm run start:server
   ```
   The server will start at `http://localhost:3001`.

3. **Start the Expo Web Client**:
   ```bash
   npm run start:client
   ```
   The client will open in your browser, typically at `http://localhost:8081`. You can open two browser tabs to simulate two clients (e.g. `clientA` and `clientB`).

4. **Start n8n**:
   ```bash
   npx n8n
   ```
   Import `n8n-workflow.json` into n8n and set up the active trigger. Make sure the Server points to the active n8n webhook URL.

## Conflict Cases Handled

1. **Task Updates (Lamport Clocks)**:
   - When a task's status is toggled, its `lamportClock` is incremented, and its `updatedAt` timestamp is updated.
   - During sync, the client and server compare the incoming state and the existing state for each task.
   - **Rule 1**: The state with the higher `lamportClock` wins.
   - **Rule 2**: If the `lamportClock` values are identical, the state with the later `updatedAt` timestamp wins.
   - If they match exactly, no action is taken.

2. **Idempotency for Focus Session Rewards**:
   - Focus sessions are identified by a unique `sessionId`.
   - The server maintains a list of `rewardedSessions` to ensure that even if the client sends a `SESSION_COMPLETED` sync event multiple times (e.g. due to retry or duplicate sync packets), the reward (coins + streak) is granted exactly once.
   - The n8n workflow also contains an idempotency node utilizing local static workflow data to avoid duplicate downstream webhook execution.

3. **Network Disruptions (Offline Mode)**:
   - When set to offline in the Dev Panel, the client blocks all network sync calls. Sync events are accumulated in the `pendingEvents` list in `AsyncStorage`.
   - Once the client goes online again and a sync is triggered, all accumulated events are sent to the server in order, preserving conflict-resolution metadata.

## What's Left Out

1. **Multi-Student Isolation**:
   - The server is hardcoded to a single student (`student-001`). Proper production builds would require auth tokens and separate database indexing per student ID.
2. **Database Persistence**:
   - The server uses a JSON-based database (`db.json`) for persistence, which is simple and works for this demonstration, but isn't optimized for high concurrent write volumes.
3. **Advanced Conflict Merging for Sessions**:
   - Focus sessions are treated as immutable lists where the client merges sessions by ID, and if a session is present in both states, the latest state wins. Since sessions are client-specific, they rarely conflict.
