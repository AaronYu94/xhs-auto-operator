import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { LEAD_FILTERS_JS } from '../../../src/server/lead-filters-js.ts';
import { WORKSPACE_JS } from '../../../src/server/workspace-js.ts';

test('task selection submits the new task without stale goal/search, retaining unrelated predicates', () => {
  assert.ok(WORKSPACE_JS.includes(LEAD_FILTERS_JS), 'exercise the handler shipped in the workspace bundle');
  for (const selectedTask of ['another-goal-task', '']) {
    const values = new Map(Object.entries({ dealer: 'store', workflow_run_id: selectedTask, goal_id: 'previous-goal', search_term: 'previous-term', tier: 'qualified', closed: '1', contact: 'phone', brand: 'brand', discovered_from: '2026-09-12', limit: '25' }).map(([name,value]) => [name,{value}]));
    let listener: (event: unknown) => void = () => assert.fail('handler was not registered');
    let submitted: Record<string,string> | undefined;
    const form = { elements: { namedItem: (name: string) => values.get(name) }, requestSubmit: () => { submitted = Object.fromEntries([...values].map(([name,field]) => [name,field.value])); } };
    runInNewContext(LEAD_FILTERS_JS, { document: { addEventListener: (_name: string, fn: typeof listener) => { listener = fn; } } });
    listener({ target: { matches: () => false, form } });
    assert.equal(submitted,undefined,'unrelated field changes do not submit');
    listener({ target: { matches: (selector: string) => selector === '[data-lead-task-filter]', form } });
    assert.deepEqual(submitted, { dealer:'store', workflow_run_id:selectedTask, goal_id:'', search_term:'',tier:'qualified',closed:'1',contact:'phone',brand:'brand',discovered_from:'2026-09-12',limit:'25' });
  }
});
