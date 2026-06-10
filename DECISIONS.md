# DECISIONS.md

## 1. Data & Sync Model

I used a **Lamport Clock** based sync model.

Every client (device) maintains a local integer clock. Every time 
a client makes a change (task update, session complete), it 
increments its clock by 1 and stamps the event with that number.

When syncing to the server, the server takes the max of its own 
clock and the incoming clock, then adds 1. This ensures the server 
clock always moves forward.

Each sync sends a list of `SyncEvent` objects containing:
- eventId (unique UUID)
- clientId 
- type (SESSION_COMPLETED / SESSION_FAILED / TASK_UPDATED)
- payload (the task or session object)
- lamportClock (the clock value at time of change)
- createdAt (ISO timestamp)

All state is stored in localStorage with a per-client prefix 
(clientA_state, clientB_state) so two browser tabs behave as 
independent devices.

## 2. Conflict Resolution Strategy

### Task Status Conflicts
When the same task is edited on two offline devices:
- **Higher Lamport clock wins**
- If clocks are equal: later `updatedAt` timestamp wins
- This is applied both on the server (during sync) and on the 
  client (when merging server response)

Example: Phone marks task as "Done" (clock=5), Laptop marks 
same task as "In Progress" (clock=3). Phone wins because 
clock 5 > clock 3.

### Why this works (why two devices always end up identical):
Both devices send their events to the same server. The server 
applies the same deterministic conflict resolution rule 
(higher clock wins). When both devices sync, they both receive 
the same merged server state and apply the same merge logic 
locally. Since the rule is deterministic and the server is the 
single source of truth after sync, both devices converge to 
identical state.

### Task edited on one device, deleted on other:
Not implemented. If this happened, the edit would win (the task 
would remain with the new status) because deletions are not 
tracked as events. In a production system I would add a 
TASK_DELETED event type with a tombstone marker.

### Same sync message arriving twice or out of order:
Each SyncEvent has a unique `eventId`. The server processes 
events sorted by lamportClock, so out-of-order events are 
handled correctly. Duplicate events are naturally idempotent 
for task updates (same clock = same result). For session 
rewards, the `rewardedSessions` set provides explicit 
deduplication.

## 3. Idempotency

### Backend
The server maintains a `rewardedSessions` set (persisted to 
db.json). Before awarding coins/streak for a SESSION_COMPLETED 
event, it checks if the sessionId is already in this set.
- If yes: skip silently, no double reward
- If no: add to set, award coins (+50), increment streak

This means even if the same session syncs from two devices, 
or the same sync request is retried, rewards are granted 
exactly once.

### n8n Workflow
The n8n workflow uses n8n's Static Data to maintain a Set of 
already-notified sessionIds. The Code node checks this before 
firing the HTTP notification. If the sessionId is already in 
the set, the IF node short-circuits and the notification is 
not sent. This ensures exactly-once notification delivery 
even if the webhook is called multiple times for the same 
session.

## 4. Tradeoff I Made

I chose **Lamport clocks over CRDTs**.

Lamport clocks are simpler to implement and reason about, 
but they have a limitation: if two devices make changes with 
the same clock value (e.g. both start at clock=0 offline and 
both increment to clock=1), the tiebreaker falls back to 
wall-clock `updatedAt` timestamp. Device clocks can disagree 
by seconds, so this tiebreaker is not perfectly reliable.

A proper CRDT (like a Last-Write-Wins Register with vector 
clocks) would handle this more robustly, but would require 
significantly more implementation complexity. For this 
take-home, Lamport clocks with a timestamp tiebreaker is a 
deliberate, simple design that works correctly in the vast 
majority of cases.

**Where it could still break:** Two devices both offline, 
both editing the same task at the exact same lamport clock 
value, with device clocks skewed — the wrong version could 
win. This is documented as a known limitation.

## 5. What I Left Out

- Task deletion (no tombstone/delete events)
- 3+ device sync (works but not explicitly tested)
- Efficient delta sync (currently sends all pending events, 
  not a diff)
- Crash recovery mid-session (timer state survives refresh 
  but not a full browser crash)
- Real WhatsApp notification (used mock HTTP sink instead)

## 6. What I'd Do Next

- Replace Lamport clocks with vector clocks for proper 
  multi-device causality tracking
- Add TASK_DELETED event with tombstone markers
- Implement efficient sync (send only events since last 
  sync timestamp)
- Add user-facing conflict resolution UI for ambiguous merges
- Replace JSON file storage with a proper database (PostgreSQL)