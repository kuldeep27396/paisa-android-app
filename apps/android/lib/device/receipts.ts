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

/** Removes photos no expense points at any more. */
export function cleanReceipts(keep: ReadonlySet<string>): void {
  try {
    for (const entry of folder().list()) {
      if (entry instanceof File && !keep.has(entry.name)) entry.delete();
    }
  } catch {
    // Cleaning up is best effort.
  }
}
