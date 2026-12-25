import { Directory, File, Paths } from "expo-file-system";

import { uuid } from "@/lib/paisa/utils/ids";

import { ImagePicker } from "./modules";

/** False in a build of the app that cannot take or choose photos. */
export const receiptsAvailable = ImagePicker !== null;

function folder(): Directory {
  const dir = new Directory(Paths.document, "receipts");
  if (!dir.exists) dir.create();
  return dir;
}

export type ReceiptPick = { name: string } | { problem: "cancelled" | "denied" | "failed" };

/** Takes or chooses a photo of a bill and keeps a copy in the app's private storage. Returns the copy's file name. */
export async function addReceipt(from: "camera" | "library"): Promise<ReceiptPick> {
  if (!ImagePicker) return { problem: "failed" };
  try {
    if (from === "camera") {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) return { problem: "denied" };
    }
    const options = { mediaTypes: ["images" as const], quality: 0.6, allowsMultipleSelection: false };
    const result = from === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return { problem: "cancelled" };
    const name = `${uuid()}.jpg`;
    new File(asset.uri).copy(new File(folder(), name));
    return { name };
  } catch {
    return { problem: "failed" };
  }
}

/** Where the photo is on this phone, or null when it is not here (a backup restored on another phone). */
export function receiptUri(name: string): string | null {
  try {
    const file = new File(folder(), name);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/** Deletes one explicit receipt or temporary screenshot file by name. Never touches any other file. */
export function removeReceiptFile(name: string): void {
  if (!name || name.includes("/") || name.includes("\\")) return;
  try {
    const file = new File(folder(), name);
    if (file.exists) file.delete();
  } catch {
    // Best effort; leaving a file is safer than deleting the wrong one.
  }
}

/** Deletes only the explicit filenames proven unreferenced by every surviving book. */
export function removeReceiptFiles(names: readonly string[]): void {
  for (const name of names) removeReceiptFile(name);
}
