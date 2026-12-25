/** Web preview fallback: automated local PDF decryption is Android-only. */
export const pdfReaderAvailable = false;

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

export async function discardTempStatementPdf(_uri: string | null): Promise<void> {}
export async function sweepStatementPdfCache(): Promise<number> {
  return 0;
}
export async function pickStatementPdf(): Promise<PdfPickResult> {
  return { ok: false, reason: "unavailable" };
}
export async function readStatementPdfLocally(_uri: string, _password: string | null): Promise<PdfReadResult> {
  return { ok: false, reason: "unavailable" };
}
