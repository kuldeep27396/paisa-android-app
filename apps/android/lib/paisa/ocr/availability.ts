/** Pure availability and explicit-consent rules for reading bills and payment screenshots. */

export function canReadImages(localAvailable: boolean, serverCapability: boolean | null): boolean {
  return localAvailable || serverCapability === true;
}

export function mayUploadImage(serverCapability: boolean | null, consentForThisImage: boolean): boolean {
  return serverCapability === true && consentForThisImage;
}

export type ImageReadDecision = "use-local" | "ask-upload" | "upload" | "failed";

/**
 * Decides what to do after trying local OCR (or when local OCR is unavailable).
 * Never returns "upload" without explicit per-image consent and serverCapability === true.
 */
export function decideImageRead(input: {
  localFoundValue: boolean;
  serverCapability: boolean | null;
  consentForThisImage: boolean;
}): ImageReadDecision {
  if (input.localFoundValue) return "use-local";
  if (mayUploadImage(input.serverCapability, input.consentForThisImage)) return "upload";
  if (input.serverCapability === true) return "ask-upload";
  return "failed";
}
