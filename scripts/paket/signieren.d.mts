import type { Entry } from './archiv.mjs';
export function hasSignature(name: string, data: Buffer): boolean | undefined;
export function signed(system: string, entries: Entry[], base: string, o?: {
  azure?: Record<string, string>; env?: NodeJS.ProcessEnv; log?(line: string): void;
  run?(file: string, args: string[], env: NodeJS.ProcessEnv, secret?: string): string;
}): Entry[];
