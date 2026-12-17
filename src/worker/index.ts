import {applySharedRequest} from './shared-models';
import {copyInbox} from './existing-inboxes';
import {runNotifications} from './notifications';
import {runScheduled} from './jobs';
import { handleRequest, type Env } from './router';
import { runSeoAudits } from './seo-auditor';

export default {
  fetch(request: Request, env: Env) {
    return handleRequest(request, env);
  },
  scheduled(_controller: ScheduledController, env: Env, context: ExecutionContext) {
    if(_controller.cron!=='17 12 * * *')return context.waitUntil(Promise.all([applySharedRequest(env),runScheduled(env),runNotifications(env),copyInbox(env)]));
    context.waitUntil(runSeoAudits(env, { runType: 'scheduled' }).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
