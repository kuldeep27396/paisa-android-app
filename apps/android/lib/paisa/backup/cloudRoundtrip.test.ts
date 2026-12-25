import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { BackupError, isLockedBackup, readBackup } from "./backup";

const FIXTURE_PATH = resolve(import.meta.dir, "../../../../backend/tests/fixtures/locked-backup.json");

describe("cloud backup AES-256-GCM cross-runtime fixture", () => {
  test("decrypts cleanly with matching passphrase, excludes card bill reviews, and refuses wrong passphrase", async () => {
    const raw = readFileSync(FIXTURE_PATH, "utf8");
    expect(isLockedBackup(raw)).toBe(true);

    await expect(readBackup(raw, "wrong-passphrase")).rejects.toThrow(BackupError);

    const restored = await readBackup(raw, "paisa-rehearsal-2026");
    expect(restored.settings.name).toBe("Rehearsal User");
    expect(restored.cardBillReviews).toBeUndefined();
    expect((restored.settings as Record<string, unknown>).cardBillSyncEnabled).toBeUndefined();
  });
});
