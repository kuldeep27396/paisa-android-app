import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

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

const folder = () => new Directory(Paths.document, "models");
const modelFile = () => new File(folder(), AI_MODEL.fileName);
const partFile = () => new File(folder(), `${AI_MODEL.fileName}.part`);

let status: ModelStatus = { state: "checking" };
const listeners = new Set<() => void>();
const set = (next: ModelStatus) => {
  status = next;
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

/** Starts a background download when the model is missing and nothing is already downloading.
 * Respects opt-out (`disabled`) and never blocks the UI or flashes a Wi-Fi error on launch. */
export async function autoDownloadModel(options: { wifiOnly: boolean; disabled?: boolean }): Promise<void> {
  if (!engineAvailable || options.disabled) return;
  initModel();
  if (status.state !== "not-downloaded") return;
  if (options.wifiOnly) {
    const network = Network ? await Network.getNetworkStateAsync().catch(() => null) : null;
    if (!network || network.type !== Network?.NetworkStateType.WIFI) return;
  }
  await downloadModel({ wifiOnly: options.wifiOnly });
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

let task: { cancel(): void } | null = null;
let cancelled = false;

/** The one network request the app ever makes: fetching the model file. */
export async function downloadModel(options: { wifiOnly: boolean }): Promise<void> {
  if (status.state === "downloading") return;
  if (options.wifiOnly) {
    const network = Network ? await Network.getNetworkStateAsync().catch(() => null) : null;
    if (network && network.type !== Network?.NetworkStateType.WIFI) {
      set({ state: "failed", message: "You're not on Wi-Fi. Connect to Wi-Fi, or turn off \"Wi-Fi only\" to use mobile data." });
      return;
    }
  }
  cancelled = false;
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
    task = download;
    await download.downloadAsync();
    task = null;
    if (cancelled) throw new Error("cancelled");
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
    task = null;
    try {
      if (part.exists) part.delete();
    } catch {
      // Nothing to clean up.
    }
    set(cancelled ? { state: "not-downloaded" } : { state: "failed", message: "The download stopped. Check your connection and try again." });
  }
}

export function cancelDownload(): void {
  cancelled = true;
  task?.cancel();
}

type Context = Awaited<ReturnType<NonNullable<typeof Llama>["initLlama"]>>;
let context: Context | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function release(): Promise<void> {
  const current = context;
  context = null;
  if (current) await current.release().catch(() => {});
}

export async function deleteModel(): Promise<void> {
  await release();
  try {
    const file = modelFile();
    if (file.exists) file.delete();
  } catch {
    // Already gone.
  }
  set({ state: "not-downloaded" });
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
