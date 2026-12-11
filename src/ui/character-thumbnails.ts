type ReadImage = (id: string) => Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string } | null | undefined>;

export function thumbnailView(read: ReadImage) {
  const cache = new Map<string, Blob>();
  let cacheBytes = 0;
  const inFlight = new Map<string, ReturnType<ReadImage>>();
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
      let blob = cache.get(id);
      if (!blob) {
        let request = inFlight.get(id);
        if (!request) {
          request = read(id).finally(() => inFlight.delete(id));
          inFlight.set(id, request);
        }
        const image = await request;
        if (!image || !container.isConnected || ids.get(container) !== id) return;
        blob = cache.get(id) ?? new Blob([image.bytes], { type: image.mime });
        if (!cache.has(id) && blob.size <= 1024 * 1024) {
          cache.set(id, blob);
          cacheBytes += blob.size;
          while (cache.size > 24 || cacheBytes > 2 * 1024 * 1024) {
            const oldest = cache.keys().next().value;
            if (oldest === undefined) break;
            cacheBytes -= cache.get(oldest)?.size ?? 0;
            cache.delete(oldest);
          }
        }
      } else {
        cache.delete(id);
        cache.set(id, blob);
      }
      if (!container.isConnected || ids.get(container) !== id) return;
      const tag = document.createElement('img');
      tag.alt = '';
      tag.decoding = 'async';
      const url = URL.createObjectURL(blob);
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
    forget(container: HTMLElement): void { ids.delete(container); observer.unobserve(container); },
    reset(): void { observer.disconnect(); },
  };
}
