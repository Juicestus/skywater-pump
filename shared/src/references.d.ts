// Shared wire types only: portal references never alter the source pump comparison.
export interface ReferenceSource {
  kind: 'dispense';
  dispenseId: number;
  pumpSerial: string;
  pumpName: string | null;
  chemical: string;
  cycleNumber: number;
  triggeredAt: string;
  recipeNumber: number | null;
  referenceCycleNumber: number | null;
  pressureMatchPct: string | null;
  flowMatchPct: string | null;
}

export interface ReferenceChannel {
  channelKey: string;
  unit: string | null;
  valueKind: 'measurement' | 'code' | 'bitfield';
  sampleCount: number;
  startOffsetMs: string;
  sampleIntervalMs: string | null;
}

export interface ReferenceVersion {
  id: number;
  referenceId: number;
  versionNumber: number;
  notes: string | null;
  createdAt: string;
  source: ReferenceSource;
  channels: ReferenceChannel[];
}

export interface ReferenceProfile {
  id: number;
  name: string;
  chemical: string;
  description: string | null;
  createdAt: string;
  latestVersion: ReferenceVersion;
}

export interface ReferenceInput { dispenseId: number; notes?: string }

export interface ReferenceSamplePage {
  versionId: number;
  trace: ReferenceChannel;
  startIndex: number;
  offsetsMs: string[];
  values: (string | null)[];
  nextStartIndex: number | null;
}
