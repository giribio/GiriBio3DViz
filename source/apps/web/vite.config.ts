import { writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * For release builds (GIRIBIO_THIRD_PARTY=<file>): write the npm packages whose code ends up in the browser bundle, so the
 * release can credit exactly what it ships (scripts/build-release.mjs). Off for ordinary builds.
 */
function thirdPartyReport(out: string | undefined): Plugin {
  return {
    name: 'giribio-third-party',
    apply: 'build',
    generateBundle(_opts, bundle) {
      if (!out) return;
      const pkgs = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          const m = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(id.replace(/\0/g, ''));
          if (m) pkgs.add(m[1]!.replace(/\\/g, '/'));
        }
      }
      writeFileSync(out, JSON.stringify([...pkgs].sort(), null, 1));
    },
  };
}

export default defineConfig({
  build: { chunkSizeWarningLimit: 4000 },
  plugins: [thirdPartyReport(process.env.GIRIBIO_THIRD_PARTY)],
});
