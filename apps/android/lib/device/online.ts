import { useSyncExternalStore } from "react";

import { Network } from "./modules";

// Whether the phone has a connection. Without the network module (an older build) it is assumed to have one.
let online = true;
const listeners = new Set<() => void>();
const set = (next: boolean) => {
  if (next === online) return;
  online = next;
  for (const listener of listeners) listener();
};

if (Network) {
  Network.getNetworkStateAsync().then((state) => set(state.isInternetReachable ?? state.isConnected ?? true)).catch(() => {});
  Network.addNetworkStateListener((state) => set(state.isInternetReachable ?? state.isConnected ?? true));
}

export const isOnline = (): boolean => online;
export function subscribeOnline(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isOnline, isOnline);
}
