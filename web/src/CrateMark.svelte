<script lang="ts">
  let { size = 54 }: { size?: number } = $props();
</script>

<svg
  class="crate-mark"
  width={size}
  height={size}
  viewBox="0 0 64 64"
  aria-hidden="true"
>
  <rect
    x="3"
    y="12"
    width="58"
    height="44"
    fill="var(--paper-2)"
    stroke="var(--ink)"
    stroke-width="3"
  />
  <line x1="3" y1="26" x2="61" y2="26" stroke="var(--ink)" stroke-width="2" />
  <line x1="3" y1="42" x2="61" y2="42" stroke="var(--ink)" stroke-width="2" />
  <line x1="17" y1="12" x2="17" y2="56" stroke="var(--ink)" stroke-width="2" />
  <line x1="47" y1="12" x2="47" y2="56" stroke="var(--ink)" stroke-width="2" />
  <circle cx="32" cy="34" r="13" fill="var(--ink)" />
  <circle
    cx="32"
    cy="34"
    r="9"
    fill="none"
    stroke="var(--paper)"
    stroke-width="1"
    opacity="0.8"
  />
  <circle cx="32" cy="34" r="3" fill="var(--mustard)" />
</svg>
