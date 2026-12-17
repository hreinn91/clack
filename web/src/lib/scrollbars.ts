/**
 * Whether this browser's scrollbars take room beside what they scroll
 * (Windows, Linux, and a Mac set to always show them or with a mouse plugged
 * in), rather than showing over it only while scrolling (a Mac's usual ones,
 * phones). Marked on the page as `classic-scrollbars`: the sidebar then keeps
 * its scrollbars out of sight until it is pointed at (App.svelte), as a Mac
 * does by itself. macOS can switch kinds while Clack is open (a mouse plugged
 * in), so this is looked at again when the window comes back to the front.
 */
export function installScrollbarKind(): void {
  const look = () => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;top:-200px;width:100px;height:100px;overflow:scroll;visibility:hidden';
    document.body.append(probe);
    const classic = probe.offsetWidth - probe.clientWidth > 0;
    probe.remove();
    document.documentElement.classList.toggle('classic-scrollbars', classic);
  };
  look();
  window.addEventListener('focus', look);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') look();
  });
}
