import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { sampleProfileExports, dispenseTraces, dispenses, pumps } from '../db/schema.js';
import { insertNativeTrace } from '../db/traces.js';
import { parseProfileCsv } from './profile-csv.js';

// Development sample import. Bridge collection will have its own ingestion logic.
export async function importProfile(db: Database, bytes: Uint8Array, sourceFilename: string) {
  const profile = parseProfileCsv(bytes, sourceFilename);
  return db.transaction(async (tx) => {
    // Historical imports must not overwrite a pump's current installation details.
    await tx.insert(pumps).values(profile.pump).onConflictDoNothing({ target: pumps.serialNumber });
    const [pump] = await tx.select({ id: pumps.id }).from(pumps)
      .where(eq(pumps.serialNumber, profile.pump.serialNumber));
    if (!pump) throw new Error('Pump identity could not be resolved');

    const [inserted] = await tx.insert(dispenses).values({ ...profile.dispense, pumpId: pump.id })
      .onConflictDoNothing({ target: [dispenses.pumpId, dispenses.cycleNumber, dispenses.triggeredAt] })
      .returning({ id: dispenses.id });
    if (!inserted) {
      const [existing] = await tx.select({ id: dispenses.id, sourceSha256: sampleProfileExports.sourceSha256 })
        .from(dispenses).leftJoin(sampleProfileExports, eq(sampleProfileExports.dispenseId, dispenses.id)).where(and(
          eq(dispenses.pumpId, pump.id),
          eq(dispenses.cycleNumber, profile.dispense.cycleNumber),
          eq(dispenses.triggeredAt, profile.dispense.triggeredAt),
        )).for('update', { of: dispenses });
      if (!existing || existing.sourceSha256 !== profile.sampleExport.sourceSha256) {
        throw new Error('A different file already exists for this pump, cycle, and trigger time; nothing was overwritten.');
      }
      // Upgrade old development fixtures without replacing existing native channels.
      const [trace] = await tx.select({ id: dispenseTraces.id }).from(dispenseTraces)
        .where(eq(dispenseTraces.dispenseId, existing.id)).limit(1);
      if (!trace) {
        for (const series of profile.traces) await insertNativeTrace(tx, { ...series, dispenseId: existing.id });
      }
      return { pumpId: pump.id, dispenseId: existing.id, imported: false, sampleCount: profile.sampleExport.sampleCount };
    }
    await tx.insert(sampleProfileExports).values({ dispenseId: inserted.id, ...profile.sampleExport });
    for (const series of profile.traces) await insertNativeTrace(tx, { ...series, dispenseId: inserted.id });
    return { pumpId: pump.id, dispenseId: inserted.id, imported: true, sampleCount: profile.sampleExport.sampleCount };
  });
}
