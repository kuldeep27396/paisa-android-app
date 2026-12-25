import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

import {
  createDownloadCoordinator,
  DEFAULT_MODEL_PREFS,
  resolveModelPrefs,
  type ModelDevicePrefs,
  type NetworkCheck,
} from "@/lib/paisa/ai/download";
import type { Generate, GenerateOptions } from "@/lib/paisa/ai/guard";
import { AI_MODEL, isValidModelFile } from "@/lib/paisa/ai/models";

import { Llama, Network } from "./modules";

export type ModelStatus =
  | { state: "checking" }
  | { state: "not-downloaded" }
  | { state: "downloading"; bytesWritten: number; bytesTotal: number }
  | { state: "ready" }
  | { state: "failed"; message: string };

/** False when this build of the app has no engine to run a model with. */
export const engineAvailable = Llama !== null;

const MODEL_PREFS_KEY = "paisa.device.modelPrefs.v1";

const folder = () => new Directory(Paths.document, "models");
const modelFile = () => new File(folder(), AI_MODEL.fileName);
const partFile = () => new File(folder(), `${AI_MODEL.fileName}.part`);

let status: ModelStatus = { state: "checking" };
let prefs: ModelDevicePrefs = { ...DEFAULT_MODEL_PREFS };
let prefsHydrated = false;
const listeners = new Set<() => void>();
const set = (next: ModelStatus) => {
  status = next;
  for (const listener of listeners) listener();
};
const setPrefsState = (next: ModelDevicePrefs) => {
  prefs = next;
  for (const listener of listeners) listener();
};

let started = false;
/** Looks for a model already on the phone. Safe to call often. */
export function initModel(): void {
  if (started) return;
  started = true;
  try {
    const file = modelFile();
    set(file.exists && file.size === AI_MODEL.sizeBytes ? { state: "ready" } : { state: "not-downloaded" });
  } catch {
    set({ state: "not-downloaded" });
  }
}

/** Loads device-wide model preferences once, migrating conservatively from an existing book setting. */
export async function hydrateModelPrefs(legacyBook?: { wifiOnly?: boolean; aiModelDisabled?: boolean } | null): Promise<ModelDevicePrefs> {
  if (prefsHydrated) return prefs;
  try {
    const raw = await AsyncStorage.getItem(MODEL_PREFS_KEY);
    const resolved = resolveModelPrefs(
      raw === null ? { kind: "missing" } : { kind: "found", raw },
      legacyBook,
    );
    setPrefsState(resolved);
    if (raw === null) {
      await AsyncStorage.setItem(MODEL_PREFS_KEY, JSON.stringify({ wifiOnly: resolved.wifiOnly, disabled: resolved.disabled })).catch(() => {});
    }
  } catch {
    setPrefsState(resolveModelPrefs({ kind: "failed" }));
  }
  prefsHydrated = true;
  return prefs;
}

export async function updateModelPrefs(patch: Partial<Pick<ModelDevicePrefs, "wifiOnly" | "disabled">>): Promise<void> {
  const next: ModelDevicePrefs = {
    wifiOnly: patch.wifiOnly ?? prefs.wifiOnly,
    disabled: patch.disabled ?? prefs.disabled,
    readable: true,
  };
  setPrefsState(next);
  try {
    await AsyncStorage.setItem(MODEL_PREFS_KEY, JSON.stringify({ wifiOnly: next.wifiOnly, disabled: next.disabled }));
  } catch {
    // Keep the in-memory preference for this session.
  }
}

export function getModelPrefs(): ModelDevicePrefs {
  return prefs;
}

export function useModelPrefs(): ModelDevicePrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => prefs,
    () => prefs,
  );
}

export function useModelStatus(): ModelStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      initModel();
      return () => {
        listeners.delete(listener);
      };
    },
    () => status,
    () => status,
  );
}

async function readNetwork(): Promise<NetworkCheck> {
  if (!Network) return { isConnected: null, isWifi: null };
  try {
    const state = await Network.getNetworkStateAsync();
    const isConnected = typeof state.isConnected === "boolean" ? state.isConnected : null;
    const isWifi = state.type === undefined ? null : state.type === Network.NetworkStateType.WIFI;
    return { isConnected, isWifi };
  } catch {
    return { isConnected: null, isWifi: null };
  }
}

type Context = Awaited<ReturnType<NonNullable<typeof Llama>["initLlama"]>>;
let context: Context | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function release(): Promise<void> {
  const current = context;
  context = null;
  if (current) await current.release().catch(() => {});
}

