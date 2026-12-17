<script lang="ts">
  // Git's history, as `git log` lists it: commits on a line (git's commit
  // mark), each with its message. (Changes has git's branch.)
  let { size = 15 }: { size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
  <path d="M4.5 1v2.3M4.5 6.7v2.6M4.5 12.7V15" />
  <circle cx="4.5" cy="5" r="1.7" />
  <circle cx="4.5" cy="11" r="1.7" />
  <path d="M9 5h5.5M9 11h4" />
</svg>
