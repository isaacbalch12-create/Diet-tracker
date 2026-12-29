/**
 * Exports open as normal downloads in the hosted app. Pages embedded where
 * downloads are blocked (the Claude artifact) register a saver instead.
 */
export type DownloadSaver = (url: string) => Promise<void>;
let saver: DownloadSaver | null = null;
export function setDownloadSaver(s: DownloadSaver | null) {
  saver = s;
}
export function downloadSaver(): DownloadSaver | null {
  return saver;
}
