import { defineConfig, typescriptChecker, schemaChecker } from 'synapse-kit';

export default defineConfig({
  aiMemory: {
    enabled: true,
    smartSkipping: true,
  },
  plugins: [
    typescriptChecker({
      tool: 'hybrid',
      tsconfig: './tsconfig.json',
    }),
    schemaChecker({
      targets: [
        { path: './package.json' },
        { path: './package.nls.json' },
        { path: './package.nls.ko.json' },
        { path: './l10n/bundle.l10n.json' },
        { path: './l10n/bundle.l10n.ko.json' },
        { path: './snippets/arduino.json' },
        { path: './tsconfig.json' },
      ],
    }),
  ],
  buildTracks: [
    {
      name: 'Arduino Helper Extension Bundle (esbuild)',
      command: ['bun', 'run', 'compile'],
      sources: ['src/', 'esbuild.js', 'package.json'],
      artifacts: ['dist/extension.js'],
    },
  ],
});
