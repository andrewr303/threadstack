import { useMemo } from 'react';
import { LOCAL_SPACE, primarySpace } from '../../../core/embeddings.js';
import { providerCategory } from '../../../core/providers.js';
import { findRelatedThreads } from '../../../core/related.js';
import type { ConversationRecord, SettingsRecord } from '../../../core/schema.js';
import type { RelatedThread } from '../ThreadOverview.js';
import type { useLibraryData } from './useLibraryData.js';

type LibraryData = ReturnType<typeof useLibraryData>;

/**
 * Related threads for the open one: the same session under another account, the same pull request,
 * branch or repository first, then threads that are similar in meaning (core/related.ts).
 */
export function useSemanticNeighbors(
  selected: ConversationRecord | null,
  settings: SettingsRecord | null,
  conversations: ConversationRecord[],
  vectorsByThread: LibraryData['vectorsByThread']
): RelatedThread[] {
  return useMemo(() => {
    if (!selected || !settings) return [];
    const space = primarySpace(settings);
    const own = vectorsByThread.get(selected.threadKey);
    const spaceId = own?.has(space.id) ? space.id : LOCAL_SPACE;
    const byKey = new Map(conversations.map((c) => [c.threadKey, c]));
    return findRelatedThreads({
      selected,
      conversations,
      vectorOf: (threadKey) => vectorsByThread.get(threadKey)?.get(spaceId),
      threshold: spaceId === space.id ? space.relatedThreshold : 0.3,
      limit: 8,
      isCodingProvider: (provider) => providerCategory(provider) === 'coding_agent',
    }).flatMap((r) => {
      const conv = byKey.get(r.threadKey);
      return conv ? [{ conv, similarity: r.similarity ?? 0, reason: r.reason }] : [];
    });
  }, [selected, vectorsByThread, conversations, settings]);
}
