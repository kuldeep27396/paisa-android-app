/**
 * Local-only PDF statement reader adapter.
 *
 * Credit card PDFs, passwords and extracted text must NEVER leave the phone.
 * Until a native offline PDF decryption module is bundled in the Android shell,
 * this reports unavailable cleanly so manual entry of summary figures stays usable.
 */
export const pdfReaderAvailable = false;

export type PdfReadResult =
  | { ok: true; pages: string[] }
  | { ok: false; reason: "unavailable" | "password-required" | "wrong-password" | "cancelled" | "failed" };

export async function readStatementPdfLocally(_uri: string, _password: string | null): Promise<PdfReadResult> {
  if (!pdfReaderAvailable) {
    return { ok: false, reason: "unavailable" };
  }
  return { ok: false, reason: "failed" };
}
