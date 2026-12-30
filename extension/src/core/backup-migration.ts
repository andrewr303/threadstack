// Export only the data DayDock can migrate. A nested object is projected just like a table row.
type Row = Record<string, unknown>;
type Rule = 'string' | 'number' | 'boolean' | 'date' | 'cell' | 'location' | readonly [Rule] | Shape;
interface Shape { [field: string]: Rule }
const strings = ['string'] as const;
const numbers = ['number'] as const;
const fields = (names: string, rule: Rule = 'string'): Shape => Object.fromEntries(names.split(' ').map(name => [name, rule]));

const evidence: Shape = {
  ...fields('text evidenceQuote provenance speaker rationale'), messageIndexes: numbers,
};
const artifact: Shape = { ...fields('label kind description'), messageIndex: 'number' };
const session: Shape = {
  ...fields('repository pullRequestUrl agentState'),
  ...fields('agentStateAt observedAt', 'date'),
  location: 'location',
};

const migrationRows = {
  conversations: {
    ...fields('threadKey provider accountId workspaceId sourceConversationId branchId parentBranchId canonicalUrl title manualTitleOverride contentHash coverage captureSource project workflowState manualNotes latestDecisionText latestDecisionSpeaker nextStepText nextStepSpeaker providerProjectName workspacePath gitBranch modelSlug resumeCommand projectSource projectReason workflowStateSource agentLabel repository pullRequestUrl agentState'),
    ...fields('sourceRevision messageCount latestDecisionMsgIndex nextStepMsgIndex', 'number'),
    ...fields('categoryLocked pinned cloudExcluded isSyntheticBenchmark', 'boolean'),
    ...fields('createdAt updatedAt lastCapturedAt snoozedUntil agentStateAt observedAt', 'date'),
    ...fields('siblingBranchIds tags manualTags dismissedQueues linkedThreadKeys', strings),
    session,
  },
  messages: {
    ...fields('messageKey threadKey sourceMessageId role content contentHash branchPath'),
    ordinal: 'number', createdAt: 'date', hasCode: 'boolean', hasArtifact: 'boolean',
  },
  summaries: {
    ...fields('threadKey contentHash model whereYouLeftOff currentStatus suggestedProject nextStep'),
    ...fields('sourceRevision confidence', 'number'),
    ...fields('whereYouLeftOffMessageIndexes currentStatusMessageIndexes', numbers),
    ...fields('entities artifactReferences suggestedTags', strings),
    ...fields('decisions openQuestions actionItems constraints keyPoints', [evidence]),
    generatedAt: 'date', groundingVerified: 'boolean',
  },
  insights: {
    ...fields('insightKey threadKey source model contentHash title gist summary userGoal outcome kind lastUserAsk suggestedStatus statusReason'),
    ...fields('sourceRevision userTurns analysisVersion', 'number'),
    ...fields('topics entities languages overview', strings),
    generatedAt: 'date', hasCode: 'boolean', artifacts: [artifact], produced: [artifact],
    suggestedProject: { name: 'string', isNew: 'boolean', confidence: 'number', reason: 'string' },
    agentRun: {
      ...fields('repository branch blockedOn runState'), filesChanged: strings,
      pullRequests: [{ url: 'string', state: 'string' }],
      commandsRun: [{ command: 'string', outcome: 'string' }],
      tests: { status: 'string', detail: 'string' },
    },
  },
  tableCells: {
    ...fields('cellKey columnId threadKey source reason model'),
    value: 'cell', sourceRevision: 'number', updatedAt: 'date',
  },
  collections: {
    ...fields('name description origin'),
    isStarterArea: 'boolean', cloudExcluded: 'boolean', createdAt: 'date', keywords: strings,
  },
  tags: { canonicalName: 'string', synonyms: strings, usageCount: 'number' },
  relationships: {
    ...fields('relationshipKey fromThreadKey toThreadKey relationType reason'),
    ...fields('evidenceFromOrdinal evidenceToOrdinal confidence', 'number'),
    confirmedByUser: 'boolean', dismissedByUser: 'boolean',
  },
  tableColumns: {
    ...fields('id name type instructions createdBy'),
    options: strings, createdAt: 'date', updatedAt: 'date',
  },
  accounts: fields('id realm label'),
  settings: {
    ...fields('id density viewMode threadsGroupBy threadsSort detailMode surfaces startPage'),
    ...fields('embedFullNavigation commandBar', 'boolean'),
    ...fields('panelPins cloudExcludedProviders', strings),
    maxLiveFrames: 'number',
    threadsTable: { hidden: strings, sort: { column: 'string', direction: 'string' } },
    railLens: fields('groupBy sortBy'),
    dashboardLens: fields('groupBy sortBy'),
    autoOrganize: {
      ...fields('localAnalysis autoFile autoCreateProjects autoStatus autoTags', 'boolean'),
      ...fields('aiDebounceSeconds dailyAiAnalysisLimit', 'number'),
    },
  },
} satisfies Record<string, Shape>;

export const MIGRATION_TABLES = new Set(Object.keys(migrationRows));

function project(value: unknown, rule: Rule): unknown {
  if (value === null) return Array.isArray(rule) ? undefined : null;
  if (typeof rule === 'string') {
    if (rule === 'cell') {
      return Array.isArray(value) ? project(value, strings) :
        typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value) ? value : undefined;
    }
    if (rule === 'location') return value === 'local' || value === 'cloud' ? value : undefined;
    if (rule === 'date') return typeof value === 'string' || value instanceof Date ? value : undefined;
    if (rule === 'number') return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    return typeof value === rule ? value : undefined;
  }
  if (Array.isArray(rule)) {
    if (!Array.isArray(value)) return undefined;
    return value.map(entry => project(entry, rule[0])).filter(entry => entry !== undefined && entry !== null);
  }
  if (Object.prototype.toString.call(value) !== '[object Object]') return undefined;
  const source = value as Row;
  const result: Row = {};
  for (const [field, fieldRule] of Object.entries(rule as Shape)) {
    const projected = project(source[field], fieldRule);
    if (projected !== undefined) result[field] = projected;
  }
  return result;
}

export function projectMigrationRow(table: string, row: unknown): unknown {
  const projected = project(row, migrationRows[table as keyof typeof migrationRows]) as Row;
  if (table === 'accounts') projected.hasJar = false;
  if (table === 'conversations' || table === 'collections') {
    // Match the source privacy check for older rows with a truthy mark.
    if ((row as Row).cloudExcluded) projected.cloudExcluded = true;
  }
  return projected;
}
