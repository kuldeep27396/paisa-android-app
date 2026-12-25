import { TextExtractor } from "./modules";

/** True when this build of the app includes on-device text recognition (ML Kit on Android). */
export const ocrAvailable: boolean = Boolean(TextExtractor && TextExtractor.isSupported);

/**
 * Extracts printed text from a local image URI entirely on the device.
 * Returns null when OCR is unavailable in this shell or fails to read the image.
 */
export async function recognizeText(imageUri: string): Promise<string | null> {
  if (!ocrAvailable || !TextExtractor) return null;
  try {
    const lines = await TextExtractor.extractTextFromImage(imageUri);
    const joined = lines.map((line) => line.trim()).filter(Boolean).join("\n");
    return joined || null;
  } catch {
    return null;
  }
}
