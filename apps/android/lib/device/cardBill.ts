import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";

import { PdfReader, Picker, type PdfReaderNativeModule } from "./modules";

/**
 * Local-only PDF statement reader adapter.
 *
 * Credit card PDFs, passwords and extracted text must NEVER leave the phone.
 * Loaded optionally so older installed shells and web keep working with manual entry.
 */
export const pdfReaderAvailable: boolean = Boolean(PdfReader && PdfReader.isSupported && Picker);

export const STATEMENT_PDF_DIR = "statement-pdfs";
const TEMP_PDF_REGISTRY_KEY = "paisa.device.tempStatementPdfs.v1";

export type PdfFailureReason =
  | "unavailable"
  | "password-required"
  | "wrong-password"
  | "too-large"
  | "no-text"
  | "corrupt"
  | "cancelled"
  | "failed";

export type PdfReadResult = { ok: true; pages: string[] } | { ok: false; reason: PdfFailureReason };
export type PdfPickResult = { ok: true; uri: string; name: string } | { ok: false; reason: "unavailable" | "cancelled" | "failed" };

export function mapPdfNativeError(error: unknown): PdfFailureReason {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
  switch (code) {
    case "PASSWORD_REQUIRED":
      return "password-required";
    case "WRONG_PASSWORD":
      return "wrong-password";
    case "TOO_LARGE":
      return "too-large";
    case "NO_TEXT":
      return "no-text";
    case "CORRUPT":
      return "corrupt";
    default:
      return "failed";
  }
}

async function readTrackedUris(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(TEMP_PDF_REGISTRY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string" && v.length > 0) : [];
  } catch {
    return [];
  }
}

async function writeTrackedUris(uris: string[]): Promise<void> {
  try {
    if (uris.length === 0) await AsyncStorage.removeItem(TEMP_PDF_REGISTRY_KEY);
    else await AsyncStorage.setItem(TEMP_PDF_REGISTRY_KEY, JSON.stringify([...new Set(uris)]));
  } catch {
    // Best-effort tracking only; never block picking or cleanup.
  }
}

async function trackTempPdf(uri: string): Promise<void> {
  const current = await readTrackedUris();
  await writeTrackedUris([...current, uri]);
}

function safeDeleteUri(uri: string): void {
  if (!uri || !uri.startsWith("file://")) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Best-effort removal; startup sweep retries on next launch.
  }
}

export async function discardTempStatementPdf(uri: string | null): Promise<void> {
  if (!uri) return;
  safeDeleteUri(uri);
  const remaining = (await readTrackedUris()).filter((item) => item !== uri);
  await writeTrackedUris(remaining);
}

/**
 * Deletes any copied statement PDFs left behind after a crash, OS kill, sign-out, or book switch.
 * Never touches user documents, receipts, or backups.
 */
export async function sweepStatementPdfCache(deps?: {
  readTracked?: () => Promise<string[]>;
  clearTracked?: () => Promise<void>;
  deleteFile?: (uri: string) => void;
  clearSubdir?: () => void;
}): Promise<number> {
  const readTracked = deps?.readTracked ?? readTrackedUris;
  const clearTracked = deps?.clearTracked ?? (() => writeTrackedUris([]));
  const deleteFile = deps?.deleteFile ?? safeDeleteUri;
  const clearSubdir = deps?.clearSubdir ?? (() => {
    try {
      const dir = new Directory(Paths.cache, STATEMENT_PDF_DIR);
      if (dir.exists) dir.delete();
    } catch {
      // Ignore busy/missing cache folder.
    }
  });

  const uris = await readTracked();
  for (const uri of uris) deleteFile(uri);
  clearSubdir();
  await clearTracked();
  return uris.length;
}

/** Picks a PDF locally and records its cache copy URI for guaranteed cleanup on completion or crash recovery. */
export async function pickStatementPdf(): Promise<PdfPickResult> {
  if (!pdfReaderAvailable || !Picker) return { ok: false, reason: "unavailable" };
  try {
    const result = await Picker.getDocumentAsync({
      type: "application/pdf",
      copyToCacheDirectory: true,
      multiple: false,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return { ok: false, reason: "cancelled" };
    if (asset.uri.startsWith("file://")) await trackTempPdf(asset.uri);
    return { ok: true, uri: asset.uri, name: asset.name ?? "statement.pdf" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

export async function readStatementPdfLocally(
  uri: string,
  password: string | null,
  nativeModule: PdfReaderNativeModule | null = PdfReader,
): Promise<PdfReadResult> {
  if (!nativeModule || !nativeModule.isSupported) {
    return { ok: false, reason: "unavailable" };
  }
  try {
    const pages = await nativeModule.extractPages(uri, password);
    if (!Array.isArray(pages) || pages.every((p) => typeof p !== "string" || !p.trim())) {
      return { ok: false, reason: "no-text" };
    }
    return { ok: true, pages };
  } catch (error) {
    return { ok: false, reason: mapPdfNativeError(error) };
  }
}
