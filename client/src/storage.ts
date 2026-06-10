import { ClientState, SyncEvent } from './types';

const getStorageKey = (clientId: string) => `${clientId}_state`;

export async function loadState(clientId: string): Promise<ClientState | null> {
  try {
    const data = localStorage.getItem(getStorageKey(clientId));
    if (!data) return null;
    return JSON.parse(data) as ClientState;
  } catch (error) {
    console.error(`Error loading state for client ${clientId}:`, error);
    return null;
  }
}

export async function saveState(clientId: string, state: ClientState): Promise<void> {
  try {
    localStorage.setItem(getStorageKey(clientId), JSON.stringify(state));
  } catch (error) {
    console.error(`Error saving state for client ${clientId}:`, error);
  }
}

export async function addPendingEvent(clientId: string, event: SyncEvent): Promise<ClientState> {
  const state = await loadState(clientId);
  if (!state) throw new Error(`State not initialized for client ${clientId}`);
  const updatedState: ClientState = {
    ...state,
    pendingEvents: [...state.pendingEvents, event],
  };
  await saveState(clientId, updatedState);
  return updatedState;
}

export async function clearSyncedEvents(clientId: string, syncedEventIds: string[]): Promise<ClientState> {
  const state = await loadState(clientId);
  if (!state) throw new Error(`State not initialized for client ${clientId}`);
  const updatedState: ClientState = {
    ...state,
    pendingEvents: state.pendingEvents.filter(e => !syncedEventIds.includes(e.eventId)),
  };
  await saveState(clientId, updatedState);
  return updatedState;
}
