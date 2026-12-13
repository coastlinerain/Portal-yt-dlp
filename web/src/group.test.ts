import { describe, expect, it } from 'bun:test';
import type { Job } from './api';
import { crateBlocks, groupQueue, type CollectionBlock } from './group';

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job',
    url: 'https://youtu.be/abc',
    host: 'youtu.be',
    artist: null,
    album: null,
    album_artist: null,
    title: null,
    format: 'opus',
    status: 'queued',
    progress: 0,
    speed: null,
    eta: null,
    file_path: null,
    error: null,
    attempts: 0,
    created_at: 1,
    started_at: null,
    finished_at: null,
    collection_id: null,
    collection_title: null,
    collection_index: null,
    collection_size: null,
    track_no: null,
    conflict_path: null,
    conflict_replaceable: false,
    note: null,
    ...overrides,
  };
}

describe('groupQueue', () => {
  it('orders singles newest first', () => {
    const blocks = groupQueue([
      job({ id: 'a', created_at: 1 }),
      job({ id: 'b', created_at: 3 }),
      job({ id: 'c', created_at: 2 }),
    ]);
    expect(
      blocks.map((block) => (block.kind === 'single' ? block.job.id : 'x')),
    ).toEqual(['b', 'c', 'a']);
  });

  it('groups a sleeve and orders its tracks by index', () => {
    const blocks = groupQueue([
      job({ id: '3', collection_id: 'c1', collection_index: 3, created_at: 3, status: 'done' }),
      job({ id: '1', collection_id: 'c1', collection_index: 1, created_at: 1 }),
      job({ id: '2', collection_id: 'c1', collection_index: 2, created_at: 2 }),
    ]);

    expect(blocks).toHaveLength(1);
    const block = blocks[0] as CollectionBlock;
    expect(block.kind).toBe('collection');
    expect(block.title).toBe('Crate Drop');
    expect(block.jobs.map((entry) => entry.id)).toEqual(['1', '2', '3']);
    expect(block.total).toBe(3);
    expect(block.filed).toBe(1);
  });

  it('averages filed and running progress, ignoring the rest', () => {
    const entries: Job[] = [];
    for (let index = 0; index < 10; index += 1) {
      entries.push(
        job({
          id: String(index),
          collection_id: 'c1',
          collection_index: index + 1,
          created_at: index,
          status:
            index < 2 ? 'done' : index === 2 ? 'running' : index === 3 ? 'cancelled' : 'queued',
          progress: index === 2 ? 50 : 0,
        }),
      );
    }
    const block = groupQueue(entries)[0] as CollectionBlock;
    expect(block.filed).toBe(2);
    expect(block.percent).toBe(25);
  });

  it('clamps progress at 100', () => {
    const block = groupQueue([
      job({ id: '1', collection_id: 'c1', collection_index: 1, status: 'running', progress: 150 }),
    ])[0] as CollectionBlock;
    expect(block.percent).toBe(100);
  });

  it('orders blocks by their newest member, stably on ties', () => {
    const blocks = groupQueue([
      job({ id: 's-new', created_at: 9 }),
      job({ id: 's-old', created_at: 4 }),
      job({ id: 'c1a', collection_id: 'c1', collection_index: 1, created_at: 2 }),
      job({ id: 'c1b', collection_id: 'c1', collection_index: 2, created_at: 5 }),
      job({ id: 'tie-a', created_at: 7 }),
      job({ id: 'tie-b', created_at: 7 }),
    ]);
    expect(
      blocks.map((block) =>
        block.kind === 'single' ? block.job.id : `collection:${block.id}`,
      ),
    ).toEqual(['s-new', 'tie-a', 'tie-b', 'collection:c1', 's-old']);
  });
});

describe('crateBlocks', () => {
  it('keeps a sleeve while it still has unfiled tracks, with its done members', () => {
    const blocks = crateBlocks([
      job({ id: 'done-1', collection_id: 'c1', collection_index: 1, status: 'done', created_at: 1 }),
      job({ id: 'queued-2', collection_id: 'c1', collection_index: 2, created_at: 2 }),
      job({ id: 'filed-single', status: 'done', created_at: 3 }),
    ]);

    expect(blocks).toHaveLength(1);
    const block = blocks[0] as CollectionBlock;
    expect(block.kind).toBe('collection');
    expect(block.total).toBe(2);
    expect(block.filed).toBe(1);
    expect(block.percent).toBe(50);
    expect(block.jobs.map((entry) => entry.id)).toEqual(['done-1', 'queued-2']);
  });

  it('drops a fully filed sleeve and filed singles', () => {
    const blocks = crateBlocks([
      job({ id: 'a', collection_id: 'c1', collection_index: 1, status: 'done', created_at: 1 }),
      job({ id: 'b', collection_id: 'c1', collection_index: 2, status: 'done', created_at: 2 }),
      job({ id: 's', status: 'done', created_at: 3 }),
    ]);
    expect(blocks).toHaveLength(0);
  });

  it('keeps a sleeve whose only member is running', () => {
    const blocks = crateBlocks([
      job({ id: 'r', collection_id: 'c1', collection_index: 1, status: 'running', progress: 40, created_at: 1 }),
    ]);
    expect(blocks).toHaveLength(1);
    expect((blocks[0] as CollectionBlock).percent).toBe(40);
  });

  it('keeps a single waiting on a conflict in the crate', () => {
    expect(crateBlocks([job({ status: 'conflict' })])).toHaveLength(1);
  });
});
