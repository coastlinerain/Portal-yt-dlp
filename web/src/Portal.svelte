<script lang="ts">
  import {
    api,
    ApiError,
    type Config,
    type ConfirmPayload,
    type ConflictChoice,
    type Inspection,
    type Job,
  } from './api';
  import CollectionSleeve from './CollectionSleeve.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import { crateBlocks } from './group';
  import CrateMark from './CrateMark.svelte';
  import JobCard from './JobCard.svelte';
  import Record from './Record.svelte';

  let {
    jobs,
    config,
    onlogout,
    onchanged,
  }: {
    jobs: Job[];
    config: Config;
    onlogout: () => void;
    onchanged: () => void;
  } = $props();

  let url = $state('');
  let busy = $state(false);
  let error = $state('');
  let message = $state('');
  let inspection = $state<Inspection | null>(null);
  let confirming = $state(false);
  let confirmError = $state('');

  const running = $derived(
    jobs.find((job) => job.status === 'running' || job.status === 'cancelling'),
  );
  const queue = $derived(
    jobs.filter(
      (job) =>
        job.status === 'queued' ||
        job.status === 'conflict' ||
        job.status === 'failed' ||
        job.status === 'cancelled',
    ),
  );
  const filed = $derived(jobs.filter((job) => job.status === 'done'));
  const blocks = $derived(crateBlocks(jobs));
  const requestNo = $derived(String(jobs.length + 1).padStart(4, '0'));

  const siteLabels = $derived.by(() => {
    const labels = new Set<string>();
    for (const host of config.allowedHosts) {
      const clean = host.replace(/^\*\./, '');
      if (clean === 'youtu.be' || clean.includes('youtube')) labels.add('YouTube');
      else if (clean.includes('soundcloud')) labels.add('SoundCloud');
      else if (clean.includes('bandcamp')) labels.add('Bandcamp');
      else if (clean.includes('mixcloud')) labels.add('Mixcloud');
      else labels.add(clean);
    }
    return [...labels];
  });

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    error = '';
    message = '';
    busy = true;
    try {
      inspection = await api.inspect(url);
      confirmError = '';
    } catch (cause) {
      error =
        cause instanceof ApiError ? cause.message : 'The crate did not answer.';
    } finally {
      busy = false;
    }
  }

  function closeDialog(): void {
    if (confirming) return;
    inspection = null;
    confirmError = '';
  }

  async function confirm(payload: ConfirmPayload): Promise<void> {
    confirming = true;
    confirmError = '';
    try {
      if (payload.kind === 'collection') {
        const { jobs: created } = await api.createBatch(payload.batch);
        message = `${created.length} records in the crate. Keep an eye on the spindle.`;
      } else {
        await api.create(payload.job);
        message = 'In the crate. Keep an eye on the spindle.';
      }
      inspection = null;
      url = '';
      onchanged();
    } catch (cause) {
      confirmError =
        cause instanceof ApiError ? cause.message : 'The crate did not answer.';
    } finally {
      confirming = false;
    }
  }

  async function cancelAll(id: string): Promise<void> {
    error = '';
    try {
      await api.cancelCollection(id);
      onchanged();
    } catch (cause) {
      error =
        cause instanceof ApiError ? cause.message : 'Could not lift the sleeve.';
    }
  }

  async function cancel(id: string): Promise<void> {
    error = '';
    try {
      await api.cancel(id);
      onchanged();
    } catch (cause) {
      error =
        cause instanceof ApiError ? cause.message : 'Could not lift the needle.';
    }
  }

  async function retry(id: string): Promise<void> {
    error = '';
    try {
      await api.retry(id);
      onchanged();
    } catch (cause) {
      error =
        cause instanceof ApiError ? cause.message : 'Could not spin it again.';
    }
  }

  async function resolve(id: string, choice: ConflictChoice): Promise<void> {
    error = '';
    try {
      await api.resolve(id, choice);
      onchanged();
    } catch (cause) {
      error =
        cause instanceof ApiError ? cause.message : 'Could not settle the sleeve.';
    }
  }

  function dateLabel(timestamp: number): string {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  }
