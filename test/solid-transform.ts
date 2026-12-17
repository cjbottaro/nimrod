import { transformAsync } from '@babel/core';
import type { Plugin } from 'esbuild';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const requireHere = createRequire(import.meta.url);
// The offline shell fixtures bundle directly with esbuild (no Vite server).
// Run the same Solid JSX transform, never React's JSX transform.
export const solidTransform: Plugin = {
  name: 'solid-tsx',
  setup(build) {
    build.onLoad({ filter: /\.tsx$/ }, async ({ path }) => {
      const result = await transformAsync(await readFile(path, 'utf8'), {
        filename: path, babelrc: false, configFile: false,
        presets: [
          [requireHere.resolve('babel-preset-solid'), { delegateEvents: false, generate: 'dom' }],
          [requireHere.resolve('@babel/preset-typescript'), { onlyRemoveTypeImports: true }],
        ],
      });
      if (!result?.code) throw new Error('Empty Solid fixture output: ' + path);
      return { loader: 'js', contents: result.code };
    });
  },
};
