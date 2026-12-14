import type { MboardApi, MboardFiles } from '../shared/contract';

declare global {
  interface Window {
    readonly mboard?: MboardApi;
    readonly mboardFiles?: MboardFiles;
  }
}

export {};
