<script lang="ts">
  import type { CollectionBlock } from './group';
  import type { ConflictChoice } from './api';
  import JobCard from './JobCard.svelte';

  let {
    block,
    oncancel,
    onretry,
    onresolve,
    oncancelAll,
  }: {
    block: CollectionBlock;
    oncancel: (id: string) => void;
    onretry: (id: string) => void;
    onresolve: (id: string, choice: ConflictChoice) => void;
    oncancelAll: (id: string) => void;
  } = $props();

  const active = $derived(
    block.jobs.filter(
      (job) =>
        job.status === 'queued' ||
        job.status === 'running' ||
        job.status === 'cancelling' ||
        job.status === 'conflict',
    ).length,
  );
</script>

<section class="sleeve" aria-labelledby={`sleeve-${block.id}`}>
  <header class="sleeve-head">
    <div>
      <p class="eyebrow">Sleeve</p>
      <h3 id={`sleeve-${block.id}`}>{block.title}</h3>
      <p class="meta">
        {block.filed} of {block.total} filed · {active} still in the crate
      </p>
    </div>
    <button
      class="ticket"
      type="button"
      onclick={() => oncancelAll(block.id)}
      disabled={active === 0}
    >
      Lift the whole sleeve
    </button>
  </header>

  <div class="bar" aria-hidden="true">
    <span style={`width:${block.percent}%`}></span>
  </div>

  <div class="jobs">
    {#each block.jobs as job (job.id)}
      <JobCard {job} {oncancel} {onretry} {onresolve} />
    {/each}
  </div>
</section>

<style>
  .sleeve {
    grid-column: 1 / -1;
    display: grid;
    gap: 10px;
    padding: 14px 16px 16px;
    border: 2px solid var(--ink);
    background: var(--paper-3);
    box-shadow: 6px 6px 0 var(--ink);
    min-width: 0;
  }

  .sleeve-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
  }

  h3 {
    margin: 2px 0 0;
    font-family: var(--font-display);
    font-size: 24px;
    font-weight: 400;
    line-height: 1.05;
    overflow-wrap: anywhere;
  }

  .meta {
    margin: 4px 0 0;
    color: var(--ink-soft);
    font-size: 11px;
    letter-spacing: 0.04em;
  }

  .jobs {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }

  @media (max-width: 820px) {
    .jobs {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 560px) {
    .sleeve-head {
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>
