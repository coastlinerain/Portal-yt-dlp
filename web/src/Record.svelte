<script lang="ts">
  let {
    progress = 0,
    spinning = false,
  }: { progress?: number; spinning?: boolean } = $props();

  const grooves = Array.from({ length: 15 }, (_, index) => 32 + index * 4.4);
  const radius = 92;
  const circumference = 2 * Math.PI * radius;
  const clamped = $derived(Math.min(100, Math.max(0, progress)));
  const dash = $derived((clamped / 100) * circumference);
</script>

<svg
  class="record"
  class:spinning
  viewBox="0 0 220 220"
  role="img"
  aria-label={`Download progress ${Math.round(clamped)} percent`}
>
  <circle
    cx="110"
    cy="110"
    r="106"
    fill="var(--paper-2)"
    stroke="var(--ink)"
    stroke-width="3"
  />
  <g class="disc">
    <circle cx="110" cy="110" r="98" fill="var(--ink)" />
    {#each grooves as groove, index}
      <circle
        cx="110"
        cy="110"
        r={groove}
        fill="none"
        stroke="var(--paper)"
        stroke-width={index % 5 === 0 ? 1.3 : 0.6}
        opacity={index % 5 === 0 ? 0.32 : 0.16}
      />
    {/each}
    <circle
      cx="110"
      cy="110"
      r="30"
      fill="var(--mustard)"
      stroke="var(--ink)"
      stroke-width="2"
    />
    <circle cx="110" cy="110" r="4" fill="var(--paper)" stroke="var(--ink)" stroke-width="1.5" />
  </g>
  <circle
    cx="110"
    cy="110"
    r={radius}
    fill="none"
    stroke="var(--paper-3)"
    stroke-width="7"
  />
  <circle
    cx="110"
    cy="110"
    r={radius}
    fill="none"
    stroke="var(--rust)"
    stroke-width="7"
    stroke-dasharray={`${dash} ${circumference}`}
    transform="rotate(-90 110 110)"
  />
</svg>

<style>
  .record {
    display: block;
    width: min(220px, 100%);
    height: auto;
    filter: drop-shadow(4px 4px 0 rgb(43 29 20 / 0.25));
  }

  .disc {
    transform-origin: 110px 110px;
    animation: spin 5s linear infinite;
    animation-play-state: paused;
  }

  .record.spinning .disc {
    animation-play-state: running;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .disc {
      animation: none;
    }
  }
</style>
