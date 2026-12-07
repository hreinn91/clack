<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  // A picture over the whole window: it starts fitted to the window, the
  // wheel or a pinch zooms, dragging moves it, a double click goes between
  // fitted and its own size, Esc or a click beside it closes. With several
  // (the pictures attached to one message), the arrows at the sides and the
  // left and right keys go from one to the next. Diagrams and attached
  // pictures both open in it.
  let {
    src,
    label,
    width,
    height,
    count = 1,
    index = 0,
    onstep,
    actions,
    hint = '',
    maxFit = 1,
    onclose,
  }: {
    /** Where the picture is; empty while it is still being made. */
    src: string;
    /** Its name, for the bar and for screen readers. */
    label: string;
    /** Its own size, when known before it loads (a diagram); otherwise read from the picture. */
    width?: number;
    height?: number;
    count?: number;
    index?: number;
    /** Goes to the picture before (-1) or after (1). */
    onstep?: (delta: -1 | 1) => void;
    /** More buttons for the bar (downloads). */
    actions?: Snippet;
    /** A line at the foot (on a touch screen: how to copy or save it). */
    hint?: string;
    /**
     * How much fitting it to the window may enlarge it: a photo or a
     * screenshot not at all (it would only get blurred), a diagram, drawn
     * as lines, up to twice its size.
     */
    maxFit?: number;
    onclose: () => void;
  } = $props();

  const MIN = 0.05;
  const MAX = 8;

  let stage = $state<HTMLElement>();
  let natural = $state({ width: 0, height: 0 });
  let loaded = $state(false);
  let failed = $state(false);
  let scale = $state(1);
  let x = $state(0);
  let y = $state(0);
  let fitted = 1;
  /** Where each pointer on the stage is, for dragging and pinching. */
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { distance: number; scale: number } | null = null;
  /** Whether the pointer moved since it went down: a drag is not a click beside the picture. */
  let moved = false;

  const several = $derived(count > 1 && !!onstep);

  /** Shown over everything, outside the chat's own layout. */
  function portal(node: HTMLElement) {
    document.body.append(node);
    return { destroy: () => node.remove() };
  }

  onMount(() => {
    const before = document.activeElement as HTMLElement | null;
    stage?.focus();
    return () => before?.focus?.({ preventScroll: true });
  });

  // Another picture (or a diagram's picture made at last): it is fitted once it has loaded.
  $effect(() => {
    void src;
    loaded = false;
    failed = false;
    if (width && height) natural = { width, height };
  });

  function onload(event: Event) {
    const img = event.currentTarget as HTMLImageElement;
    if (!width || !height) natural = { width: img.naturalWidth || 1, height: img.naturalHeight || 1 };
    loaded = true;
    fit();
  }

  function fit() {
    if (!stage || !natural.width) return;
    const room = { width: stage.clientWidth - 48, height: stage.clientHeight - 48 };
    fitted = Math.min(room.width / natural.width, room.height / natural.height, maxFit);
    scale = fitted;
    x = (stage.clientWidth - natural.width * scale) / 2;
    y = (stage.clientHeight - natural.height * scale) / 2;
  }

  /** Zooms to `next`, keeping the point (px, py) of the stage where it is. */
  function zoomTo(next: number, px = (stage?.clientWidth ?? 0) / 2, py = (stage?.clientHeight ?? 0) / 2) {
    const clamped = Math.min(MAX, Math.max(MIN, next));
    x = px - ((px - x) * clamped) / scale;
    y = py - ((py - y) * clamped) / scale;
    scale = clamped;
  }

  function onwheel(event: WheelEvent) {
    event.preventDefault();
    const box = stage!.getBoundingClientRect();
    // Trackpad pinches arrive as wheel events with Ctrl held, and in finer steps.
    const step = event.ctrlKey ? 0.01 : 0.0015;
    zoomTo(scale * Math.exp(-event.deltaY * step), event.clientX - box.left, event.clientY - box.top);
  }

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0) return;
    if (!pointers.size) moved = false;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { distance: Math.hypot(a!.x - b!.x, a!.y - b!.y), scale };
    }
  }

  function onpointermove(event: PointerEvent) {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const now = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, now);
    if (Math.abs(now.x - last.x) + Math.abs(now.y - last.y) > 0) moved = true;
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const box = stage!.getBoundingClientRect();
      const middle = { x: (a!.x + b!.x) / 2 - box.left, y: (a!.y + b!.y) / 2 - box.top };
      zoomTo((pinch.scale * Math.hypot(a!.x - b!.x, a!.y - b!.y)) / pinch.distance, middle.x, middle.y);
    } else if (pointers.size === 1) {
      x += now.x - last.x;
      y += now.y - last.y;
    }
  }

  function onpointerup(event: PointerEvent) {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    } else if (event.key === '+' || event.key === '=') zoomTo(scale * 1.25);
    else if (event.key === '-') zoomTo(scale / 1.25);
    else if (event.key === '0') fit();
    else if (several && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      // With several pictures, left and right go from one to the next; up and down still move it.
      event.preventDefault();
      onstep!(event.key === 'ArrowLeft' ? -1 : 1);
    } else if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      const step = 60;
      if (event.key === 'ArrowLeft') x += step;
      else if (event.key === 'ArrowRight') x -= step;
      else if (event.key === 'ArrowUp') y += step;
      else y -= step;
    }
  }
</script>

