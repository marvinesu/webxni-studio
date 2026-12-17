import { verifiedInboxes } from './scripts/production-inboxes.mjs';
import { createHash } from 'node:crypto';
import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/worker/index.ts' with { type: 'cf-worker' };

// Only a production build explicitly given the verified D1 source list
// receives these bindings. Binding names change when the source ID changes.
function inboxBindings(mode?:string) {
  if(mode!=='production')return {};
  const source=process.env.WEBXNI_INBOXES;
  // cf deploy delegates to a separate Vite process. Its argv contains
  // "build", so exclude only our offline npm build, never any cf deploy.
  if(!source&&process.env.npm_lifecycle_event==='build')return {};
  const rows=verifiedInboxes(source) as Array<{id:string;name:string}>;
  return Object.fromEntries(rows.map(row=>[
    'INBOX_'+createHash('sha256').update(row.id).digest('hex'),bindings.d1({id:row.id,name:row.name})
  ]));
}

export default defineConfig((context) => ({
  accountId: 'f0488d50718e6e50e4049a7d34143ec6',
  worker: {
    name: context.mode === 'production' ? 'webxni-studio' : 'webxni-studio-preview',
    compatibilityDate: '2026-12-08',
    entrypoint,
    domains: context.mode === 'production' ? ['studio.webxni.com'] : [],
    workersDev: context.mode !== 'production',
    previewUrls: false,
    triggers: [
      ...(['production','preview'].includes(context.mode ?? '') ? [triggers.scheduled({ schedule: '*/5 * * * *' })] : []),
      ...(context.mode === 'production' ? [triggers.scheduled({ schedule: '17 12 * * *' })] : []),
    ],
    observability: { enabled: true },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
    env: {
      ASSETS: bindings.assets(),
      ...inboxBindings(context.mode),
      APP_ENV: bindings.text(context.mode === 'production' ? 'production' : context.mode === 'settings-test' ? 'test' : context.mode === 'development' ? 'development' : 'preview'),
      ...(context.mode === 'settings-test' ? { VAULT_KEY: bindings.text(process.env.WEBXNI_TEST_VAULT_KEY ?? '') } : {}),
      ...(['preview', 'production'].includes(context.mode ?? '') ? { ACCESS_AUD: bindings.secret(), VAULT_KEY: bindings.secret() } : {}),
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
