// Quick view has no private photo storage: bill photos are a phone feature.
export const receiptsAvailable = false;

export type ReceiptPick = { name: string } | { problem: "cancelled" | "denied" | "failed" };

export async function addReceipt(_from: "camera" | "library"): Promise<ReceiptPick> {
  return { problem: "failed" };
}

export function receiptUri(_name: string): string | null {
  return null;
}

export function cleanReceipts(_keep: ReadonlySet<string>): void {}
