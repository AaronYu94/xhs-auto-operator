/** Versioned knowledge routes delegate all scope, authority and revision rules to Dealer Brain. */
import { v } from '../../core/validate.ts';
import { archiveKnowledgeDocument, listKnowledgeDocuments, publishKnowledgeDocument, retrieveKnowledge, saveKnowledgeDocument } from '../../skills/operations/dealer-brain/index.ts';
import type { Router } from '../http.ts';
import type { ServerRuntime } from '../runtime.ts';
import { json, readBody, requireDealer } from './common.ts';

const text = (max: number) => v.string({ min: 1, max });
const optionalText = (max: number) => v.optional(v.nullable(text(max)));
const documentBody = v.object({
  scope: v.literal(['brand', 'store']), brand: text(100), topic: text(100), title: text(200),
  content: text(100000), source: text(300), source_locator: text(1000),
  model: optionalText(100), model_year: v.optional(v.nullable(v.number({ int: true, min: 1900, max: 2200 }))),
  trim: optionalText(100), region: optionalText(100), valid_from: optionalText(40), valid_until: optionalText(40),
  document_id: v.optional(text(200)), expected_version: v.optional(v.number({ int: true, min: 1 })),
});
const queryBody = v.object({ text: text(2000), brand: v.optional(text(100)), model: v.optional(text(100)),
  model_year: v.optional(v.number({ int: true, min: 1900, max: 2200 })), trim: v.optional(text(100)), region: v.optional(text(100)), topic: v.optional(text(100)) });

export function registerKnowledgeRoutes(router: Router, runtime: ServerRuntime): void {
  const { ctx } = runtime;
  const base = '/api/dealers/:id/knowledge-library';
  router.get(base, rc => json({ documents: listKnowledgeDocuments(ctx, requireDealer(ctx, rc.params.id)) }));
  router.post(base, async rc => {
    const dealerId = requireDealer(ctx, rc.params.id);
    const body = await readBody(rc, documentBody);
    return json({ document: saveKnowledgeDocument(ctx, dealerId, body, rc.actor) }, 201);
  });
  router.post(base + '/:knowledgeId/publish', rc => json({ document: publishKnowledgeDocument(ctx, requireDealer(ctx, rc.params.id), rc.params.knowledgeId, rc.actor) }));
  router.post(base + '/:knowledgeId/archive', rc => json({ document: archiveKnowledgeDocument(ctx, requireDealer(ctx, rc.params.id), rc.params.knowledgeId, rc.actor) }));
  router.post(base + '/search', async rc => {
    const dealerId = requireDealer(ctx, rc.params.id);
    return json({ result: retrieveKnowledge(ctx, dealerId, await readBody(rc, queryBody)) });
  });
}
