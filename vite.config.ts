import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  // GitHub Actions sets GITHUB_REPOSITORY=owner/repo -> weather snapshot on its wx-data branch (via api.github.com)
  define: { __WX_REPO__: JSON.stringify(process.env.GITHUB_REPOSITORY || process.env.WX_REPO || '') },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { host: true }
});
