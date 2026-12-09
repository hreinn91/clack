export function linkTitle(address: string, label: string | null): string {
  return label && label !== address ? `${label}\n${address}` : address;
}

/** Use the same native tooltip as Clack's buttons, including for links added mid-reply. */
export function installLinkTitles(): void {
  const titles = new WeakMap<Element, { original: string | null; displayed: string }>();
  document.addEventListener('mouseover', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest('a[href]');
    if (!(link instanceof HTMLAnchorElement)) return;

    // A titled image or icon takes precedence over its link in a native tooltip.
    const child = target.closest('[title]');
    const owner = child && link.contains(child) ? child : link;
    const previous = titles.get(owner);
    const current = owner.getAttribute('title');
    const original = previous && current === previous.displayed ? previous.original : current;
    const displayed = linkTitle(link.href, original);
    if (displayed !== current) owner.setAttribute('title', displayed);
    titles.set(owner, { original, displayed });
  });
}
