import type { ReferenceVersion } from './api'

export const sourceCaption = (source: ReferenceVersion['source']) =>
  `${source.pumpSerial} · Cycle ${source.cycleNumber} · ${new Date(source.triggeredAt).toLocaleString()}`
