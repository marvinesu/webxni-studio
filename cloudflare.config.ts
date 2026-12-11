import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './src/worker/index.ts' with { type: 'cf-worker' };

export default defineConfig((context) => ({
  worker: {
    name: 'webxni-studio',
    compatibilityDate: '2026-12-08',
    entrypoint,
    observability: { enabled: true },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
    env: {
      ASSETS: bindings.assets(),
      APP_ENV: bindings.text(context.mode === 'production' ? 'production' : 'development'),
    },
  },
}));
