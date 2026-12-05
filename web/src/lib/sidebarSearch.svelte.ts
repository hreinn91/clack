// In Edit mode the search input keeps focus while the file list handles selection.
export class SidebarSearch {
  list = $state.raw<{ count: () => number; choose: (index: number) => void }>();
  private index = $state(0);

  get picked() {
    return Math.min(this.index, (this.list?.count() ?? 0) - 1);
  }

  get activeId() {
    return this.picked < 0 ? undefined : `sidebar-match-${this.picked}`;
  }

  connect(count: () => number, choose: (index: number) => void) {
    const list = { count, choose };
    this.list = list;
    this.index = 0;
    // A narrower query starts at the top even if the previous list was scrolled.
    document.getElementById('sidebar-match-0')?.scrollIntoView({ block: 'nearest' });
    return () => {
      if (this.list === list) this.list = undefined;
    };
  }

  point(index: number) {
    this.index = index;
  }

  key(event: KeyboardEvent) {
    const count = this.list?.count() ?? 0;
    if (!count || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      this.list?.choose(this.picked);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.index = (this.picked + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
      document.getElementById(this.activeId!)?.scrollIntoView({ block: 'nearest' });
    }
  }
}
