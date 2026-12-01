import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  // GitHub Actions sets GITHUB_REPOSITORY=owner/repo -> weather snapshot on the wx-data branch (raw.githubusercontent.com)
  define: { __WX_RAW__: JSON.stringify(process.env.GITHUB_REPOSITORY ? `https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY}/wx-data/latest.json` : (process.env.WX_RAW_URL || '')) },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { host: true }
});
