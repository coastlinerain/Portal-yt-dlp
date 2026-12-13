import type { Job } from './api';

export interface CollectionBlock {
  kind: 'collection';
  id: string;
  title: string;
  jobs: Job[];
  filed: number;
  total: number;
  percent: number;
}

export interface SingleBlock {
  kind: 'single';
  job: Job;
}

export type QueueBlock = CollectionBlock | SingleBlock;

function newest(jobs: Job[]): number {
  return jobs.reduce((latest, job) => Math.max(latest, job.created_at), 0);
}

export function groupQueue(jobs: Job[]): QueueBlock[] {
  const groups = new Map<string, Job[]>();
  const singles: SingleBlock[] = [];

  for (const job of jobs) {
    if (job.collection_id) {
      const bucket = groups.get(job.collection_id) ?? [];
      bucket.push(job);
      groups.set(job.collection_id, bucket);
    } else {
      singles.push({ kind: 'single', job });
    }
  }

  const collections: CollectionBlock[] = [];
  for (const [id, members] of groups) {
    const ordered = [...members].sort(
      (a, b) => (a.collection_index ?? 0) - (b.collection_index ?? 0),
    );
    const filed = ordered.filter((job) => job.status === 'done').length;
    const runningPercent = ordered.reduce(
      (sum, job) =>
        job.status === 'running' || job.status === 'cancelling'
          ? sum + job.progress
          : sum,
      0,
    );
    const percent =
      ordered.length === 0
        ? 0
        : Math.min(
            100,
            Math.round((filed * 100 + runningPercent) / ordered.length),
          );

    collections.push({
      kind: 'collection',
      id,
      title: ordered[0]?.collection_title ?? 'Crate Drop',
      jobs: ordered,
      filed,
      total: ordered.length,
      percent,
    });
  }

  const blocks: (QueueBlock & { sortKey: number })[] = [
    ...collections.map((block) => ({ ...block, sortKey: newest(block.jobs) })),
    ...singles.map((block) => ({ ...block, sortKey: block.job.created_at })),
  ];

  blocks.sort((a, b) => b.sortKey - a.sortKey);
  return blocks.map(({ sortKey: _sortKey, ...block }) => block);
}

const WAITING = new Set(['queued', 'conflict', 'failed', 'cancelled']);

export function crateBlocks(jobs: Job[]): QueueBlock[] {
  return groupQueue(jobs).filter((block) =>
    block.kind === 'collection'
      ? block.jobs.some((job) => job.status !== 'done')
      : WAITING.has(block.job.status),
  );
}
