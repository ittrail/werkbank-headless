export interface Entry { path: string; mode: number; data?: Buffer; link?: string }
export const TAR: string;
export function tar(entries: Entry[], mtime: number): Buffer;
export function targz(entries: Entry[], mtime: number): Buffer;
export function zip(entries: Entry[], mtime: number): Buffer;
export function deb(control: Entry[], files: Entry[], mtime: number): Buffer;
