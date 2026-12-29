/**
 * Loadtest • API timing. One test per request family; each samples every
 * shape in `shapes.ts` with one request in flight and judges it with
 * `helpers/perf-api.ts`:
 *
 * - over the 5 s budget but answering → `slow`, flagged, the family still passes
 * - never answering (non-2xx or past the request cap on every sample) → `broken`
 * - a mix → `error`
 * - answering with more rows than the shape's `maxRows` → `unbounded`
 *
 * Only `error` / `unbounded` / `broken` fail a family, through soft expectations so every
 * shape is still sampled and reported. Each family's results are written to
 * `.perf-results-api/` as it finishes; the global teardown (`perf-teardown.ts`)
 * merges them into `.perf-history-api/<timestamp>/` and prints the comparison
 * table, so a failed family (which restarts the worker) loses nothing.
 *
 * Runs against the loadtest instance only (`npm run test:loadtest:api`). Knobs,
 * all env vars: API_SAMPLES (or API_SAMPLES_P0/P1/P2), API_PRIORITY=P0[,P1],
 * API_SCOPE=fleet|global|both, API_SHAPE=<id substring>, API_REQUEST_TIMEOUT_MS,
 * API_BUDGET_MS, API_SHAPE_BUDGET_MS, API_HEAVY=1. `-g <family>` runs one family.
 *
 * Shapes marked `heavy` in `shapes.ts` can take the instance down, so they are
 * left out unless API_HEAVY=1; then a `heavy` test samples them after every
 * family, one at a time with HEAVY_GAP_MS between requests (`-g heavy` for
 * just those). They keep their own family and id in the results.
 *
 * Fleet 5 removed some 4.x routes and parameters (410 / 422). When `version`
 * says 5 or later, a shape with a `fleet5` variant sends that instead, under
 * the same id, or is skipped when Fleet 5 has no equivalent.
 */
import { test, expect, type TestInfo } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { getApiToken } from '@helpers/api';
import {
  API_RESULTS_DIR,
  annotate,
  configFromEnv,
  expandShapes,
  fleetMajor,
  fmtMs,
  sampleFamily,
  type RunMeta,
  type Shape,
} from '@helpers/perf-api';
import { FAMILIES, SHAPES } from './shapes';
import { resolveIds, type Resolution } from './resolve';

const cfg = configFromEnv();
// The client already sends one request at a time; a heavy request keeps a
// task's memory up for about a minute after it answers, so the next one waits.
const HEAVY_GAP_MS = 60_000;
let meta: RunMeta;
let resolution: Resolution;

function loadtestFleetId(): number {
  const raw = process.env.FLEET_LOADTEST_FLEET_ID;
  const id = Number(raw);
  if (!raw || !Number.isInteger(id) || id <= 0) {
    throw new Error(`FLEET_LOADTEST_FLEET_ID must be a positive integer (got ${JSON.stringify(raw)}). Set it in .env.loadtest to the id of the fleet holding the loadtest dataset.`);
  }
  return id;
}

