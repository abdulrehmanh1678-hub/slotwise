import { existsSync } from 'node:fs';

/** The folder with package.json, whether this runs from src/ or from dist/server/. */
export const PROJECT_ROOT = ['../', '../../']
  .map((up) => new URL(up, import.meta.url))
  .find((dir) => existsSync(new URL('package.json', dir)))!;
