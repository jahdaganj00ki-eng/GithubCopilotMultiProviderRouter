const esbuild = require('esbuild');
const fs = require('fs');

fs.mkdirSync('dist/webview', { recursive: true });
fs.cpSync('src/ui/webview', 'dist/webview', { recursive: true });

esbuild
  .build({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    outfile: 'dist/extension.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    external: ['vscode'],
    sourcemap: true,
    logLevel: 'info',
  })
  .catch(() => process.exit(1));