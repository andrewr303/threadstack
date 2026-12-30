// @vitest-environment node
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gunzipSync } from 'node:zlib';
import { BACKUP_TABLES, saveMigrationBackup, writeBackup, type SaveBackupPicker } from '../../src/core/backup.js';
import type { ThreadStackDB } from '../../src/core/db.js';

const info = { extensionVersion: '0.5.0', extensionId: 'a'.repeat(32), now: () => new Date('2026-01-02T03:04:05Z') };
const threadKey = 'chatgpt:acct_work:ws_team:synthetic:main';
const stores = {
  conversations: 'threadKey', messages: 'messageKey', settings: 'id', accounts: 'id',
  summaries: 'threadKey', insights: 'insightKey', tableCells: 'cellKey', collections: 'name',
  tags: 'canonicalName', relationships: 'relationshipKey', tableColumns: 'id',
  kv: 'key', dockSent: 'id', accountJars: 'accountId', handles: 'id', jobs: 'jobId', chunks: 'chunkKey',
};
const dbs: Dexie[] = [];
function openDb(): ThreadStackDB {
  const db = new Dexie(`migration-backup-${dbs.length}`);
  dbs.push(db);
  db.version(1).stores(stores);
  return db as ThreadStackDB;
}
afterEach(async () => { await Promise.all(dbs.splice(0).map(db => db.delete())); });

const archiveOf = (chunks: Uint8Array[]) => {
  const text = gunzipSync(Buffer.concat(chunks)).toString();
  const [meta, ...batches] = text.trim().split('\n').map(line => JSON.parse(line));
  const end = batches.pop();
  const rows: Record<string, any[]> = {};
  for (const batch of batches) (rows[batch.t] ??= []).push(...batch.r);
  return { text, meta, end, rows };
};

const save = (db: ThreadStackDB, picker: SaveBackupPicker | undefined, signal = new AbortController().signal) =>
  saveMigrationBackup(db, picker, info, signal, () => {});

function output() {
  const chunks: Uint8Array[] = [];
  const writable = {
    write: vi.fn(async (bytes: Uint8Array) => { chunks.push(bytes); }),
    close: vi.fn(async () => {}),
    abort: vi.fn(async () => {}),
  };
  return { chunks, writable, picker: vi.fn(async () => ({ createWritable: async () => writable })) };
}