test.beforeAll(async () => {
  process.env.FLEET_API_TOKEN = await getApiToken(process.env.FLEET_URL!);
  const fleetId = loadtestFleetId();

  // A failed family restarts the worker; reuse the resolution the first
  // worker wrote rather than paying for the lookups again.
  const cache = path.join(API_RESULTS_DIR, '_resolution.json');
  if (fs.existsSync(cache)) {
    resolution = JSON.parse(fs.readFileSync(cache, 'utf8')) as Resolution;
  } else {
    resolution = await resolveIds(fleetId);
    fs.mkdirSync(API_RESULTS_DIR, { recursive: true });
    fs.writeFileSync(cache, JSON.stringify(resolution, null, 2));
  }

  meta = {
    startedAt: new Date().toISOString(),
    fleetUrl: process.env.FLEET_URL!,
    fleetVersion: resolution.version,
    fleetId,
    config: cfg,
    counts: resolution.counts,
    resolved: resolution.resolved,
    missing: resolution.missing,
    families: [],
  };

  console.log(`\nAPI timing against ${meta.fleetUrl} (${meta.fleetVersion}), fleet ${fleetId}`);
  const fleet5 = (fleetMajor(meta.fleetVersion) ?? 0) >= 5;
  console.log(`routes: Fleet ${fleet5 ? '5' : '4'} (${SHAPES.filter((s) => s.fleet5).length} shapes have a Fleet 5 variant)`);
  console.log(`samples P0/P1/P2 = ${cfg.samplesByPriority.P0}/${cfg.samplesByPriority.P1}/${cfg.samplesByPriority.P2}, budget ${fmtMs(cfg.budgetMs)}, request cap ${fmtMs(cfg.timeoutMs)}, shape cap ${fmtMs(cfg.shapeBudgetMs)}, scope ${cfg.scope}, priorities ${cfg.priorities.join(',')}`);
  console.log(`counts: ${Object.entries(resolution.counts).map(([k, v]) => `${k}=${v ?? 'n/a'}`).join(' ')}`);
  const missing = Object.entries(resolution.missing);
  if (missing.length) console.log(`unresolved: ${missing.map(([k, v]) => `${k} (${v})`).join('; ')}`);
  const heavy = SHAPES.filter((s) => s.heavy).map((s) => s.id);
  console.log(cfg.heavy
    ? `heavy: ${heavy.length} shapes sampled last, ${HEAVY_GAP_MS / 1000} s apart`
    : `heavy: ${heavy.length} shapes left out (API_HEAVY=1 to include): ${heavy.join(', ')}`);
});

async function runFamily(name: string, shapes: Shape[], testInfo: TestInfo, gapMs = 0): Promise<void> {
  const results = expandShapes(shapes, resolution.resolved, resolution.missing, cfg, resolution.version);
  const runnable = results.filter((r) => !r.skipReason).length;
  console.log(`\n── ${name}: ${runnable} shapes to sample, ${results.length - runnable} skipped ──`);

  await sampleFamily(results, cfg, (line) => console.log(`  ${line}`), gapMs);

  annotate(testInfo, results);
  fs.mkdirSync(API_RESULTS_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(API_RESULTS_DIR, `${name}.json`),
    JSON.stringify({ meta: { ...meta, families: [name] }, results }, null, 2),
  );

  for (const r of results) {
    if (r.severity === 'unbounded') {
      const biggest = r.samples.reduce((a, b) => (b.bytes > a.bytes ? b : a));
      expect.soft(
        r.severity,
        `${r.key} — answered ${biggest.rows ?? 'an unread number of'} rows, ${biggest.bytes} bytes; a list without per_page should stop at ${r.maxRows} — ${r.url}`,
      ).not.toBe('unbounded');
      continue;
    }
    if (r.severity !== 'error' && r.severity !== 'broken') continue;
    const failing = r.samples.find((s) => !(s.status >= 200 && s.status < 300));
    expect.soft(
      r.severity,
      `${r.key} — ${r.ok}/${r.samples.length} samples succeeded; first failure: HTTP ${failing?.status || 'timeout'}${failing?.uuid ? ` uuid=${failing.uuid}` : ''}${failing?.error ? ` ${failing.error}` : ''} — ${r.url}`,
    ).not.toMatch(/^(error|broken)$/);
  }
}

test.describe('Loadtest • API timing', () => {
  for (const family of FAMILIES) {
    // Playwright requires a destructuring pattern as the first argument even
    // when no fixture is used; the shapes are sampled with Node's fetch.
    test(family, async ({}, testInfo) => {
      await runFamily(family, SHAPES.filter((s) => s.family === family && !s.heavy), testInfo);
    });
  }

  if (cfg.heavy) {
    test('heavy', async ({}, testInfo) => {
      await runFamily('heavy', SHAPES.filter((s) => s.heavy), testInfo, HEAVY_GAP_MS);
    });
  }
});
