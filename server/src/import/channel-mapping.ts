export const exportChannels = {
  'Dispense Pressure (psi)': { channelKey: 'dispense_pressure', unit: 'psi', valueKind: 'measurement' },
  'Fill Pressure (psi)': { channelKey: 'fill_pressure', unit: 'psi', valueKind: 'measurement' },
  'Dispense Position (ml)': { channelKey: 'dispense_position', unit: 'ml', valueKind: 'measurement' },
  'Fill Position (ml)': { channelKey: 'fill_position', unit: 'ml', valueKind: 'measurement' },
  'Dispense Current (mA)': { channelKey: 'dispense_current', unit: 'mA', valueKind: 'measurement' },
  'System Status (code)': { channelKey: 'system_status', unit: null, valueKind: 'code' },
  'Valves Values (bit field)': { channelKey: 'valve_bits', unit: null, valueKind: 'bitfield' },
  'Flow Sensor (ml/s)': { channelKey: 'flow_rate', unit: 'ml/s', valueKind: 'measurement' },
  'N2 Supply (psi)': { channelKey: 'n2_supply_pressure', unit: 'psi', valueKind: 'measurement' },
  'Vacuum Supply (psi)': { channelKey: 'vacuum_supply_pressure', unit: 'psi', valueKind: 'measurement' },
} as const;
