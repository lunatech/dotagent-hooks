declare module "@earendil-works/pi-coding-agent" {
  export function copyToClipboard(text: string): Promise<void>;
}

declare module "@earendil-works/pi-tui" {
  export function matchesKey(data: string, key: string): boolean;
  export function stripTerminalSequences(text: string): string;
  export function truncateToWidth(text: string, width: number): string;
  export function visibleWidth(text: string): number;
}
