import { globalTaskProgress, GLOBAL_TASK_JS } from '../global-task-progress.ts';
import { roviSummary, ROVI_JS } from '../rovi.ts';
import { presentWorkerTask, workerDisplayError } from '../worker-results.ts';
import { AppError } from '../../core/errors.ts';
import type { Handler } from '../http.ts';
import type { Router } from '../http.ts';
import type { ServerRuntime } from '../runtime.ts';
import { json, requireDealer } from './common.ts';
import { createWorker, updateWorker, forkWorker, listWorkers, listWorkerTasks, createWorkerTask, retryWorkerTask } from '../../operator/workers.ts';

const presentErrors = (handler: Handler): Handler => async rc => {
  try { return await handler(rc); }
  catch (error) {
    if (!(error instanceof AppError) || error.status >= 500) throw error;
    return json({ error: { code: error.code, message: error.message, details: error.details, display_message: workerDisplayError(error.message) } }, error.status);
  }
};

export function registerWorkerRoutes(router: Router, { ctx }: ServerRuntime): void {
  router.get('/assets/global-task-progress.js', () => ({ body: GLOBAL_TASK_JS, contentType: 'text/javascript; charset=utf-8', cacheSeconds: 0 }), { public: true });
  router.get('/assets/rovi.js', () => ({ body: ROVI_JS, contentType: 'text/javascript; charset=utf-8', cacheSeconds: 0 }), { public: true });
  router.get('/api/dealers/:id/rovi', rc => json(roviSummary(ctx, requireDealer(ctx, rc.params.id))));
  router.get('/api/dealers/:id/task-progress', rc => { const dealer = requireDealer(ctx, rc.params.id); return json({ tasks: globalTaskProgress(ctx, dealer) }); });
  router.get('/api/dealers/:id/workers', presentErrors(rc => json({ workers: listWorkers(ctx, requireDealer(ctx, rc.params.id)) })));
  router.post('/api/dealers/:id/workers', presentErrors(async rc => json({ worker: createWorker(ctx, requireDealer(ctx, rc.params.id), await rc.json(), rc.actor) }, 201)));
  router.patch('/api/workers/:id', presentErrors(async rc => json({ worker: updateWorker(ctx, rc.params.id, await rc.json(), rc.actor) })));
  router.post('/api/workers/:id/fork', presentErrors(async rc => json({ worker: forkWorker(ctx, rc.params.id, await rc.json(), rc.actor) }, 201)));
  router.get('/api/workers/:id/tasks', presentErrors(rc => json({ tasks: listWorkerTasks(ctx, rc.params.id).map(presentWorkerTask) })));
  router.post('/api/workers/:id/tasks', presentErrors(async rc => json({ task: presentWorkerTask(createWorkerTask(ctx, rc.params.id, await rc.json(), rc.actor)) }, 202)));
  router.post('/api/worker-tasks/:id/retry', presentErrors(rc => json({ task: presentWorkerTask(retryWorkerTask(ctx, rc.params.id, rc.actor)) }, 202)));
}
