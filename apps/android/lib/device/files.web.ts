import { Crypto, Picker } from "./modules";

// Quick view: the file is downloaded by the browser instead of shared.
export const canExport = true;
export const canImport = Picker !== null;
export const canShareImage = false;

/** Quick view makes no copies for sharing. */
export function clearOutbox(): void {}

export function randomBytes(count: number): Uint8Array {
  if (!Crypto) throw new Error("Secure random numbers are not available");
  return Crypto.getRandomBytes(count);
}

export async function exportTextFile(name: string, text: string, mimeType: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function pickTextFile(): Promise<string | null> {
  if (!Picker) throw new Error("Choosing a file is not available");
  const result = await Picker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: false, multiple: false });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;
  return asset.file ? asset.file.text() : (await fetch(asset.uri)).text();
}

export async function shareImage(_name: string, _base64: string): Promise<void> {
  throw new Error("Sharing a picture is not available in Quick view");
}