<svelte:window onresize={fit} />

<div class="viewer" role="dialog" aria-modal="true" aria-label={label} use:portal>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="stage"
    role="application"
    aria-label={`${label}: scroll or pinch to zoom, drag to move${several ? ', left and right for the others' : ''}, Escape to close`}
    tabindex="0"
    bind:this={stage}
    {onwheel}
    {onpointerdown}
    {onpointermove}
    {onpointerup}
    onpointercancel={onpointerup}
    {onkeydown}
    ondblclick={() => (Math.abs(scale - fitted) < 0.01 ? zoomTo(1) : fit())}
    onclick={(event) => {
      if (event.target === event.currentTarget && event.detail === 1 && !moved) onclose();
    }}
  >
    {#if src && !failed}
      {#key src}
        <img
          {src}
          alt={label}
          draggable="false"
          class:shown={loaded}
          style:width={`${natural.width * scale}px`}
          style:height={`${natural.height * scale}px`}
          style:transform={`translate(${x}px, ${y}px)`}
          {onload}
          onerror={() => (failed = true)}
        />
      {/key}
    {/if}
    {#if failed}
      <p class="failed">This picture could not be loaded.</p>
    {:else if !loaded}
      <span class="spinner"></span>
    {/if}
  </div>

  {#if several}
    <button class="step previous" aria-label="Previous picture" title="Previous (←)" onclick={() => onstep!(-1)}>
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>
    </button>
    <button class="step next" aria-label="Next picture" title="Next (→)" onclick={() => onstep!(1)}>
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3l5 5-5 5" /></svg>
    </button>
  {/if}

  <div class="bar">
    <span class="name" title={label}>{label}</span>
    {#if several}<span class="place">{index + 1} of {count}</span>{/if}
    <span class="sep"></span>
    <button title="Zoom out (−)" aria-label="Zoom out" onclick={() => zoomTo(scale / 1.25)}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 8h10" /></svg>
    </button>
    <button class="percent" title="Fit to the window (0)" onclick={fit}>{Math.round(scale * 100)}%</button>
    <button title="Zoom in (+)" aria-label="Zoom in" onclick={() => zoomTo(scale * 1.25)}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 8h10M8 3v10" /></svg>
    </button>
    {#if actions}
      <span class="sep"></span>
      {@render actions()}
    {/if}
    <span class="sep"></span>
    <button title="Close (Esc)" aria-label="Close" onclick={onclose}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </button>
  </div>
  {#if hint}<p class="hint">{hint}</p>{/if}
</div>

<style>
  .viewer {
    position: fixed;
    inset: 0;
    z-index: 80;
    background: color-mix(in srgb, var(--bg) 88%, #000);
  }

  .stage {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    overflow: hidden;
    cursor: grab;
    touch-action: none;
  }

  .stage:active {
    cursor: grabbing;
  }

  .stage:focus {
    outline: none;
  }

  img {
    position: absolute;
    top: 0;
    left: 0;
    max-width: none;
    border-radius: 6px;
    box-shadow: 0 8px 40px rgb(0 0 0 / 35%);
    user-select: none;
    /* A long press on a phone offers the system's own Copy and Save. */
    -webkit-touch-callout: default;
    opacity: 0;
  }

  /* Only once it has its size, so it does not flash in the corner first. */
  img.shown {
    opacity: 1;
  }

  .failed {
    margin: 0;
    color: var(--muted);
  }

  .step {
    position: absolute;
    top: 50%;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    margin-top: -22px;
    border: 1px solid var(--border);
    border-radius: 50%;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
  }

  .step:hover {
    background: var(--hover);
  }

  .previous {
    left: 16px;
  }

  .next {
    right: 16px;
  }

  .bar {
    position: absolute;
    top: calc(12px + env(safe-area-inset-top));
    right: 12px;
    display: flex;
    align-items: center;
    gap: 2px;
    max-width: calc(100vw - 24px);
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    box-shadow: var(--shadow);
  }

  .name {
    min-width: 0;
    max-width: 280px;
    padding: 0 6px 0 8px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 13px;
    font-weight: 600;
  }

  .place {
    flex: none;
    padding-right: 4px;
    color: var(--muted);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }

  .bar :global(button),
  .bar :global(a) {
    display: grid;
    flex: none;
    place-items: center;
    min-width: 32px;
    height: 32px;
    padding: 0 6px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--text);
    font-size: 12.5px;
    font-weight: 700;
    text-decoration: none;
  }

  .bar :global(button:hover),
  .bar :global(a:hover) {
    background: var(--hover);
  }

  .percent {
    min-width: 52px !important;
    font-variant-numeric: tabular-nums;
  }

  .sep {
    flex: none;
    width: 1px;
    height: 20px;
    margin: 0 4px;
    background: var(--border);
  }

  .hint {
    position: absolute;
    bottom: calc(16px + env(safe-area-inset-bottom));
    left: 50%;
    margin: 0;
    padding: 6px 12px;
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font-size: 13px;
    white-space: nowrap;
    transform: translateX(-50%);
    pointer-events: none;
  }

  /* On a phone the name gives way to the buttons. */
  @media (max-width: 520px) {
    .name {
      max-width: 120px;
    }

    .step {
      width: 38px;
      height: 38px;
      margin-top: -19px;
    }

    .previous {
      left: 8px;
    }

    .next {
      right: 8px;
    }
  }
</style>
