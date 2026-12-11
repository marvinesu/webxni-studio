import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './src/worker/index.ts' with { type: 'cf-worker' };

export default defineConfig((context) => ({
  accountId: 'f0488d50718e6e50e4049a7d34143ec6',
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
      WEBXNI_DB: bindings.d1({
        id:
          context.mode === 'production'
            ? '6cb8bc71-7578-4ed0-97bd-fb14c0202db8'
            : '382feecf-e844-455d-9ce7-cc4aee85bf06',
        name: context.mode === 'production' ? 'webxni-studio-production' : 'webxni-studio-preview',
      }),
      MEDIA: bindings.r2({
        name:
          context.mode === 'production'
            ? 'webxni-studio-media-production'
            : 'webxni-studio-media-preview',
      }),
    },
  },
}));
