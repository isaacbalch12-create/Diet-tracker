/**
 * Browser stand-in for src/lib/ai/client: in the artifact, Claude is reached
 * through the viewer's own Claude account (the `sample` capability) instead of
 * an API key. See ../backend/ai.ts.
 */
import { AppError } from "@/lib/errors";
import { caps, isSampleError } from "../runtime";

export const FALLBACK_BETA = "";
export type AnthropicLike = { beta: unknown };

export function aiConfigured(): boolean {
  return !!caps.sample;
}

export function aiModelLabel(): string {
  return "your Claude account";
}

/** Only used by routes as a fail-fast "is AI available?" check; the work itself goes through ../backend/ai.ts. */
export function getAnthropic(): never {
  if (caps.sample) return {} as never;
  throw new AppError(503, "ai_not_configured", "Claude isn't available in this view. Open Momentum in Claude and allow it to use Claude when asked. You can still log foods by searching the database or entering them manually.");
}

export function fallbackParams(): Record<string, never> {
  return {};
}

/** Translate a `sample` rejection into a user-facing error. */
export function toAiError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (isSampleError(err)) {
    switch (err.code) {
      case "not_granted":
        return new AppError(403, "ai_not_granted", "Momentum needs your permission to use Claude. Try again and choose Allow.");
      case "rate_limited":
        return new AppError(429, "ai_rate_limited", "You've reached a Claude usage limit for now. Wait a bit and try again, or log foods manually.");
      case "sampling_disabled":
        return new AppError(503, "ai_disabled", "Claude can't be used from artifacts on this account right now.");
      case "cancelled":
        return new AppError(499, "ai_cancelled", "Stopped.");
      case "invalid_json":
        return new AppError(502, "ai_bad_output", "Claude's answer couldn't be read. Please try again.");
      case "refused":
        return new AppError(422, "ai_refused", "Claude declined to analyze this. You can still add the foods manually.");
      case "prompt_too_large":
        return new AppError(413, "ai_too_large", "That's too much to send at once. Try a shorter description.");
      case "images_unavailable":
      case "image_rejected":
        return new AppError(415, "ai_image", "Claude couldn't use that photo. Try a JPEG or PNG, or describe the meal.");
      default:
        return new AppError(503, "ai_unavailable", `Claude is unavailable right now (${err.code}). Try again shortly.`);
    }
  }
  return new AppError(500, "ai_error", "The AI analysis failed unexpectedly. Try again, or add foods manually.");
}
