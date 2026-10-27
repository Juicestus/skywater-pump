#!/usr/bin/env python3
"""Add demo records through the SkyWater API. Uses only the Python standard library."""

import argparse
import json
import math
import os
from pathlib import Path
import sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def payload_args(parser):
    parser.add_argument('--data', help='JSON object, or @path/to/file.json')
    parser.add_argument('--set', action='append', default=[], metavar='FIELD=VALUE',
                        help='Set any API field; values can be JSON or plain text. Repeatable.')


def wave_args(parser):
    parser.add_argument('--duration', type=float, default=3, help='Trace duration in seconds (default: 3)')
    parser.add_argument('--sample-ms', type=int, default=20, help='Sample interval in ms (default: 20)')
    parser.add_argument('--start-ms', type=int, default=0, help='Time offset of the first sample (default: 0)')
    parser.add_argument('--phase', type=float, default=0, help='Phase shift in degrees, added to every trace')
    parser.add_argument('--amplitude', type=float, default=2, help='Default pressure wave amplitude')
    parser.add_argument('--offset', type=float, default=5, help='Default pressure wave vertical offset')
    parser.add_argument('--frequency', type=float, default=1, help='Default pressure wave frequency in Hz')
    parser.add_argument('--trace', nargs=6, action='append',
                        metavar=('CHANNEL', 'UNIT', 'AMPLITUDE', 'OFFSET', 'HZ', 'PHASE'),
                        help='Custom sine trace; repeat for multiple channels. Replaces the default pressure trace.')


def parser():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--url', default=os.environ.get('SKYWATER_API_URL', 'http://localhost:5001/api'),
                     help='API base URL (default: SKYWATER_API_URL or http://localhost:5001/api)')
    cli.add_argument('--dry-run', action='store_true', help='Print the HTTP request without sending it')
    commands = cli.add_subparsers(dest='command', required=True)

    pump = commands.add_parser('pump', help='Create a pump, or update its metadata with --id')
    payload_args(pump)
    pump.add_argument('--id', type=int, help='Update this existing pump instead of creating one')
    pump.add_argument('--serial')
    pump.add_argument('--name')
    pump.add_argument('--chemical', help='resistName used for chemical grouping')
    pump.add_argument('--tool')
    pump.add_argument('--coater')
    pump.add_argument('--nozzle')

    dispense = commands.add_parser('dispense', help='Add a dispense, with sine traces by default')
    payload_args(dispense)
    dispense.add_argument('--pump-id', type=int, required=True)
    dispense.add_argument('--cycle', type=int)
    dispense.add_argument('--at', help='ISO timestamp with timezone; defaults to server time')
    dispense.add_argument('--recipe', type=int)
    dispense.add_argument('--reference-cycle', type=int)
    dispense.add_argument('--no-traces', action='store_true', help='Skip automatic waveform generation')
    wave_args(dispense)

    traces = commands.add_parser('traces', help='Attach all channels to a dispense that has no traces yet')
    payload_args(traces)
    traces.add_argument('--dispense-id', type=int, required=True)
    wave_args(traces)

    status = commands.add_parser('status', help='Add a pump status observation')
    payload_args(status)
    status.add_argument('--pump-id', type=int, required=True)
    status.add_argument('--code', type=int)
    status.add_argument('--at', help='ISO timestamp with timezone; defaults to server time')
    status.add_argument('--online', action=argparse.BooleanOptionalAction, default=None)

    alarm = commands.add_parser('alarm', help='Add an alarm event')
    payload_args(alarm)
    alarm.add_argument('--pump-id', type=int, required=True)
    alarm.add_argument('--number', type=int)
    alarm.add_argument('--code', type=int)
    alarm.add_argument('--severity', type=int, help='Severity code, 0 through 4')
    alarm.add_argument('--at', help='ISO timestamp with timezone; defaults to server time')
    return cli


