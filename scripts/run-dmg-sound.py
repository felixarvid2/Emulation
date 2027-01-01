#!/usr/bin/env python3
"""Run the Blargg dmg_sound single test ROMs through bloodboy-cli.

The ROMs write their result text to cartridge RAM; bloodboy-cli saves that RAM
to <rom>.sav next to the ROM. Each test must print "Passed".
"""
import argparse
import glob
import os
import shutil
import subprocess
import sys
import tempfile


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cli', default='/tmp/bloodboy-cli')
    parser.add_argument('--rom-dir', required=True, help='folder with rom_singles/*.gb')
    parser.add_argument('--frames', default='2000')
    args = parser.parse_args()

    roms = sorted(glob.glob(os.path.join(args.rom_dir, 'rom_singles', '*.gb')))
    if not roms:
        roms = sorted(glob.glob(os.path.join(args.rom_dir, '*.gb')))
    if not roms:
        print('error: no ROM files in', args.rom_dir)
        return 2

    passed = []
    failed = []
    work = tempfile.mkdtemp(prefix='bloodboy-dmg-sound.')
    try:
        for i, rom in enumerate(roms, 1):
            name = os.path.basename(rom)
            copy = os.path.join(work, '{:02d}.gb'.format(i))
            shutil.copyfile(rom, copy)
            sav = copy + '.sav'
            if os.path.exists(sav):
                os.remove(sav)
            try:
                subprocess.run(
                    [args.cli, '--dmg', copy, args.frames],
                    capture_output=True,
                    timeout=60,
                )
            except Exception:
                pass
            data = b''
            if os.path.exists(sav):
                with open(sav, 'rb') as fh:
                    data = fh.read()
            text = data[4:].split(b'\x00')[0]
            ok = len(data) >= 4 and data[:4] == b'\x00\xde\xb0\x61' and b'Passed' in text
            if ok:
                passed.append(name)
            else:
                failed.append((name, text[:80]))
    finally:
        shutil.rmtree(work, ignore_errors=True)

    print('dmg_sound: pass {} fail {}'.format(len(passed), len(failed)))
    for name, text in failed:
        print('FAIL', name, text)
    return 0 if not failed else 1


if __name__ == '__main__':
    sys.exit(main())
