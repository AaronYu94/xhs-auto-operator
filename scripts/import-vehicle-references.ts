/** Import a reviewed official reference manifest. Never creates inventory, prices or posts. */
import { readFile } from 'node:fs/promises';
import { createAppContext } from '../src/app/context.ts';
import { newId } from '../src/core/ids.ts';
import { referenceImageType } from '../src/server/api/vehicle-references.ts';
import { REFERENCE_ANGLES } from '../src/server/vehicle-reference-library.ts';

const [dbPath, groupId, manifestPath] = process.argv.slice(2);
if (!dbPath || !groupId || !manifestPath) throw new Error('Usage: node scripts/import-vehicle-references.ts DB GROUP MANIFEST');
const rows = JSON.parse(await readFile(manifestPath, 'utf8')) as {
  brand: string; model: string; year: number; angle: string; file: string;
  url: string; source: string; caption?: string; color?: string;
}[];
if (!Array.isArray(rows) || !rows.length) throw new Error('Empty reference manifest');
// Validate the complete batch before touching the database.
const seen = new Set<string>();
for (const row of rows) {
  if (!row.brand || !row.model || !Object.hasOwn(REFERENCE_ANGLES, row.angle) ||
      !Number.isInteger(row.year) || row.year < 1990 || row.year > 2100 ||
      !/^https:\/\/xps01\.xiaopeng\.com\//.test(row.url) ||
      !/^https:\/\/www\.xiaopeng\.com\//.test(row.source) || seen.has(row.url)) {
    throw new Error('Invalid or duplicate reference source: ' + row.url);
  }
  seen.add(row.url);
  referenceImageType(await readFile(row.file));
}
const ctx = createAppContext({ dbPath });
try {
  ctx.db.table('dealer_groups').require(groupId);
  const brands = new Set(ctx.db.table('dealers').query('group_id=?', [groupId]).flatMap(d => d.brands));
  if (rows.some(r => !brands.has(r.brand))) throw new Error('Manifest brand does not belong to this group');
  let inserted = 0;
  ctx.db.tx(() => {
    for (const row of rows) {
      // Existing assets (including user replacements and old draft references) are immutable to imports.
      if (ctx.db.get('SELECT id FROM vehicle_reference_assets WHERE group_id=? AND source_url=?', groupId, row.url)) continue;
      ctx.db.run('INSERT INTO vehicle_reference_assets(id,group_id,brand,model,model_year,angle,kind,source_url,source_page,local_path,caption,color,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        newId('ref'), groupId, row.brand, row.model, row.year, row.angle, 'official', row.url, row.source, row.file, row.caption ?? '', row.color ?? '', ctx.clock.iso());
      inserted++;
    }
    ctx.audit.event({ actor: 'reference-import', action: 'vehicle_reference.imported', entity_type: 'dealer_group', entity_id: groupId, details: { inserted, skipped: rows.length - inserted, models: [...new Set(rows.map(r => r.model))] } });
  });
  console.log(JSON.stringify({ inserted, skipped: rows.length - inserted }));
} finally { ctx.db.close(); }
