/**
 * Where the app is running. The Claude artifact build sets `artifact`, so a few
 * screens can drop features that need a server (sign-in, phone token sync, the
 * Claude connector) and describe storage correctly.
 */
export const platform = { artifact: false };
export function setArtifactPlatform() {
  platform.artifact = true;
}
