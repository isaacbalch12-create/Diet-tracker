/**
 * Artifact-specific plumbing for the shared app code: photos become artifact
 * assets, exports go through Claude's download prompt, and screens that need a
 * server know they are inside Claude.
 */
import { setDownloadSaver } from "@/lib/client/download";
import { setArtifactPlatform } from "@/lib/client/platform";
import { AppError } from "@/lib/errors";
import { setImageStore } from "@/lib/services/images";
import { caps } from "./runtime";

const assetUrls = new Map<string, string>();

function filenameFrom(disposition: string | null): string | null {
  const m = disposition?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  return m ? decodeURIComponent(m[1]) : null;
}

export async function uploadPhoto(bytes: Uint8Array, type: string): Promise<string> {
  if (!caps.assets) throw new AppError(503, "photos_unavailable", "Photos can't be saved in this view. Open Momentum in Claude (as its owner) to add photos.");
  const a = await caps.assets.upload(new Blob([bytes as BlobPart], { type }));
  assetUrls.set(a.id, a.url);
  return a.id;
}

export function installArtifactUi() {
  setArtifactPlatform();
  setImageStore({
    put: (bytes, type) => uploadPhoto(bytes, type),
    async get(key) {
      const res = await fetch(assetUrls.get(key) ?? `/_blob/${key}`);
      if (!res.ok) throw new AppError(502, "storage_error", `Couldn't load the photo (${res.status}).`);
      return new Uint8Array(await res.arrayBuffer());
    },
    url: (key) => assetUrls.get(key) ?? `/_blob/${key}`,
  });
  setDownloadSaver(async (url) => {
    if (!caps.downloads) throw new Error("Downloads aren't available in this view. Open Momentum in Claude to export.");
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Export failed (${res.status}).`);
    const blob = await res.blob();
    const name = filenameFrom(res.headers.get("content-disposition")) ?? `momentum-export.${blob.type.includes("json") ? "json" : "csv"}`;
    await caps.downloads.save({ filename: name, data: blob });
  });
}
