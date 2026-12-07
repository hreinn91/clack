<script lang="ts">
  import { onMount } from 'svelte';
  import { diagramName, diagramPng, diagramSize, saveFile, standaloneSvg } from '../lib/diagrams';
  import PictureViewer from './PictureViewer.svelte';

  // A diagram over the whole window (see PictureViewer), with downloads as
  // PNG and SVG. On a touch screen it is shown as a PNG, so a long press
  // offers the system's own Copy and Save, which work even where the page
  // cannot copy pictures.
  let { svg, source, onclose }: { svg: string; source: string; onclose: () => void } = $props();

  const touch = matchMedia('(pointer: coarse)').matches;
  const natural = $derived(diagramSize(svg));
  let url = $state('');

  onMount(() => {
    let made = '';
    const ready = touch
      ? diagramPng(svg, 3).then((blob) => (made = URL.createObjectURL(blob)))
      : Promise.resolve((made = URL.createObjectURL(new Blob([standaloneSvg(svg)], { type: 'image/svg+xml' }))));
    void ready.then((done) => (url = done));
    return () => {
      if (made) URL.revokeObjectURL(made);
    };
  });

  async function downloadPng() {
    saveFile(await diagramPng(svg, 3), diagramName(source, 'png'));
  }

  function downloadSvg() {
    saveFile(new Blob([standaloneSvg(svg)], { type: 'image/svg+xml' }), diagramName(source, 'svg'));
  }
</script>

<PictureViewer
  src={url}
  label="Diagram"
  width={natural.width}
  height={natural.height}
  maxFit={2}
  hint={touch ? 'Press and hold the diagram to copy or save it.' : ''}
  {onclose}
>
  {#snippet actions()}
    <button title="Download as PNG" onclick={downloadPng}>PNG</button>
    <button title="Download as SVG" onclick={downloadSvg}>SVG</button>
  {/snippet}
</PictureViewer>
