<script lang="ts">
  import type { ConflictChoice, Job } from './api';

  let {
    job,
    oncancel,
    onretry,
    onresolve,
  }: {
    job: Job;
    oncancel: (id: string) => void;
    onretry: (id: string) => void;
    onresolve: (id: string, choice: ConflictChoice) => void;
  } = $props();

  const statuses = {
    queued: { label: 'In the crate', tone: 'queued', note: 'waiting for the needle' },
    running: { label: 'Spinning', tone: 'running', note: 'the needle is down' },
    cancelling: { label: 'Lifting', tone: 'running', note: 'lifting the needle' },
    conflict: { label: 'Waiting on you', tone: 'conflict', note: 'a decision is needed' },
    done: { label: 'Filed', tone: 'done', note: 'filed in the library' },
    failed: { label: 'Needs a retry', tone: 'failed', note: '' },
    cancelled: { label: 'Passed', tone: 'cancelled', note: '' },
  } as const;

  const meta = $derived(statuses[job.status]);
  const title = $derived(job.title || 'Untitled pressing');
  const byline = $derived(job.artist || job.host);
  const catalog = $derived(`CRT-${job.id.slice(0, 4).toUpperCase()}`);
  const created = $derived(
    new Date(job.created_at).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    }),
  );

  let resolving = $state(false);

  async function resolve(choice: ConflictChoice): Promise<void> {
    if (resolving) return;
    resolving = true;
    try {
      await onresolve(job.id, choice);
    } finally {
      resolving = false;
    }
  }
</script>

<article class="job-card" data-status={job.status}>
  <span class="spine" aria-hidden="true"></span>
  <div class="job-main">
    <div class="job-top">
      <span class="catalog">{catalog}</span>
      <span class={`stamp stamp--${meta.tone}`}>{meta.label}</span>
    </div>

    <h3>{title}</h3>
    <p class="byline">
      {byline} <span aria-hidden="true">·</span> {job.format.toUpperCase()}
    </p>

    {#if job.status === 'running' || job.status === 'cancelling'}
      <div class="bar" aria-hidden="true">
        <span style={`width:${Math.min(100, Math.max(0, job.progress))}%`}></span>
      </div>
      <p class="meta">
        {Math.round(job.progress)}%{#if job.speed} · {job.speed}{/if}{#if job.eta}
          · eta {job.eta}{/if}
      </p>
    {:else if job.status === 'failed'}
      <p class="error">{job.error ?? 'The download failed.'}</p>
    {:else if job.status === 'cancelled'}
      <p class="meta">Cancelled before it reached the shelf.</p>
    {:else if job.status === 'conflict'}
      <div class="conflict">
        <p class="conflict-path">
          Already on the shelf at <code>{job.conflict_path}</code>
        </p>
        <div class="conflict-actions" aria-busy={resolving}>
          <button
            class="small-button"
            type="button"
            onclick={() => void resolve('skip')}
            disabled={resolving}
          >
            Skip
          </button>
          <button
            class="small-button"
            type="button"
            onclick={() => void resolve('replace')}
            disabled={resolving || !job.conflict_replaceable}
          >
            Replace
          </button>
          <button
            class="small-button"
            type="button"
            onclick={() => void resolve('keep-both')}
            disabled={resolving}
          >
            Keep both
          </button>
          <button
            class="small-button"
            type="button"
            onclick={() => oncancel(job.id)}
            disabled={resolving}
          >
            Lift it
          </button>
        </div>
        {#if !job.conflict_replaceable}
          <p class="meta">
            Replace is off: that file was not filed by Crate Drop.
          </p>
        {/if}
      </div>
    {:else if job.status === 'done'}
      <p class="meta">{job.note ?? meta.note}</p>
    {:else}
      <p class="meta">{meta.note}</p>
    {/if}

    <div class="job-actions">
      {#if job.status === 'queued' || job.status === 'running' || job.status === 'cancelling'}
        <button
          class="small-button"
          type="button"
          onclick={() => oncancel(job.id)}
          disabled={job.status === 'cancelling'}
        >
          Lift it
        </button>
      {:else if job.status === 'failed' || job.status === 'cancelled'}
        <button class="small-button" type="button" onclick={() => onretry(job.id)}>
          Spin again
        </button>
      {/if}
      <time datetime={new Date(job.created_at).toISOString()}>{created}</time>
    </div>
  </div>
</article>

<style>
  .job-card {
    display: grid;
    grid-template-columns: 10px minmax(0, 1fr);
    background: var(--paper-2);
    border: 2px solid var(--ink);
    box-shadow: 4px 4px 0 var(--ink);
    min-width: 0;
  }

  .spine {
    background: var(--mustard);
    border-right: 2px solid var(--ink);
  }

  .job-card[data-status='running'] .spine,
  .job-card[data-status='cancelling'] .spine {
    background: var(--rust);
  }

  .job-card[data-status='done'] .spine {
    background: var(--avocado);
  }

  .job-card[data-status='failed'] .spine {
    background: var(--rust-dark);
  }

  .job-card[data-status='conflict'] .spine {
    background: var(--blue);
  }

  .job-card[data-status='cancelled'] .spine {
    background: var(--line);
  }

  .job-main {
    padding: 14px 16px 12px;
    min-width: 0;
  }

  .job-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 8px;
  }

  .catalog {
    font-size: 11px;
    letter-spacing: 0.12em;
    color: var(--ink-soft);
  }

  .stamp {
    display: inline-block;
    border: 2px solid currentColor;
    padding: 2px 7px;
    font-family: var(--font-mono);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.1em;
    line-height: 1.2;
    text-transform: uppercase;
    transform: rotate(-3deg);
    white-space: nowrap;
  }

  .stamp--queued {
    color: var(--rust);
  }

  .stamp--running {
    color: var(--blue);
  }

  .stamp--done {
    color: var(--avocado);
  }

  .stamp--failed {
    color: var(--rust-dark);
  }

  .stamp--conflict {
    color: var(--blue);
  }

  .stamp--cancelled {
    color: var(--ink-soft);
  }

  h3 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 25px;
    font-weight: 400;
    line-height: 1.05;
    overflow-wrap: anywhere;
  }

  .byline {
    margin: 4px 0 0;
    color: var(--ink-soft);
    font-size: 14px;
    overflow-wrap: anywhere;
  }

  .byline span {
    margin: 0 2px;
  }

  .meta {
    margin: 10px 0 0;
    color: var(--ink-soft);
    font-size: 13px;
  }

  .error {
    margin: 10px 0 0;
    color: var(--rust-dark);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .conflict {
    margin-top: 10px;
  }

  .conflict-path {
    margin: 0;
    color: var(--ink-soft);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .conflict-path code {
    color: var(--ink);
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .conflict-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }

  .conflict-actions .small-button:disabled {
    cursor: not-allowed;
  }

  .bar {
    height: 8px;
    margin-top: 12px;
    border: 1px solid var(--ink);
    background: var(--paper-3);
  }

  .bar span {
    display: block;
    height: 100%;
    background: var(--rust);
  }

  .job-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 12px;
  }

  .job-actions time {
    color: var(--ink-soft);
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .small-button {
    appearance: none;
    border: 1px solid var(--ink);
    background: transparent;
    padding: 4px 9px;
    color: var(--ink);
    font-family: var(--font-mono);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    cursor: pointer;
  }

  .small-button:hover:not(:disabled) {
    background: var(--ink);
    color: var(--paper);
  }

  .small-button:disabled {
    opacity: 0.45;
    cursor: wait;
  }
</style>
