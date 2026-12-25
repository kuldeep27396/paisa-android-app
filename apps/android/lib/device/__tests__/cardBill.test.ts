import { describe, expect, mock, test } from "bun:test";

mock.module("react-native", () => ({
  Platform: { OS: "android" },
  TurboModuleRegistry: { get: () => null },
}));

mock.module("expo", () => ({
  requireOptionalNativeModule: () => null,
}));

mock.module("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
  },
}));

mock.module("expo-file-system", () => ({
  Directory: class {},
  File: class {
    exists = false;
    delete() {}
  },
  Paths: { cache: "file:///cache" },
}));

const { mapPdfNativeError, readStatementPdfLocally, sweepStatementPdfCache } = await import("../cardBill");

describe("cardBill device adapter", () => {
  test("maps native error codes cleanly", () => {
    expect(mapPdfNativeError({ code: "PASSWORD_REQUIRED" })).toBe("password-required");
    expect(mapPdfNativeError({ code: "WRONG_PASSWORD" })).toBe("wrong-password");
    expect(mapPdfNativeError({ code: "TOO_LARGE" })).toBe("too-large");
    expect(mapPdfNativeError({ code: "NO_TEXT" })).toBe("no-text");
    expect(mapPdfNativeError({ code: "CORRUPT" })).toBe("corrupt");
    expect(mapPdfNativeError(new Error("boom"))).toBe("failed");
  });

  test("returns unavailable cleanly on shells without the native PDF module", async () => {
    const res = await readStatementPdfLocally("file:///cache/statement.pdf", null, null);
    expect(res).toEqual({ ok: false, reason: "unavailable" });
  });

  test("returns extracted pages or typed wrong-password failure from native module", async () => {
    const fakeModule = {
      isSupported: true,
      extractPages: async (_uri: string, password: string | null) => {
        if (!password) throw Object.assign(new Error("locked"), { code: "PASSWORD_REQUIRED" });
        if (password !== "ok") throw Object.assign(new Error("bad"), { code: "WRONG_PASSWORD" });
        return ["Total Amount Due: ₹1,200.00"];
      },
    };
    expect(await readStatementPdfLocally("file:///cache/s.pdf", null, fakeModule)).toEqual({
      ok: false,
      reason: "password-required",
    });
    expect(await readStatementPdfLocally("file:///cache/s.pdf", "bad", fakeModule)).toEqual({
      ok: false,
      reason: "wrong-password",
    });
    expect(await readStatementPdfLocally("file:///cache/s.pdf", "ok", fakeModule)).toEqual({
      ok: true,
      pages: ["Total Amount Due: ₹1,200.00"],
    });
  });

  test("sweeps orphaned cached statement PDFs left behind after a crash", async () => {
    const deleted: string[] = [];
    let subdirCleared = false;
    let registryCleared = false;
    const removed = await sweepStatementPdfCache({
      readTracked: async () => ["file:///cache/DocumentPicker/abc.pdf", "file:///cache/statement-pdfs/old.pdf"],
      clearTracked: async () => {
        registryCleared = true;
      },
      deleteFile: (uri) => deleted.push(uri),
      clearSubdir: () => {
        subdirCleared = true;
      },
    });
    expect(removed).toBe(2);
    expect(deleted).toEqual(["file:///cache/DocumentPicker/abc.pdf", "file:///cache/statement-pdfs/old.pdf"]);
    expect(subdirCleared).toBe(true);
    expect(registryCleared).toBe(true);
  });
});
