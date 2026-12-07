import { defineConfig } from 'vite';

// `npm run build:cg` makes the CrazyGames upload (mode crazygames, which sets VITE_TARGET from .env.crazygames): relative paths, its own
// output folder, and none of the Vercel page's link-preview, canonical or install tags.
// `npm run build` (Vercel) is unchanged.
const stripWebTags = {
  name: 'strip-web-tags',
  transformIndexHtml(html) {
    return html
      .split('\n')
      .filter((l) => !/rel="canonical"|property="og:|name="twitter:|rel="manifest"/.test(l))
      .join('\n');
  },
};

export default defineConfig(({ mode }) => ({
  server: { port: 5173 },
  ...(mode === 'crazygames' ? { base: './', build: { outDir: 'dist-cg' }, plugins: [stripWebTags] } : {}),
}));
