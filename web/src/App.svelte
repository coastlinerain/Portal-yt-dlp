<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError, type Config, type Job } from './api';
  import CrateMark from './CrateMark.svelte';
  import Login from './Login.svelte';
  import Portal from './Portal.svelte';

  let auth = $state<'loading' | 'in' | 'out'>('loading');
  let jobs = $state<Job[]>([]);
  let config = $state<Config | null>(null);
  let source: EventSource | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;

  async function boot(): Promise<void> {
    config = await api.config();
    const result = await api.jobs();
    jobs = result.jobs;
  }

  function stopLive(): void {
    source?.close();
    source = null;
    if (poll) {
      clearInterval(poll);
      poll = null;
    }
  }

  function connect(): void {
    stopLive();
    source = new EventSource('/api/events');
    source.onopen = () => {
      if (poll) {
        clearInterval(poll);
        poll = null;
      }
    };
    source.onmessage = (event) => {
      const job = JSON.parse(event.data) as Job;
      jobs = jobs.some((entry) => entry.id === job.id)
        ? jobs.map((entry) => (entry.id === job.id ? job : entry))
        : [job, ...jobs];
    };
    source.onerror = () => {
      source?.close();
      source = null;
      if (!poll) {
        poll = setInterval(() => {
          void refresh();
        }, 4000);
      }
    };
  }

  async function refresh(): Promise<void> {
    try {
      const result = await api.jobs();
      jobs = result.jobs;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        stopLive();
        auth = 'out';
      }
    }
  }

  async function handleLogin(password: string): Promise<void> {
    await api.login(password);
    await boot();
    auth = 'in';
    connect();
  }

  function handleLogout(): void {
    void api.logout().catch(() => undefined);
    stopLive();
    jobs = [];
    config = null;
    auth = 'out';
  }

  onMount(() => {
    void (async () => {
      try {
        const me = await api.me();
        if (me.authenticated) {
          await boot();
          auth = 'in';
          connect();
        } else {
          auth = 'out';
        }
      } catch {
        auth = 'out';
      }
    })();

    return () => stopLive();
  });
</script>

{#if auth === 'loading'}
  <div class="boot">
    <CrateMark size={64} />
    <p>Tuning the receiver…</p>
  </div>
{:else if auth === 'out'}
  <Login onlogin={handleLogin} />
{:else}
  {#if config}
    <Portal
      jobs={jobs}
      {config}
      onlogout={handleLogout}
      onchanged={() => void refresh()}
    />
  {/if}
{/if}
