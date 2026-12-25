/** Pure rules and single-entry coordinator for on-device model download eligibility and device preferences. */

export interface ModelDevicePrefs {
  wifiOnly: boolean;
  disabled: boolean;
  /** False when stored device preferences threw on read or were corrupted; suspends automatic downloads. */
  readable: boolean;
}

export const DEFAULT_MODEL_PREFS: ModelDevicePrefs = {
  wifiOnly: true,
  disabled: false,
  readable: true,
};

/**
 * Resolves device-wide model preferences from storage, migrating conservatively from legacy book
 * settings when missing. Unreadable preferences suspend automatic downloads.
 */
export function resolveModelPrefs(
  deviceRead: { kind: "missing" } | { kind: "failed" } | { kind: "found"; raw: string },
  legacyBook?: { wifiOnly?: boolean; aiModelDisabled?: boolean } | null,
): ModelDevicePrefs {
  if (deviceRead.kind === "failed") {
    return { wifiOnly: true, disabled: true, readable: false };
  }
  if (deviceRead.kind === "found") {
    try {
      const parsed = JSON.parse(deviceRead.raw) as Record<string, unknown>;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        typeof parsed.wifiOnly !== "boolean" ||
        typeof parsed.disabled !== "boolean"
      ) {
        return { wifiOnly: true, disabled: true, readable: false };
      }
      return {
        wifiOnly: parsed.wifiOnly,
        disabled: parsed.disabled,
        readable: true,
      };
    } catch {
      return { wifiOnly: true, disabled: true, readable: false };
    }
  }
  return {
    wifiOnly: typeof legacyBook?.wifiOnly === "boolean" ? legacyBook.wifiOnly : true,
    disabled: legacyBook?.aiModelDisabled === true,
    readable: true,
  };
}

export interface NetworkCheck {
  /** True only when definitely connected; null/undefined means unknown. */
  isConnected: boolean | null;
  /** True only when definitely on Wi-Fi; null/undefined means unknown. */
  isWifi: boolean | null;
}

export function isWifiEligible(wifiOnly: boolean, network: NetworkCheck): boolean {
  if (!wifiOnly) return true;
  return network.isConnected === true && network.isWifi === true;
}

export interface DownloadEligibilityInput {
  engineAvailable: boolean;
  auto: boolean;
  state: "checking" | "not-downloaded" | "downloading" | "ready" | "failed";
  wifiOnly: boolean;
  disabled: boolean;
  prefsReadable: boolean;
  inFlight: boolean;
}

export function canStartBeforeNetwork(input: DownloadEligibilityInput): boolean {
  if (!input.engineAvailable || input.inFlight) return false;
  if (input.state === "downloading" || input.state === "ready") return false;
  if (input.auto && (input.disabled || !input.prefsReadable)) return false;
  return true;
}

export interface DownloadCoordinatorDeps {
  isEngineAvailable: () => boolean;
  getState: () => "checking" | "not-downloaded" | "downloading" | "ready" | "failed";
  getPrefs: () => ModelDevicePrefs;
  setPrefs: (patch: Partial<Pick<ModelDevicePrefs, "wifiOnly" | "disabled">>) => Promise<void>;
  checkNetwork: () => Promise<NetworkCheck>;
  runTask: (isCancelled: () => boolean) => Promise<void>;
  onWifiBlocked: (auto: boolean) => void;
  deleteLocalFiles: () => Promise<void>;
}

/**
 * Single download entry point with synchronous reservation before the first await.
 * Prevents duplicate tasks when auto and manual starts overlap, and honors cancel/delete while
 * awaiting network state checks.
 */
export function createDownloadCoordinator(deps: DownloadCoordinatorDeps) {
  let inFlight = false;
  let cancelled = false;
  let deleted = false;
  let activeCancel: (() => void) | null = null;

  async function start(options: { wifiOnly: boolean; auto: boolean }): Promise<"started" | "skipped"> {
    const prefs = deps.getPrefs();
    if (!canStartBeforeNetwork({
      engineAvailable: deps.isEngineAvailable(),
      auto: options.auto,
      state: deps.getState(),
      wifiOnly: options.wifiOnly,
      disabled: prefs.disabled,
      prefsReadable: prefs.readable,
      inFlight,
    })) {
      return "skipped";
    }
    // Reserve synchronously before the first await so concurrent auto + manual calls never spawn two tasks.
    inFlight = true;
    cancelled = false;
    deleted = false;
    try {
      if (!options.auto && prefs.disabled) {
        await deps.setPrefs({ disabled: false });
      }
      if (cancelled || deleted) return "skipped";
      if (options.wifiOnly) {
        const net = await deps.checkNetwork();
        if (cancelled || deleted) return "skipped";
        if (!isWifiEligible(true, net)) {
          deps.onWifiBlocked(options.auto);
          return "skipped";
        }
      }
      // Recheck state and opt-out immediately before creating the file download task.
      const latestPrefs = deps.getPrefs();
      if (cancelled || deleted || deps.getState() === "ready") return "skipped";
      if (options.auto && (latestPrefs.disabled || !latestPrefs.readable)) return "skipped";

      await deps.runTask(() => cancelled || deleted);
      return "started";
    } finally {
      activeCancel = null;
      inFlight = false;
    }
  }

  function registerCancel(fn: () => void): void {
    activeCancel = fn;
  }

  function cancel(): void {
    cancelled = true;
    activeCancel?.();
  }

  async function removeModel(): Promise<void> {
    deleted = true;
    cancelled = true;
    activeCancel?.();
    // Persist opt-out BEFORE deleting the file so a crash or restart never triggers a silent re-download.
    await deps.setPrefs({ disabled: true });
    await deps.deleteLocalFiles();
  }

  return {
    start,
    cancel,
    removeModel,
    registerCancel,
    get inFlight() {
      return inFlight;
    },
  };
}