describe('DayDock migration backup', () => {
  it('projects library rows and their nested fields, leaving source rows intact', async () => {
    const db = openDb();
    const marker = 'synthetic-credential-marker';
    const settings = {
      id: 'default', panelPins: [], cloudExcludedProviders: ['chatgpt'], density: 'compact',
      anthropicApiKey: marker, aws: { secretAccessKey: marker }, paperclipCredentials: { apiKey: marker },
      threadsTable: { hidden: ['provider', { cookie: marker }], sort: { column: 'title', direction: 'asc', token: marker } },
      railLens: { groupBy: 'kind', sortBy: 'recent', unknownKey: marker },
      autoOrganize: { autoFile: true, aiAnalysis: true, nestedUnknown: marker },
    };
    await db.table('settings').put(settings);
    await db.table('conversations').put({
      threadKey, provider: 'chatgpt', coverage: 'partial', messageCount: 3, manualNotes: 'Review the budget',
      tag: marker, tags: ['budget'], cloudExcluded: true, session: { location: 'cloud', token: marker },
    });
    await db.table('messages').put({ messageKey: `${threadKey}:2`, threadKey, ordinal: 2, role: 'user', content: 'Budget', createdAt: info.now(), cookie: marker });
    await db.table('accounts').put({ id: 'acct_work', realm: 'chatgpt', label: 'Work', identity: { display: marker }, hasJar: true, primary: true });
    await db.table('collections').put({ name: 'Private work', cloudExcluded: true });
    await db.table('summaries').put({ threadKey, decisions: [{ text: 'Review', messageIndexes: [2], token: marker }] });
    await db.table('insights').put({ insightKey: `${threadKey}:local`, threadKey, agentRun: { tests: { status: 'passing', detail: 'Done', token: marker } } });
    await db.table('kv').put({ key: 'accounts.jarKey', value: marker });
    await db.table('dockSent').put({ id: 'pairing', identity: marker });
    await db.table('accountJars').put({ accountId: 'acct_work', data: marker });
    await db.table('handles').put({ id: 'folder', data: marker });
    await db.table('jobs').put({ jobId: 'queued', data: marker });
    await db.table('chunks').put({ chunkKey: 'chunk', text: marker });

    const { chunks, writable, picker } = output();
    await expect(save(db, picker)).resolves.toBe('saved');
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: 'library-20260102-030405.tkbackup' }));
    expect(writable.close).toHaveBeenCalledOnce();
    expect(writable.abort).not.toHaveBeenCalled();
    const archive = archiveOf(chunks);
    expect(archive.text).not.toContain(marker);
    expect(archive.meta).toMatchObject({ format: 'threadkeeper-backup-v1', threads: 1, messages: 1 });
    expect(archive.end.end).toBe(true);
    expect(Object.keys(archive.end.counts)).toEqual(BACKUP_TABLES);
    for (const table of BACKUP_TABLES) expect(archive.end.counts[table]).toBe(archive.rows[table]?.length ?? 0);
    expect(archive.rows.settings).toEqual([{
      id: 'default', panelPins: [], cloudExcludedProviders: ['chatgpt'], density: 'compact',
      threadsTable: { hidden: ['provider'], sort: { column: 'title', direction: 'asc' } },
      railLens: { groupBy: 'kind', sortBy: 'recent' }, autoOrganize: { autoFile: true },
    }]);
    expect(archive.rows.accounts).toEqual([{ id: 'acct_work', realm: 'chatgpt', label: 'Work', hasJar: false }]);
    expect(archive.rows.collections).toEqual([{ name: 'Private work', cloudExcluded: true }]);
    expect(archive.rows.conversations[0]).toMatchObject({ manualNotes: 'Review the budget', tags: ['budget'], cloudExcluded: true, coverage: 'partial', messageCount: 3, session: { location: 'cloud' } });
    expect(archive.rows.messages[0]).toMatchObject({ ordinal: 2, createdAt: { $tk: 'date', v: info.now().toISOString() } });
    expect(archive.rows.summaries[0].decisions).toEqual([{ text: 'Review', messageIndexes: [2] }]);
    expect(archive.rows.insights[0].agentRun.tests).toEqual({ status: 'passing', detail: 'Done' });
    expect(await db.table('settings').get('default')).toEqual(settings);
    expect(await db.table('accountJars').get('acct_work')).toEqual({ accountId: 'acct_work', data: marker });
  });

  it('keeps counts and rows in one snapshot across a slow sink and a queued concurrent edit', async () => {
    const db = openDb();
    await db.table('conversations').put({ threadKey, provider: 'chatgpt', title: 'Before' });
    await db.table('messages').put({ messageKey: 'first', threadKey, ordinal: 0, role: 'user', content: 'x'.repeat(600_000) });
    await db.table('settings').put({ id: 'default', density: 'compact' });
    const chunks: Uint8Array[] = [];
    let concurrent: Promise<unknown> | undefined;
    await writeBackup(db, async bytes => {
      chunks.push(bytes);
      concurrent ??= db.transaction('rw', db.table('conversations'), db.table('messages'), db.table('settings'), async () => {
        await db.table('conversations').update(threadKey, { title: 'After' });
        await db.table('messages').put({ messageKey: 'second', threadKey, ordinal: 1, role: 'assistant', content: 'After' });
        await db.table('settings').put({ id: 'default', density: 'comfortable', panelPins: ['provider:claude'] });
      });
      await new Promise(resolve => setTimeout(resolve, 10));
    }, info, { mode: 'migration' });
    await concurrent;
    expect(chunks.length).toBeGreaterThan(1);
    const archive = archiveOf(chunks);
    expect(archive.meta).toMatchObject({ threads: 1, messages: 1 });
    expect(archive.end.counts.messages).toBe(1);
    expect(archive.rows.conversations[0].title).toBe('Before');
    expect(archive.rows.settings[0]).toEqual({ id: 'default', density: 'compact' });
    expect(await db.table('messages').count()).toBe(2);
  });

  it('handles picker unavailability and cancellation without opening a file', async () => {
    const db = openDb();
    await expect(save(db, undefined)).resolves.toBe('unavailable');
    await expect(save(db, async () => { throw new DOMException('', 'SecurityError'); })).resolves.toBe('unavailable');
    await expect(save(db, async () => { throw new DOMException('', 'AbortError'); })).resolves.toBe('cancelled');
  });

  it.each(['write', 'close'] as const)('aborts after a failed %s and allows a retry', async operation => {
    const db = openDb();
    await db.table('settings').put({ id: 'default', density: 'compact' });
    const { picker, writable } = output();
    writable[operation].mockRejectedValueOnce(new Error('Synthetic disk failure'));
    await expect(save(db, picker)).rejects.toThrow('Synthetic disk failure');
    expect(writable.abort).toHaveBeenCalledOnce();
    if (operation === 'write') expect(writable.close).not.toHaveBeenCalled();
    await expect(save(db, output().picker)).resolves.toBe('saved');
    expect(await db.table('settings').get('default')).toEqual({ id: 'default', density: 'compact' });
  });

  it('aborts an interrupted writer without committing it', async () => {
    const db = openDb();
    const controller = new AbortController();
    const { picker, writable } = output();
    writable.write.mockImplementationOnce(async () => { controller.abort(); });
    await expect(save(db, picker, controller.signal)).resolves.toBe('cancelled');
    expect(writable.abort).toHaveBeenCalledOnce();
    expect(writable.close).not.toHaveBeenCalled();
  });
});
