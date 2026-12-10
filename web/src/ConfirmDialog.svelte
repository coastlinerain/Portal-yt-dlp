<script lang="ts">
  import { onMount } from 'svelte';
  import type { CreateJob, InspectEntry, Inspection } from './api';

  let {
    inspection,
    busy,
    error,
    onconfirm,
    oncancel,
  }: {
    inspection: Inspection;
    busy: boolean;
    error: string;
    onconfirm: (values: CreateJob) => void;
    oncancel: () => void;
  } = $props();

  let element: HTMLDialogElement | undefined = $state();
  let artist = $state('');
  let album = $state('');
  let title = $state('');
  let format = $state<'opus' | 'mp3'>('opus');

  let selected = $state<string | null>(null);

  function keyOf(entry: InspectEntry): string {
    return entry.id || entry.url;
  }

  const selectedEntry = $derived(
    inspection.entries.find((entry) => keyOf(entry) === selected) ?? null,
  );

  onMount(() => {
    const focus = inspection.focusId;
    const match = inspection.entries.find((entry) => keyOf(entry) === focus);
    selected =
      inspection.kind === 'video'
        ? (inspection.entries[0] ? keyOf(inspection.entries[0]) : null)
        : (match ? keyOf(match) : null);
    element?.showModal();
  });

  function mmss(seconds: number | null): string {
    if (seconds === null || !Number.isFinite(seconds)) return '';
    const total = Math.round(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function close(event: Event): void {
    event.preventDefault();
    oncancel();
  }

  function backdrop(event: MouseEvent): void {
    if (event.target === element) oncancel();
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (!selectedEntry || busy) return;
    onconfirm({
      url: selectedEntry.url,
      artist: artist.trim() || undefined,
      album: album.trim() || undefined,
      title: title.trim() || undefined,
      format,
    });
  }
</script>

<dialog
  bind:this={element}
  class="sheet"
  aria-labelledby="confirm-title"
  oncancel={close}
  onclick={backdrop}
>
  <form class="slip" onsubmit={submit}>
    <header class="slip-head">
      <div>
        <p class="eyebrow">Request slip</p>
        <h2 id="confirm-title">{inspection.title}</h2>
        <p class="byline">
          {inspection.uploader ?? 'Unknown'} · {inspection.kind === 'playlist'
            ? 'playlist'
            : 'track'}
        </p>
      </div>
      <span class="count">
        {inspection.count}
        {inspection.count === 1 ? 'track' : 'tracks'}{#if inspection.truncated}
          · first {inspection.count} of {inspection.sourceCount}
        {/if}
      </span>
    </header>

    <div class="body">
      <div class="art">
        {#if inspection.cover}
          <img src={inspection.cover} alt="" />
        {:else}
          <span>no sleeve art</span>
        {/if}
      </div>

      <div class="details">
        <p class="runtime">
          {inspection.kind === 'playlist' ? 'total ' : ''}
          {mmss(inspection.duration) || 'length unknown'}
        </p>

        <label class="field">
          <span>Format</span>
          <select bind:value={format}>
            <option value="opus">Opus</option>
            <option value="mp3">MP3</option>
          </select>
        </label>
        <label class="field">
          <span>Artist <small>optional</small></span>
          <input bind:value={artist} maxlength="200" autocomplete="off" />
        </label>
        <label class="field">
          <span>Album <small>optional</small></span>
          <input bind:value={album} maxlength="200" autocomplete="off" />
        </label>
        <label class="field">
          <span>Title <small>optional</small></span>
          <input bind:value={title} maxlength="200" autocomplete="off" />
        </label>
        <p class="hint">Empty fields keep the source metadata.</p>
      </div>
    </div>

    {#if inspection.kind === 'playlist'}
      <fieldset class="tracks">
        <legend>Pick one track</legend>
        {#each inspection.entries as entry (keyOf(entry))}
          <label class="row" class:selected={selected === keyOf(entry)}>
            <input
              type="radio"
              name="track"
              value={keyOf(entry)}
              bind:group={selected}
            />
            <span class="idx">{entry.index}</span>
            <span class="name">{entry.title}</span>
            <span class="time">{mmss(entry.duration)}</span>
          </label>
        {/each}
      </fieldset>
      <p class="hint">
        Whole-list drops arrive in the next crate; for now pick one.
      </p>
    {/if}

    {#if error}
      <p class="error" role="alert">{error}</p>
    {/if}

    <footer class="actions">
      <button class="ticket" type="button" onclick={oncancel} disabled={busy}>
        Put it back
      </button>
      <button class="button" type="submit" disabled={busy || !selectedEntry}>
        {busy ? 'Filing…' : 'Drop this record'}
      </button>
    </footer>
  </form>
</dialog>

<style>
  .sheet {
    width: min(680px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    padding: 0;
    border: 2px solid var(--ink);
    background: var(--paper-2);
    color: var(--ink);
    box-shadow: 8px 8px 0 var(--ink);
    font-family: var(--font-mono);
  }

  .sheet::backdrop {
    background: rgb(43 29 20 / 55%);
  }

  .slip {
    display: grid;
    gap: 14px;
    padding: 18px 20px 20px;
    overflow-y: auto;
    max-height: calc(100vh - 36px);
  }

  .slip-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 14px;
    padding-bottom: 8px;
    border-bottom: 2px solid var(--ink);
  }

  h2 {
    margin: 2px 0 0;
    font-family: var(--font-display);
    font-size: 28px;
    font-weight: 400;
    line-height: 1.05;
    overflow-wrap: anywhere;
  }

  .byline {
    margin: 2px 0 0;
    color: var(--ink-soft);
    font-size: 12px;
  }

  .count {
    color: var(--ink-soft);
    font-size: 10px;
    letter-spacing: 0.08em;
    text-align: right;
    text-transform: uppercase;
    white-space: nowrap;
  }

  .body {
    display: grid;
    grid-template-columns: 170px minmax(0, 1fr);
    gap: 16px;
    align-items: start;
  }

  .art img,
  .art span {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    object-fit: cover;
    border: 2px solid var(--ink);
    background: var(--paper-3);
  }

  .art span {
    display: grid;
    place-items: center;
    color: var(--ink-soft);
    font-size: 10px;
    text-align: center;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  .details {
    display: grid;
    gap: 8px;
    min-width: 0;
  }

  .runtime {
    margin: 0;
    color: var(--ink-soft);
    font-size: 11px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .tracks {
    display: grid;
    max-height: 220px;
    overflow-y: auto;
    margin: 0;
    padding: 6px;
    border: 2px solid var(--ink);
    background: var(--paper);
  }

  .tracks legend {
    padding: 0 6px;
    color: var(--ink-soft);
    font-size: 10px;
    letter-spacing: 0.13em;
    text-transform: uppercase;
  }

  .row {
    display: grid;
    grid-template-columns: 18px 24px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    padding: 6px 4px;
    cursor: pointer;
    border-bottom: 1px solid var(--line, #cbb994);
  }

  .row.selected {
    background: var(--mustard);
  }

  .row input {
    accent-color: var(--rust);
    margin: 0;
  }

  .idx,
  .time {
    color: var(--ink-soft);
    font-size: 10px;
  }

  .name {
    overflow-wrap: anywhere;
    font-size: 13px;
  }

  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding-top: 4px;
  }

  @media (max-width: 560px) {
    .body {
      grid-template-columns: 1fr;
    }

    .art {
      width: 150px;
    }

    .actions {
      align-items: stretch;
      flex-direction: column-reverse;
    }
  }
</style>
