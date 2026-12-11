type ReadImage = (id: string) => Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string } | null | undefined>;

export function thumbnailView(read: ReadImage) {
  const ids = new WeakMap<Element, string>();
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting || !(entry.target instanceof HTMLElement)) continue;
      observer.unobserve(entry.target);
      const id = ids.get(entry.target);
      if (id) void attach(entry.target, id);
    }
  });
  async function attach(container: HTMLElement, id: string) {
    try {
      const image = await read(id);
      if (!image || !container.isConnected || ids.get(container) !== id) return;
      const tag = document.createElement('img');
      tag.alt = '';
      tag.decoding = 'async';
      const url = URL.createObjectURL(new Blob([image.bytes], { type: image.mime }));
      const timer = setTimeout(() => URL.revokeObjectURL(url), 30_000);
      const release = () => { clearTimeout(timer); URL.revokeObjectURL(url); };
      tag.onload = () => {
        if (container.isConnected && ids.get(container) === id) container.replaceChildren(tag);
        release();
      };
      tag.onerror = release;
      tag.src = url;
    } catch { /* The visible fallback remains available for a missing or unreadable image. */ }
  }
  return {
    watch(container: HTMLElement, id: string): void { ids.set(container, id); observer.observe(container); },
    reset(): void { observer.disconnect(); },
  };
}
