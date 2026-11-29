import type { ToolCallResult } from "./hook-api.ts";

export const NO_BYPASS = "Don’t retry unchanged under the same conditions or use another tool to do the same thing.";
export const SAFE_RETRY =
  "If you can remove what triggered the block without carrying out a forbidden operation, try the revised command through this same runner.";

const MANUAL_REVIEW =
  "If there’s no permitted alternative, point the user to the exact command in the original tool call. Ask them to review it and run it personally only if intended. Don’t repeat sensitive arguments.";

interface AdvisoryOptions {
  alternative?: string;
  fallback?: string;
}

export function blockedCommand(
  cwd: string,
  explanation: string,
  { alternative, fallback = MANUAL_REVIEW }: AdvisoryOptions = {},
): NonNullable<ToolCallResult> {
  return {
    block: true,
    reason: [`Why it was blocked: ${explanation}`, `Working directory: ${cwd}`, NO_BYPASS, alternative, SAFE_RETRY, fallback]
      .filter(Boolean)
      .join("\n"),
  };
}