const coordinator = createDownloadCoordinator({
  isEngineAvailable: () => engineAvailable,
  getState: () => status.state,
  getPrefs: () => prefs,
  setPrefs: updateModelPrefs,
  checkNetwork: readNetwork,
  onWifiBlocked: (auto) => {
    if (!auto) {
      set({ state: "failed", message: "You're not on Wi-Fi. Connect to Wi-Fi, or turn off \"Wi-Fi only\" to use mobile data." });
    }
  },
  runTask: async (isCancelled) => {
    set({ state: "downloading", bytesWritten: 0, bytesTotal: AI_MODEL.sizeBytes });
    const part = partFile();
    try {
      if (!folder().exists) folder().create({ intermediates: true, idempotent: true });
      if (part.exists) part.delete();
      const download = File.createDownloadTask(AI_MODEL.url, part, {
        onProgress: ({ bytesWritten }) => {
          if (status.state === "downloading") set({ state: "downloading", bytesWritten, bytesTotal: AI_MODEL.sizeBytes });
        },
      });
      coordinator.registerCancel(() => download.cancel());
      await download.downloadAsync();
      if (isCancelled()) throw new Error("cancelled");
      const handle = part.open();
      let firstBytes: Uint8Array;
      try {
        firstBytes = await handle.readBytes(4);
      } finally {
        handle.close();
      }
      if (!isValidModelFile(part.size, firstBytes)) {
        part.delete();
        set({ state: "failed", message: "The download did not arrive whole, so it was removed. Try again." });
        return;
      }
      const final = modelFile();
      if (final.exists) final.delete();
      part.rename(AI_MODEL.fileName);
      set({ state: "ready" });
    } catch {
      try {
        if (part.exists) part.delete();
      } catch {
        // Nothing to clean up.
      }
      set(isCancelled() ? { state: "not-downloaded" } : { state: "failed", message: "The download stopped. Check your connection and try again." });
    }
  },
  deleteLocalFiles: async () => {
    await release();
    try {
      const file = modelFile();
      if (file.exists) file.delete();
    } catch {
      // Already gone.
    }
    try {
      const part = partFile();
      if (part.exists) part.delete();
    } catch {
      // Already gone.
    }
    set({ state: "not-downloaded" });
  },
});

/** Single entry point for background downloads: honors device opt-out, Wi-Fi-only, and unknown connectivity. */
export async function autoDownloadModel(options?: { wifiOnly?: boolean; disabled?: boolean }): Promise<void> {
  initModel();
  if (options?.disabled) return;
  await coordinator.start({ wifiOnly: options?.wifiOnly ?? prefs.wifiOnly, auto: true });
}

/** Explicit user-initiated download: clears opt-out and surfaces Wi-Fi errors directly. */
export async function downloadModel(options: { wifiOnly: boolean }): Promise<void> {
  initModel();
  await coordinator.start({ wifiOnly: options.wifiOnly, auto: false });
}

export function cancelDownload(): void {
  coordinator.cancel();
}

export async function deleteModel(): Promise<void> {
  await coordinator.removeModel();
}

/** Subscribes to Wi-Fi reconnection and foreground return to retry eligible auto-downloads. */
export function startModelAutoRetry(legacyBook?: { wifiOnly?: boolean; aiModelDisabled?: boolean } | null): () => void {
  let active = true;
  const attempt = () => {
    if (!active) return;
    initModel();
    if (!prefs.readable || prefs.disabled || status.state === "ready" || status.state === "downloading") return;
    void autoDownloadModel({ wifiOnly: prefs.wifiOnly });
  };
  void hydrateModelPrefs(legacyBook).then(attempt);
  const appSub = AppState.addEventListener("change", (next) => {
    if (next === "active") attempt();
  });
  const wifiType = Network?.NetworkStateType.WIFI;
  const netSub =
    Network && typeof Network.addNetworkStateListener === "function"
      ? Network.addNetworkStateListener((state) => {
          if (state.isConnected && state.type === wifiType) attempt();
        })
      : null;
  return () => {
    active = false;
    appSub.remove();
    netSub?.remove();
  };
}

// The model takes most of a gigabyte of memory, so it is let go whenever the app leaves the screen.
AppState.addEventListener("change", (next) => {
  if (next === "background") queue = queue.then(release, release);
});

async function run(options: GenerateOptions): Promise<string> {
  if (!Llama) throw new Error("No engine");
  context ??= await Llama.initLlama({ model: modelFile().uri, n_ctx: 1024, n_threads: 4, n_gpu_layers: 0, use_mmap: true });
  const result = await context.completion({
    messages: [
      { role: "system", content: options.system },
      { role: "user", content: options.user },
    ],
    n_predict: options.maxTokens,
    temperature: 0,
    grammar: options.grammar,
    chat_template_kwargs: { enable_thinking: false },
  });
  return result.text;
}

const withTimeout = <T,>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

/** Runs the model on this phone, one request at a time. Null when there is no model to run. */
export function modelGenerate(current: ModelStatus): Generate | null {
  if (!Llama || current.state !== "ready") return null;
  return (options) => {
    const next = queue.then(() => run(options), () => run(options));
    queue = next.catch(() => {});
    return withTimeout(next, 30_000);
  };
}
