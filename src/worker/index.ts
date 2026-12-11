import { handleRequest, type Env } from './router';
import { runSeoAudits } from './seo-auditor';

export default {
  fetch(request: Request, env: Env) {
    return handleRequest(request, env);
  },
  scheduled(_controller: ScheduledController, env: Env, context: ExecutionContext) {
    context.waitUntil(runSeoAudits(env, { runType: 'scheduled' }).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
