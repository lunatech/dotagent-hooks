export const NO_BYPASS = "Do not retry the blocked form in the same context or use another tool to carry out the blocked operation.";
export const SAFE_RETRY =
  "If you can remove the reason for the block without preserving a prohibited effect, submit the revised command or context to the same guarded runner. Proceed only if it passes.";

export function blockedCommand(input: Record<string, unknown>, explanation: string, alternative?: string) {
  const cwd = typeof input.cwd === "string" ? input.cwd : ".";
  return {
    block: true as const,
    reason: [
      explanation,
      NO_BYPASS,
      alternative,
      SAFE_RETRY,
      "If there is no permitted alternative, ask the user to review and run the original command personally only if intended.",
      `Working directory: ${cwd}`,
      `Original command: ${input.command}`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}
