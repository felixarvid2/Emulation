#!/usr/bin/env python3
"""Run the Mooneye acceptance test ROMs through bloodboy-cli.

Each ROM is run with the hardware model named in its file name. A test passes
when the emulated serial port prints the Mooneye fibonacci signature (03 05 08).
"""
import argparse
import glob
import os
import subprocess
import sys


def model_for(name):
    base = os.path.basename(name)
    if '-dmg0' in base:
        return 'dmg0'
    if '-mgb' in base:
        return 'mgb'
    if '-sgb2' in base:
        return 'sgb2'
    if base.endswith('-sgb.gb') or base.endswith('-S.gb'):
        return 'sgb'
    return 'dmg'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cli', default='/tmp/bloodboy-cli')
    parser.add_argument('--rom-dir', required=True, help='folder that contains acceptance/')
    parser.add_argument('--frames', default='400')
    parser.add_argument('--filter', default='')
    args = parser.parse_args()

    if os.path.basename(os.path.normpath(args.rom_dir)) == 'acceptance':
        root = args.rom_dir
    else:
        found = sorted(glob.glob(os.path.join(args.rom_dir, '**', 'acceptance'), recursive=True))
        root = found[0] if found else ''
    if not root or not os.path.isdir(root):
        print('error: no acceptance folder in', args.rom_dir)
        return 2
    roms = sorted(glob.glob(os.path.join(root, '**', '*.gb'), recursive=True))
    if not roms:
        print('error: no ROM files in', root)
        return 2

    passed = []
    failed = []
    for rom in roms:
        name = os.path.relpath(rom, root)
        if args.filter and args.filter not in name:
            continue
        model = model_for(name)
        try:
            proc = subprocess.run(
                [args.cli, '--model', model, rom, args.frames],
                capture_output=True,
                timeout=30,
            )
            out = proc.stdout
        except Exception:
            out = b''
        if b'\x03\x05\x08' in out:
            passed.append(name)
        else:
            failed.append((name, model))

    print('mooneye: pass {} fail {}'.format(len(passed), len(failed)))
    for name, model in failed:
        print('FAIL', name, '(' + model + ')')
    return 0 if not failed else 1


if __name__ == '__main__':
    sys.exit(main())
