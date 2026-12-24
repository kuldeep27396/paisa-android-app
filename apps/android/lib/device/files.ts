import { Directory, File, Paths } from "expo-file-system";

import { fromBase64 } from "@/lib/paisa/backup/bytes";

import { Crypto, Picker, Sharing } from "./modules";

/** False when this build of the app cannot hand a file to another app. */
export const canExport = Sharing !== null && Crypto !== null;
export const canImport = Picker !== null;
export const canShareImage = Sharing !== null;

export function randomBytes(count: number): Uint8Array {
  if (!Crypto) throw new Error("Secure random numbers are not available");
  return Crypto.getRandomBytes(count);
}

function outbox(): Directory {
  return new Directory(Paths.cache, "outbox");
}

/**
 * Removes the copies made for sharing. The share sheet reports back as soon as an app is picked, before that app has
 * read the file, so a copy is removed on the next share or the next time Paisa opens, never right after sharing.
 */
export function clearOutbox(): void {
  try {
    const dir = outbox();
    if (dir.exists) dir.delete();
  } catch {
    // Nothing to remove, or the folder is busy: the next call tries again.
  }
}

function outboxFile(name: string): File {
  clearOutbox();
  outbox().create({ intermediates: true, idempotent: true });
  const file = new File(outbox(), name);
  file.create();
  return file;
}

/** Opens Android's share sheet with the file. */
export async function exportTextFile(name: string, text: string, mimeType: string): Promise<void> {
  if (!Sharing) throw new Error("Sharing is not available");
  const file = outboxFile(name);
  await file.write(text);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
}

/** Lets the person choose a file and returns its text, or null when they back out. */
export async function pickTextFile(): Promise<string | null> {
  if (!Picker) throw new Error("Choosing a file is not available");
  const result = await Picker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true, multiple: false });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;
  const file = new File(asset.uri);
  try {
    return await file.text();
  } finally {
    if (file.exists) file.delete();
  }
}

/** Shares a PNG given as base64 (a QR code). */
export async function shareImage(name: string, base64: string): Promise<void> {
  if (!Sharing) throw new Error("Sharing is not available");
  const file = outboxFile(name);
  await file.write(fromBase64(base64));
  await Sharing.shareAsync(file.uri, { mimeType: "image/png", dialogTitle: name });
}
