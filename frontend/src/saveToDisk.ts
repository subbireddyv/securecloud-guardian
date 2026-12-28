/** Offers the content as a download. The copy in the page is removed when "forget" is aborted. */
export function saveToDisk(content: Blob, name: string, forget?: AbortSignal): void {
  const url = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  const revoke = () => {
    URL.revokeObjectURL(url);
  };
  forget?.addEventListener("abort", revoke, { once: true });
  // The browser needs the address until it has started the download.
  setTimeout(() => {
    revoke();
    forget?.removeEventListener("abort", revoke);
  }, 60_000);
}
