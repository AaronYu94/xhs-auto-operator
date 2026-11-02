/** Source-task selection replaces dependent provenance filters, preserving unrelated GET predicates. */
export const LEAD_FILTERS_JS = String.raw`
  document.addEventListener('change', event => {
    if (!event.target.matches('[data-lead-task-filter]')) return;
    const form = event.target.form;
    for (const name of ['search_term', 'goal_id']) {
      const field = form?.elements.namedItem(name);
      if (field) field.value = '';
    }
    form?.requestSubmit();
  });
`;
