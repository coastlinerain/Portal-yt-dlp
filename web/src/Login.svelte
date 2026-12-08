<script lang="ts">
  import { ApiError } from './api';
  import CrateMark from './CrateMark.svelte';

  let {
    onlogin,
  }: { onlogin: (password: string) => Promise<void> } = $props();

  let password = $state('');
  let error = $state('');
  let busy = $state(false);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    error = '';
    busy = true;
    try {
      await onlogin(password);
    } catch (cause) {
      error =
        cause instanceof ApiError
          ? cause.message
          : 'The crate did not answer. Try again.';
    } finally {
      busy = false;
    }
  }
</script>

<main class="login">
  <div class="login-disc" aria-hidden="true"></div>

  <section class="sleeve">
    <div class="sleeve-top">
      <span class="eyebrow">Private pressing · side A</span>
      <span class="staff-stamp">Staff only</span>
    </div>

    <div class="brand">
      <CrateMark size={66} />
      <div>
        <h1>Crate Drop</h1>
        <p>Records are filed by hand.<br />Links are filed here.</p>
      </div>
    </div>

    <form onsubmit={submit}>
      <label for="password">Staff password</label>
      <input
        id="password"
        type="password"
        bind:value={password}
        autocomplete="current-password"
        required
      />
      {#if error}
        <p class="error" role="alert">{error}</p>
      {/if}
      <button class="button" type="submit" disabled={busy}>
        {busy ? 'Checking the list…' : 'Open the crate'}
      </button>
    </form>

    <p class="foot">LAN / Tailscale only · no public door</p>
  </section>
</main>

<style>
  .login {
    position: relative;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 28px 18px;
    overflow: hidden;
  }

  .login-disc {
    position: absolute;
    width: min(110vmin, 980px);
    aspect-ratio: 1;
    border: 2px solid rgb(43 29 20 / 0.16);
    border-radius: 50%;
    background: repeating-radial-gradient(
      circle at 50% 50%,
      transparent 0 30px,
      rgb(43 29 20 / 0.055) 30px 32px
    );
    pointer-events: none;
    transform: translate(34%, -22%);
  }

  .sleeve {
    position: relative;
    width: min(100%, 560px);
    padding: 28px 30px 24px;
    background: var(--paper-2);
    border: 3px solid var(--ink);
    box-shadow: 9px 9px 0 var(--ink);
  }

  .sleeve::after {
    content: '';
    position: absolute;
    inset: 10px;
    border: 1px dashed rgb(43 29 20 / 0.28);
    pointer-events: none;
  }

  .sleeve-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 14px;
    border-bottom: 2px solid var(--ink);
  }

  .eyebrow {
    font-size: 11px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }

  .staff-stamp {
    display: inline-block;
    border: 2px solid var(--rust);
    padding: 3px 8px;
    color: var(--rust);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    transform: rotate(-4deg);
    white-space: nowrap;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 16px;
    margin: 24px 0 22px;
  }

  h1 {
    margin: 0;
    font-family: var(--font-display);
    font-size: clamp(40px, 8vw, 58px);
    font-weight: 400;
    line-height: 0.95;
    letter-spacing: 0.01em;
  }

  .brand p {
    margin: 6px 0 0;
    color: var(--ink-soft);
    font-size: 15px;
    line-height: 1.35;
  }

  form {
    display: grid;
    gap: 8px;
  }

  label {
    font-size: 11px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }

  input {
    width: 100%;
    border: 2px solid var(--ink);
    background: var(--paper);
    padding: 11px 12px;
    color: var(--ink);
    font-family: var(--font-mono);
    font-size: 17px;
  }

  input:focus-visible {
    outline: 3px solid var(--rust);
    outline-offset: 2px;
  }

  .button {
    margin-top: 10px;
  }

  .error {
    margin: 2px 0 0;
    color: var(--rust-dark);
    font-size: 14px;
  }

  .foot {
    margin: 22px 0 0;
    padding-top: 14px;
    border-top: 1px solid var(--line);
    color: var(--ink-soft);
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  @media (max-width: 420px) {
    .sleeve {
      padding: 22px 20px 20px;
      box-shadow: 6px 6px 0 var(--ink);
    }

    .brand {
      gap: 12px;
    }

    .login-disc {
      opacity: 0.65;
    }
  }
</style>
