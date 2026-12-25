import { describe, expect, test } from 'bun:test';

import {
  createDownloadCoordinator,
  isWifiEligible,
  resolveModelPrefs,
  type ModelDevicePrefs,
} from '@/lib/paisa/ai/download';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('model download coordinator and device preferences', () => {
  test('concurrent auto and manual downloads during a slow network check create exactly one task', async () => {
    const net = deferred<{ isConnected: boolean | null; isWifi: boolean | null }>();
    let tasksCreated = 0;
    let state: 'not-downloaded' | 'downloading' | 'ready' = 'not-downloaded';
    const prefs: ModelDevicePrefs = { wifiOnly: true, disabled: false, readable: true };

    const coord = createDownloadCoordinator({
      isEngineAvailable: () => true,
      getState: () => state,
      getPrefs: () => prefs,
      setPrefs: async (patch) => {
        Object.assign(prefs, patch);
      },
      checkNetwork: () => net.promise,
      onWifiBlocked: () => {},
      runTask: async () => {
        tasksCreated += 1;
        state = 'downloading';
        state = 'ready';
      },
      deleteLocalFiles: async () => {},
    });

    const autoStart = coord.start({ wifiOnly: true, auto: true });
    const manualStart = coord.start({ wifiOnly: true, auto: false });
    net.resolve({ isConnected: true, isWifi: true });

    const [r1, r2] = await Promise.all([autoStart, manualStart]);
    expect(tasksCreated).toBe(1);
    expect([r1, r2].sort()).toEqual(['skipped', 'started']);
  });

  test('cancelling or deleting while network check is pending creates zero tasks and persists opt-out first', async () => {
    const net = deferred<{ isConnected: boolean | null; isWifi: boolean | null }>();
    let tasksCreated = 0;
    const order: string[] = [];
    const prefs: ModelDevicePrefs = { wifiOnly: true, disabled: false, readable: true };

    const coord = createDownloadCoordinator({
      isEngineAvailable: () => true,
      getState: () => 'not-downloaded',
      getPrefs: () => prefs,
      setPrefs: async (patch) => {
        order.push(`prefs:${JSON.stringify(patch)}`);
        Object.assign(prefs, patch);
      },
      checkNetwork: () => net.promise,
      onWifiBlocked: () => {},
      runTask: async () => {
        tasksCreated += 1;
      },
      deleteLocalFiles: async () => {
        order.push('delete');
      },
    });

    const autoStart = coord.start({ wifiOnly: true, auto: true });
    const removePromise = coord.removeModel();
    net.resolve({ isConnected: true, isWifi: true });

    await Promise.all([autoStart, removePromise]);
    expect(tasksCreated).toBe(0);
    expect(prefs.disabled).toBe(true);
    expect(order).toEqual(['prefs:{"disabled":true}', 'delete']);
  });

  test('cancelling while network check is pending creates zero tasks', async () => {
    const net = deferred<{ isConnected: boolean | null; isWifi: boolean | null }>();
    let tasksCreated = 0;
    const coord = createDownloadCoordinator({
      isEngineAvailable: () => true,
      getState: () => 'not-downloaded',
      getPrefs: () => ({ wifiOnly: true, disabled: false, readable: true }),
      setPrefs: async () => {},
      checkNetwork: () => net.promise,
      onWifiBlocked: () => {},
      runTask: async () => {
        tasksCreated += 1;
      },
      deleteLocalFiles: async () => {},
    });
    const p = coord.start({ wifiOnly: true, auto: true });
    coord.cancel();
    net.resolve({ isConnected: true, isWifi: true });
    await p;
    expect(tasksCreated).toBe(0);
  });

  test('unknown connectivity is ineligible for Wi-Fi-only downloads', () => {
    expect(isWifiEligible(true, { isConnected: null, isWifi: null })).toBe(false);
    expect(isWifiEligible(true, { isConnected: true, isWifi: false })).toBe(false);
    expect(isWifiEligible(true, { isConnected: false, isWifi: true })).toBe(false);
    expect(isWifiEligible(true, { isConnected: true, isWifi: true })).toBe(true);
    expect(isWifiEligible(false, { isConnected: null, isWifi: null })).toBe(true);
  });

  test('resolveModelPrefs migrates conservatively and suspends auto-download when unreadable', () => {
    expect(resolveModelPrefs({ kind: 'failed' })).toEqual({ wifiOnly: true, disabled: true, readable: false });
    expect(resolveModelPrefs({ kind: 'found', raw: '{corrupt' })).toEqual({ wifiOnly: true, disabled: true, readable: false });
    expect(resolveModelPrefs({ kind: 'missing' }, { wifiOnly: false, aiModelDisabled: true })).toEqual({ wifiOnly: false, disabled: true, readable: true });
    expect(resolveModelPrefs({ kind: 'missing' }, null)).toEqual({ wifiOnly: true, disabled: false, readable: true });
  });

  test('malformed field shapes in stored prefs suspend automatic downloads', () => {
    expect(resolveModelPrefs({ kind: 'found', raw: '{"wifiOnly":"yes","disabled":false}' })).toEqual({
      wifiOnly: true,
      disabled: true,
      readable: false,
    });
    expect(resolveModelPrefs({ kind: 'found', raw: '[]' })).toEqual({
      wifiOnly: true,
      disabled: true,
      readable: false,
    });
    expect(resolveModelPrefs({ kind: 'found', raw: '{"wifiOnly":true,"disabled":"no"}' })).toEqual({
      wifiOnly: true,
      disabled: true,
      readable: false,
    });
  });
});
