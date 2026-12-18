import type { Plugin } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const requireHere = createRequire(import.meta.url);

// Both direct Node fixtures and offline esbuild shells must compile TSX to
// Solid DOM, without changing native event ordering or loading a second runtime.
export function compileSolid(path: string): string {
  const { transformSync } = requireHere('@babel/core') as typeof import('@babel/core');
  const result = transformSync(readFileSync(path, 'utf8'), {
    filename: path, babelrc: false, configFile: false,
    presets: [
      [requireHere.resolve('babel-preset-solid'), { delegateEvents: false, generate: 'dom' }],
      [requireHere.resolve('@babel/preset-typescript'), { onlyRemoveTypeImports: true }],
    ],
  });
  if (!result?.code) throw new Error('Empty Solid fixture output: ' + path);
  return result.code;
}

export const solidTransform: Plugin = {
  name: 'solid-tsx',
  setup(build) {
    build.onLoad({ filter: /\.tsx$/ }, ({ path }) => ({ loader: 'js', contents: compileSolid(path) }));
  },
};
