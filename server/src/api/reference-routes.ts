import { readCsvDocument } from '../db/csv-traces.js';
import { Router } from 'express';
import { and, desc, eq, ilike, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { dispenseTraceObjects, dispenses, pumps, referenceProfiles, referenceVersions } from '../db/schema.js';
import { sampleOffset, type NativeTraceSeries } from '../db/trace-format.js';
import type { TraceObjectStore } from '../storage/trace-objects.js';
import type { ReferenceChannel, ReferenceSource } from '../../../shared/src/references.js';
import { allowedQuery, BadRequest, page, pagination, positiveId, queryText, traceWindow } from './validation.js';
import { objectBody } from './write-fields.js';

const versionFields = {
  id: referenceVersions.id, referenceId: referenceVersions.referenceId,
  versionNumber: referenceVersions.versionNumber, notes: referenceVersions.notes,
  source: referenceVersions.source,
  channels: referenceVersions.channels, createdAt: referenceVersions.createdAt,
};
const literalSearch = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;
type VersionInsert = Omit<typeof referenceVersions.$inferInsert, 'id' | 'referenceId' | 'versionNumber' | 'createdAt'>;

function requiredText(value: unknown, name: string, max = 200) {
  const text = queryText(value, name, max);
  if (!text) throw new BadRequest(`${name} is required`);
  return text;
}

function channelMetadata(channels: NativeTraceSeries[]): ReferenceChannel[] {
  return channels.map((channel) => ({
    channelKey: channel.channelKey, unit: channel.unit, valueKind: channel.valueKind,
    sampleCount: channel.values.length, startOffsetMs: channel.offsetsMs?.[0] ?? channel.startOffsetMs!,
    sampleIntervalMs: channel.offsetsMs === undefined ? channel.sampleIntervalMs : null,
  }));
}

export function createReferenceRouter(db: Database, store: TraceObjectStore) {
  const router = Router();

  // Retain the immutable object and source facts without changing pump history.
  async function prepareSource(body: Record<string, unknown>): Promise<VersionInsert> {
    const notes = queryText(body.notes, 'notes', 2000) ?? null;
    if (typeof body.dispenseId !== 'number') throw new BadRequest('dispenseId must be a positive integer');
    const id = positiveId(String(body.dispenseId), 'dispenseId');
    const [row] = await db.select({ dispense: dispenses, pump: pumps, object: dispenseTraceObjects })
      .from(dispenses).innerJoin(pumps, eq(pumps.id, dispenses.pumpId))
      .leftJoin(dispenseTraceObjects, eq(dispenseTraceObjects.dispenseId, dispenses.id)).where(eq(dispenses.id, id));
    if (!row) throw new MissingReference('Dispense not found');
    const { dispense, pump } = row;
    if (!row.object && !dispense.traceObjectUri) throw new BadRequest('This dispense has no stored traces');
    const document = row.object ? await store.get(row.object) : await readCsvDocument(store, dispense, pump.serialNumber);
    // Explicitly saved references retain immutable samples even if the source CSV changes.
    const object = row.object ?? await store.put(document);
    const source: ReferenceSource = {
      kind: 'dispense', dispenseId: id, pumpSerial: pump.serialNumber, pumpName: pump.pumpName,
      chemical: pump.resistName ?? pump.fluidName ?? 'Unknown', cycleNumber: dispense.cycleNumber,
      triggeredAt: dispense.triggeredAt.toISOString(), recipeNumber: dispense.recipeNumber,
      referenceCycleNumber: dispense.referenceCycleNumber, pressureMatchPct: dispense.pressureMatchPct,
      flowMatchPct: dispense.flowMatchPct,
    };
    return { notes, source, sourceDispenseId: id, channels: channelMetadata(document.channels),
      objectKey: object!.objectKey, sha256: object!.sha256, byteLength: object!.byteLength, formatVersion: object!.formatVersion };
  }

  function profileQuery() {
    const latest = db.select(versionFields).from(referenceVersions)
      .where(eq(referenceVersions.referenceId, referenceProfiles.id))
      .orderBy(desc(referenceVersions.versionNumber)).limit(1).as('latest_reference_version');
    return db.select({
      id: referenceProfiles.id, name: referenceProfiles.name, chemical: referenceProfiles.chemical,
      description: referenceProfiles.description, createdAt: referenceProfiles.createdAt,
      latestVersion: {
        id: latest.id, referenceId: latest.referenceId, versionNumber: latest.versionNumber,
        notes: latest.notes, source: latest.source,
        channels: latest.channels, createdAt: latest.createdAt,
      },
    }).from(referenceProfiles).innerJoinLateral(latest, sql`true`);
  }

  router.get('/reference-profiles', async (req, res) => {
    allowedQuery(req.query, ['limit', 'cursor', 'q', 'chemical']);
    const { limit, cursor } = pagination(req.query);
    const q = queryText(req.query.q, 'q');
    const chemical = queryText(req.query.chemical, 'chemical');
    const rows = await profileQuery().where(and(
      cursor === undefined ? undefined : lt(referenceProfiles.id, cursor),
      chemical === undefined ? undefined : eq(referenceProfiles.chemical, chemical),
      q === undefined ? undefined : or(ilike(referenceProfiles.name, literalSearch(q)), ilike(referenceProfiles.chemical, literalSearch(q))),
    )).orderBy(desc(referenceProfiles.id)).limit(limit + 1);
    res.json(page(rows, limit));
  });

  router.post('/reference-profiles', async (req, res) => {
    const body = objectBody(req.body);
    allowedQuery(body, ['name', 'chemical', 'description', 'dispenseId', 'notes']);
    const name = requiredText(body.name, 'name', 120);
    const chemical = requiredText(body.chemical, 'chemical');
    const description = queryText(body.description, 'description', 2000) ?? null;
    const source = await prepareSource(body);
    const result = await db.transaction(async (tx) => {
      const [reference] = await tx.insert(referenceProfiles).values({ name, chemical, description }).returning();
      const [version] = await tx.insert(referenceVersions).values({ ...source, referenceId: reference.id, versionNumber: 1 }).returning(versionFields);
      return { ...reference, latestVersion: version };
    });
    res.status(201).location(`/api/reference-profiles/${result.id}`).json(result);
  });

  router.get('/reference-profiles/:referenceId', async (req, res) => {
    allowedQuery(req.query, []);
    const id = positiveId(req.params.referenceId, 'referenceId');
    const [reference] = await profileQuery().where(eq(referenceProfiles.id, id));
    if (!reference) throw new MissingReference('Reference not found');
    res.json(reference);
  });

  router.get('/reference-profiles/:referenceId/versions', async (req, res) => {
    allowedQuery(req.query, ['limit', 'cursor']);
    const id = positiveId(req.params.referenceId, 'referenceId');
    const { limit, cursor } = pagination(req.query);
    const [reference] = await db.select({ id: referenceProfiles.id }).from(referenceProfiles).where(eq(referenceProfiles.id, id));
    if (!reference) throw new MissingReference('Reference not found');
    const rows = await db.select(versionFields).from(referenceVersions).where(and(
      eq(referenceVersions.referenceId, id), cursor === undefined ? undefined : lt(referenceVersions.id, cursor),
    )).orderBy(desc(referenceVersions.id)).limit(limit + 1);
    res.json(page(rows, limit));
  });

  router.post('/reference-profiles/:referenceId/versions', async (req, res) => {
    const id = positiveId(req.params.referenceId, 'referenceId');
    const body = objectBody(req.body);
    allowedQuery(body, ['dispenseId', 'notes']);
    const [existing] = await db.select({ id: referenceProfiles.id }).from(referenceProfiles).where(eq(referenceProfiles.id, id));
    if (!existing) throw new MissingReference('Reference not found');
    const source = await prepareSource(body);
    const version = await db.transaction(async (tx) => {
      // Serialize concurrent version additions without renumbering or replacing prior versions.
      const [reference] = await tx.select().from(referenceProfiles).where(eq(referenceProfiles.id, id)).for('update');
      if (!reference) throw new MissingReference('Reference not found');
      const [latest] = await tx.select({ number: referenceVersions.versionNumber }).from(referenceVersions)
        .where(eq(referenceVersions.referenceId, id)).orderBy(desc(referenceVersions.versionNumber)).limit(1);
      const [version] = await tx.insert(referenceVersions).values({ ...source, referenceId: id, versionNumber: (latest?.number ?? 0) + 1 }).returning(versionFields);
      return version;
    });
    res.status(201).location(`/api/reference-profiles/${id}/versions/${version.id}`).json(version);
  });

  async function findVersion(referenceId: unknown, versionId: unknown) {
    const [version] = await db.select().from(referenceVersions).where(and(
      eq(referenceVersions.referenceId, positiveId(referenceId, 'referenceId')),
      eq(referenceVersions.id, positiveId(versionId, 'versionId')),
    ));
    if (!version) throw new MissingReference('Reference version not found');
    return version;
  }

  router.get('/reference-profiles/:referenceId/versions/:versionId', async (req, res) => {
    allowedQuery(req.query, []);
    const version = await findVersion(req.params.referenceId, req.params.versionId);
    const { objectKey: _key, sha256: _hash, byteLength: _length, formatVersion: _format,
      sourceDispenseId: _dispense, ...publicVersion } = version;
    res.json(publicVersion);
  });

  router.get('/reference-profiles/:referenceId/versions/:versionId/traces/:channelKey/samples', async (req, res) => {
    allowedQuery(req.query, ['startIndex', 'limit']);
    const version = await findVersion(req.params.referenceId, req.params.versionId);
    const channelKey = req.params.channelKey;
    const trace = version.channels.find((channel) => channel.channelKey === channelKey);
    if (!trace) throw new MissingReference('Reference channel not found');
    const { startIndex, limit } = traceWindow(req.query);
    const document = await store.get(version);
    const channel = document.channels.find((channel) => channel.channelKey === channelKey);
    if (!channel || Object.entries(channelMetadata([channel])[0]).some(([key, value]) => value !== trace[key as keyof ReferenceChannel])) {
      throw new Error('Reference trace metadata mismatch');
    }
    const end = Math.min(startIndex + limit, trace.sampleCount);
    const values = channel.values.slice(startIndex, end);
    const offsetsMs = channel.offsetsMs?.slice(startIndex, end)
      ?? values.map((_, i) => sampleOffset(channel.startOffsetMs!, channel.sampleIntervalMs!, startIndex + i));
    res.json({ versionId: version.id, trace, startIndex, offsetsMs, values, nextStartIndex: end < trace.sampleCount ? end : null });
  });

  return router;
}

export class MissingReference extends Error {}
