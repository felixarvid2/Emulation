#!/usr/bin/env bash
# Run BLOODBOY checks: type check, unit tests, CLI/wasm builds and the
# optional test-ROM suite when the ROMs are available locally.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1

# Same toolchain environment as README.md.
export PATH="$HOME/.blood/bin:$PATH"
export LD_LIBRARY_PATH="$HOME/.local/llvm19/root/usr/lib/x86_64-linux-gnu:$HOME/.local/llvm19/root/usr/lib/llvm-19/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export BLOOD_CC="${BLOOD_CC:-$HOME/.local/llvm19/root/usr/lib/llvm-19/bin/clang}"
export BLOOD_WASM_LD="${BLOOD_WASM_LD:-$HOME/.local/llvm19/root/usr/lib/llvm-19/bin/wasm-ld}"

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/bloodboy-check.XXXXXX")"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

FAIL=0
step() { printf '\n==> %s\n' "$*"; }
ok() { printf 'PASS: %s\n' "$*"; }
bad() { printf 'FAIL: %s\n' "$*"; FAIL=1; }

if ! command -v blood >/dev/null 2>&1; then
  echo "error: 'blood' not found in PATH (expected at \$HOME/.blood/bin/blood)" >&2
  exit 1
fi

step "blood check"
if blood check; then ok "blood check"; else bad "blood check"; fi

step "blood test --engine vm"
if blood test --engine vm; then ok "blood test"; else bad "blood test"; fi

CLI="$TMP_DIR/bloodboy-cli"
WASM="$TMP_DIR/surface.wasm"

step "build CLI"
if blood build bloodboy.cli.main -o "$CLI"; then ok "CLI build"; else bad "CLI build"; fi

step "build wasm"
if blood build bloodboy.app --cdylib --target wasm32-unknown-unknown -o "$WASM"; then
  ok "wasm build"
else
  bad "wasm build"
fi

# Optional ROM tests. ROMs are not part of the repository; point
# BLOODBOY_ROM_DIR at a folder with the test ROMs (default: /tmp/roms).
ROM_DIR="${BLOODBOY_ROM_DIR:-/tmp/roms}"
if [ -x "$CLI" ]; then
  run_serial_rom() {
    local rom="$1"
    local frames="$2"
    local name
    name="$(basename "$rom")"
    if [ ! -f "$rom" ]; then
      echo "SKIP: $name (not found in $ROM_DIR)"
      return 0
    fi
    step "ROM $name"
    local out
    if command -v timeout >/dev/null 2>&1; then
      out="$(timeout 90 "$CLI" "$rom" "$frames" 2>&1)"
    else
      out="$("$CLI" "$rom" "$frames" 2>&1)"
    fi
    if printf '%s' "$out" | grep -q 'Passed'; then
      ok "$name"
    else
      bad "$name"
      printf '%s\n' "$out" | tail -n 15
    fi
  }

  run_acid2() {
    local rom="$1"
    local ref="$2"
    local name
    name="$(basename "$rom")"
    if [ ! -f "$rom" ] || [ ! -f "$ref" ] || [ ! -f /tmp/gbcompare.py ]; then
      echo "SKIP: $name (ROM, reference image or /tmp/gbcompare.py missing)"
      return 0
    fi
    step "acid2 $name"
    local ppm="$TMP_DIR/$name.ppm"
    if ! command -v timeout >/dev/null 2>&1 || timeout 60 "$CLI" "$rom" 120 "$ppm" >/dev/null 2>&1; then
      if [ ! -f "$ppm" ]; then
        bad "$name (no screenshot written)"
        return 0
      fi
    fi
    local cmp
    cmp="$(python3 /tmp/gbcompare.py "$ref" "$ppm" 2>&1)"
    printf '%s\n' "$cmp"
    if printf '%s' "$cmp" | grep -q 'diff pixels: 0 '; then
      ok "$name"
    else
      bad "$name"
    fi
  }

  run_oam_bug() {
    local rom="$1"
    local frames="$2"
    local name="oam_bug"
    if [ ! -f "$rom" ]; then
      echo "SKIP: $name (not found in $ROM_DIR)"
      return 0
    fi
    step "ROM $name"
    local work="$TMP_DIR/oam_bug"
    mkdir -p "$work"
    cp "$rom" "$work/$name.gb"
    rm -f "$work/$name.gb.sav"
    if command -v timeout >/dev/null 2>&1; then
      timeout 90 "$CLI" --dmg "$work/$name.gb" "$frames" >/dev/null 2>&1
    else
      "$CLI" --dmg "$work/$name.gb" "$frames" >/dev/null 2>&1
    fi
    if [ ! -f "$work/$name.gb.sav" ]; then
      bad "$name (no result RAM written)"
      return 0
    fi
    if python3 - "$work/$name.gb.sav" <<'PY'
import sys
d = open(sys.argv[1], 'rb').read()
ok = len(d) >= 4 and d[0] == 0 and d[1] == 0xDE and d[2] == 0xB0 and d[3] == 0x61
ok = ok and all(('%02d:ok' % i).encode() in d for i in range(1, 9))
sys.exit(0 if ok else 1)
PY
    then
      ok "$name"
    else
      bad "$name"
      python3 - "$work/$name.gb.sav" <<'PY'
import sys
d = open(sys.argv[1], 'rb').read()
print('result byte:', d[0] if d else None)
print('text:', d[4:220].split(b'\x00')[0])
PY
    fi
  }

  if [ -d "$ROM_DIR" ]; then
    run_serial_rom "$ROM_DIR/mem_timing.gb" 2000
    run_serial_rom "$ROM_DIR/instr_timing.gb" 2000
    run_serial_rom "$ROM_DIR/cpu_instrs.gb" 6000
    run_oam_bug "$ROM_DIR/oam_bug.gb" 2000
    run_acid2 "$ROM_DIR/dmg-acid2.gb" "$ROM_DIR/acid2-reference.png"
    run_acid2 "$ROM_DIR/cgb-acid2.gbc" "$ROM_DIR/cgb-acid2-reference.png"
  else
    echo
    echo "No ROM test folder at $ROM_DIR; skipping ROM tests."
  fi
fi

echo
if [ "$FAIL" -eq 0 ]; then
  echo "All checks passed."
else
  echo "Some checks failed."
fi
exit "$FAIL"
