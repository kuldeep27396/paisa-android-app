/**
 * Tracks multi-draft voice edits across navigation to `/expense/edit` and back.
 * Kept in memory so saving one card removes only that card without losing sibling drafts,
 * and pressing Back without saving keeps every draft intact.
 */
const savedDraftKeys = new Set<string>();

export function makeVoiceDraftKey(session: number, index: number): string {
  return `${session}:${index}`;
}

export function markVoiceDraftSaved(key: string | undefined): void {
  if (key) savedDraftKeys.add(key);
}

export function consumeSavedVoiceDraftIndices(session: number, count: number): number[] {
  const prefix = `${session}:`;
  const saved: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const key = `${prefix}${index}`;
    if (savedDraftKeys.delete(key)) saved.push(index);
  }
  return saved;
}

export function clearVoiceDraftSession(session: number): void {
  const prefix = `${session}:`;
  for (const key of Array.from(savedDraftKeys)) {
    if (key.startsWith(prefix)) savedDraftKeys.delete(key);
  }
}
