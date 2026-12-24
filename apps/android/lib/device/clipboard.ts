import { Clipboard } from "./modules";

/** False in a build of the app from before copying was added. */
export const canCopy = Clipboard !== null;

export async function copyText(text: string): Promise<boolean> {
  if (!Clipboard) return false;
  try {
    return await Clipboard.setStringAsync(text);
  } catch {
    return false;
  }
}