</script>

<div class="page">
  <header class="topbar">
    <div class="brand">
      <CrateMark size={52} />
      <div>
        <strong>Crate Drop</strong>
        <span>private pressing</span>
      </div>
    </div>
    <div class="top-actions">
      <span class="top-note">filed by hand</span>
      <button class="ticket" type="button" onclick={onlogout}>Log out</button>
    </div>
  </header>

  <main class="shell">
    <section class="hero">
      <div class="hero-kicker">
        <span class="eyebrow">Est. in a living room</span>
        <span class="eyebrow">side A</span>
      </div>
      <h1>Drop a link.<br /><em>File a record.</em></h1>
      <p class="hero-copy">
        Paste a track from the allowed shops. The crate downloads the audio,
        writes the tags, and files it where Navidrome and Soulseek can find it.
      </p>
    </section>

    <section class="request card" aria-labelledby="request-title">
      <div class="request-head">
        <h2 id="request-title">Request slip</h2>
        <span>No. {requestNo}</span>
      </div>

      <form onsubmit={submit}>
        <label class="field field--url">
          <span>Link</span>
          <input
            class="input"
            type="url"
            bind:value={url}
            placeholder="https://..."
            autocomplete="off"
            spellcheck="false"
            required
          />
        </label>
        <p class="hint">{siteLabels.join(' · ')} · https only</p>

        <div class="request-foot">
          <p class="hint">
            Read the sleeve first: nothing enters the crate until you confirm.
          </p>
          <button class="button" type="submit" disabled={busy}>
            {busy ? 'Reading…' : 'Read the sleeve'}
          </button>
        </div>

        {#if error}
          <p class="error" role="alert">{error}</p>
        {/if}
        {#if message}
          <p class="notice" role="status">{message}</p>
        {/if}
      </form>
    </section>

    {#if inspection}
      <ConfirmDialog
        {inspection}
        busy={confirming}
        error={confirmError}
        onconfirm={confirm}
        oncancel={closeDialog}
      />
    {/if}

    {#if running}
      <section class="now card" aria-labelledby="now-title">
        <div class="now-art">
          <Record
            progress={running.progress}
            spinning={running.status === 'running'}
          />
        </div>
        <div class="now-copy">
          <p class="eyebrow">
            {running.status === 'cancelling' ? 'Lifting the needle' : 'Now spinning'}
          </p>
          <h2 id="now-title">{running.title || 'A new pressing'}</h2>
          <p class="now-byline">
            {running.artist || running.host} · {running.format.toUpperCase()}
          </p>
          <div class="bar" aria-hidden="true">
            <span style={`width:${Math.min(100, Math.max(0, running.progress))}%`}></span>
          </div>
          <div class="now-meta">
            <span>{Math.round(running.progress)}%</span>
            <span>{running.speed ?? ''}</span>
            <span>{running.eta ? `eta ${running.eta}` : ''}</span>
          </div>
          <button
            class="ticket"
            type="button"
            onclick={() => cancel(running.id)}
            disabled={running.status === 'cancelling'}
          >
            Lift the needle
          </button>
        </div>
      </section>
    {/if}

    <section aria-labelledby="crate-title">
      <div class="section-head">
        <h2 id="crate-title">The crate</h2>
        <span>{queue.length} waiting</span>
      </div>
      {#if blocks.length === 0}
        <p class="empty">The crate is empty. Drop the first record.</p>
      {:else}
        <div class="queue">
          {#each blocks as block (block.kind === 'collection' ? block.id : block.job.id)}
            {#if block.kind === 'collection'}
              <CollectionSleeve
                {block}
                oncancel={cancel}
                onretry={retry}
                onresolve={resolve}
                oncancelAll={cancelAll}
              />
            {:else}
              <JobCard
                job={block.job}
                oncancel={cancel}
                onretry={retry}
                onresolve={resolve}
              />
            {/if}
          {/each}
        </div>
      {/if}
    </section>

    {#if filed.length > 0}
      <section class="filed" aria-labelledby="filed-title">
        <div class="section-head">
          <h2 id="filed-title">Filed</h2>
          <a
            href={config.publicNavidromeUrl}
            target="_blank"
            rel="noreferrer">Open Navidrome</a
          >
        </div>
        <ul>
          {#each filed as job (job.id)}
            <li>
              <span class="dot" aria-hidden="true"></span>
              <div>
                <strong>{job.title || 'Untitled pressing'}</strong>
                <small>
                  {job.artist || job.host}{#if job.album} · {job.album}{/if} ·
                  {job.note ?? job.file_path}
                </small>
              </div>
              <time datetime={new Date(job.finished_at ?? job.created_at).toISOString()}>
                {dateLabel(job.finished_at ?? job.created_at)}
              </time>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  </main>

  <footer class="footer">
    <span>Crate Drop · a private pressing</span>
    <span>audio stays in the house · Navidrome + Soulseek</span>
  </footer>
</div>

<style>
  .hero {
    margin: 34px 0 26px;
  }

  .hero-kicker {
    display: flex;
    justify-content: space-between;
    gap: 14px;
    margin-bottom: 8px;
  }

  h1 {
    font-family: var(--font-display);
    font-size: clamp(44px, 7.4vw, 82px);
    font-weight: 400;
    line-height: 0.88;
    letter-spacing: 0.01em;
  }

  h1 em {
    color: var(--rust);
    font-style: normal;
  }

  .hero-copy {
    max-width: 56ch;
    margin: 16px 0 0;
    color: var(--ink-soft);
    font-size: 15px;
    line-height: 1.55;
  }

  .request {
    padding: 18px 20px 20px;
  }

  .request-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 14px;
    padding-bottom: 8px;
    border-bottom: 2px solid var(--ink);
  }

  .request-head h2 {
    font-family: var(--font-display);
    font-size: 28px;
    font-weight: 400;
    line-height: 1;
  }

  .request-head span {
    color: var(--ink-soft);
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .request-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-top: 14px;
  }

  .now {
    display: grid;
    grid-template-columns: 210px minmax(0, 1fr);
    align-items: center;
    gap: 24px;
    padding: 20px 22px;
    margin-top: 24px;
  }

  .now-art {
    display: grid;
    place-items: center;
  }

  .now-copy h2 {
    margin-top: 4px;
    font-family: var(--font-display);
    font-size: 30px;
    font-weight: 400;
    line-height: 1.05;
    overflow-wrap: anywhere;
  }

  .now-byline {
    margin: 4px 0 14px;
    color: var(--ink-soft);
    font-size: 13px;
  }

  .now-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    margin: 7px 0 12px;
    color: var(--ink-soft);
    font-size: 11px;
    letter-spacing: 0.04em;
  }

  .queue {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }

  .filed ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .filed li {
    display: grid;
    grid-template-columns: 12px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
  }

  .dot {
    width: 10px;
    height: 10px;
    background: var(--avocado);
    border: 1px solid var(--ink);
  }

  .filed strong {
    display: block;
    font-family: var(--font-display);
    font-size: 18px;
    font-weight: 400;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }

  .filed small {
    display: block;
    margin-top: 2px;
    color: var(--ink-soft);
    font-size: 11px;
    overflow-wrap: anywhere;
  }

  .filed time {
    color: var(--ink-soft);
    font-size: 10px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  @media (max-width: 820px) {
    .queue {
      grid-template-columns: 1fr;
    }

    .now {
      grid-template-columns: 170px minmax(0, 1fr);
      gap: 18px;
    }
  }

  @media (max-width: 560px) {
    .request-foot {
      align-items: flex-start;
      flex-direction: column;
    }

    .request-foot .button {
      width: 100%;
    }

    .now {
      grid-template-columns: 1fr;
      justify-items: start;
    }

    .now-art {
      width: 180px;
    }

    .filed li {
      grid-template-columns: 10px minmax(0, 1fr);
    }

    .filed time {
      display: none;
    }
  }
</style>