def sine_channels(args):
    if not math.isfinite(args.duration) or args.duration <= 0 or args.sample_ms <= 0:
        raise ValueError('duration and sample-ms must be positive')
    count = math.floor(args.duration * 1000 / args.sample_ms) + 1
    specs = args.trace or [('dispense_pressure', 'psi', args.amplitude, args.offset, args.frequency, 0)]
    if count < 2 or count * len(specs) > 1_000_000:
        raise ValueError('Use at least two samples per trace and at most 1,000,000 total samples')
    channels = []
    for key, unit, amplitude, offset, frequency, phase in specs:
        amplitude, offset, frequency, phase = map(float, (amplitude, offset, frequency, phase))
        phase += args.phase
        if not all(map(math.isfinite, (amplitude, offset, frequency, phase))):
            raise ValueError('Wave parameters must be finite numbers')
        values = [format(offset + amplitude * math.sin(
            2 * math.pi * frequency * (i * args.sample_ms / 1000) + math.radians(phase)
        ), '.6f') for i in range(count)]
        channels.append({
            'channelKey': key, 'unit': None if unit == '-' else unit,
            'valueKind': 'measurement', 'values': values,
            'startOffsetMs': str(args.start_ms), 'sampleIntervalMs': str(args.sample_ms),
        })
    return channels


def request_data(args):
    data = args.data
    if data and data.startswith('@'):
        data = Path(data[1:]).read_text(encoding='utf-8')
    body = json.loads(data) if data else {}
    if not isinstance(body, dict):
        raise ValueError('--data must be a JSON object')
    mappings = {
        'pump': {'serial': 'serialNumber', 'name': 'pumpName', 'chemical': 'resistName',
                 'tool': 'toolName', 'coater': 'coaterName', 'nozzle': 'nozzleName'},
        'dispense': {'cycle': 'cycleNumber', 'at': 'triggeredAt', 'recipe': 'recipeNumber',
                     'reference_cycle': 'referenceCycleNumber'},
        'status': {'code': 'statusCode', 'at': 'observedAt', 'online': 'isOnline'},
        'alarm': {'number': 'alarmNumber', 'code': 'alarmCode', 'severity': 'severityCode', 'at': 'occurredAt'},
    }
    for option, field in mappings.get(args.command, {}).items():
        value = getattr(args, option)
        if value is not None:
            body[field] = value
    for item in args.set:
        key, separator, value = item.partition('=')
        if not separator or not key:
            raise ValueError('--set needs FIELD=VALUE')
        try:
            body[key] = json.loads(value)
        except json.JSONDecodeError:
            body[key] = value

    method = 'POST'
    if args.command == 'pump':
        path = '/pumps' if args.id is None else f'/pumps/{args.id}'
        method = 'POST' if args.id is None else 'PATCH'
    elif args.command == 'traces':
        path = f'/dispenses/{args.dispense_id}/traces'
        if 'channels' not in body:
            body['channels'] = sine_channels(args)
    else:
        suffix = {'dispense': 'dispenses', 'status': 'statuses', 'alarm': 'alarms'}[args.command]
        path = f'/pumps/{args.pump_id}/{suffix}'
        if args.command == 'dispense':
            body.setdefault('jobInfo', 'Synthetic demo data')
            if not args.no_traces and 'traces' not in body:
                body['traces'] = sine_channels(args)
                body.setdefault('sampleIntervalMs', args.sample_ms)
    return method, args.url.rstrip('/') + path, body


def main():
    args = parser().parse_args()
    try:
        method, url, body = request_data(args)
        encoded = json.dumps(body, allow_nan=False).encode('utf-8')
        if args.dry_run:
            print(json.dumps({'method': method, 'url': url, 'body': body}, indent=2))
            return 0
        request = Request(url, data=encoded, method=method, headers={'Content-Type': 'application/json'})
        with urlopen(request, timeout=30) as response:
            print(json.dumps(json.load(response), indent=2))
        return 0
    except HTTPError as error:
        print(f'HTTP {error.code}: {error.read().decode("utf-8", errors="replace")}', file=sys.stderr)
    except (ValueError, OSError, URLError) as error:
        print(f'Error: {error}', file=sys.stderr)
    return 1


if __name__ == '__main__':
    sys.exit(main())
