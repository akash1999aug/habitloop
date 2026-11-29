import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-node';

export default defineConfig({
  plugins: [
    sveltekit({
      // adapter-node: SSR + form actions run in the `web` container on ECS; the hashed client assets in
      // build/client/_app/immutable are also synced to S3 and served by CloudFront.
      adapter: adapter({ out: 'build', precompress: true }),
      csrf: { trustedOrigins: [] },
    }),
  ],
  server: { port: 5173 },
});
