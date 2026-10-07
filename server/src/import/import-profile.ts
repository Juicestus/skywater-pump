import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { dispenseTraces, dispenses, pumps } from '../db/schema.js';
import { parseProfileCsv } from './profile-csv.js';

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
      const [existing] = await tx.select({ id: dispenses.id, sourceSha256: dispenses.sourceSha256 })
        .from(dispenses).where(and(
          eq(dispenses.pumpId, pump.id),
          eq(dispenses.cycleNumber, profile.dispense.cycleNumber),
          eq(dispenses.triggeredAt, profile.dispense.triggeredAt),
        ));
      if (!existing || existing.sourceSha256 !== profile.dispense.sourceSha256) {
        throw new Error('A different file already exists for this pump, cycle, and trigger time; nothing was overwritten.');
      }
      return { pumpId: pump.id, dispenseId: existing.id, imported: false, sampleCount: profile.trace.sampleCount };
    }
    await tx.insert(dispenseTraces).values({ dispenseId: inserted.id, ...profile.trace });
    return { pumpId: pump.id, dispenseId: inserted.id, imported: true, sampleCount: profile.trace.sampleCount };
  });
}
