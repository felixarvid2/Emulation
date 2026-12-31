# BLOODBOY

En Game Boy (DMG)‑emulator skriven i [Blood](https://blood.dev) med Blood UI som gränssnitt.

**Spela direkt i webbläsaren:** https://felixarvid2.github.io/Emulation/

![BLOODBOY igång med Tobu Tobu Girl](docs/screenshot.png)

## Innehåll

- **Kärna (`gb.blood`, `apu.blood`)** – DMG‑hårdvara i ren Blood: CPU (alla opcodes, CB‑prefix, HALT‑bugg, EI‑fördröjning, avbrott), minnesbuss, kassettstyrning MBC1/MBC2/MBC3/MBC5, PPU som ritar per scanline (bakgrund, fönster, sprites, prioritet, STAT/LYC), timer, joypad, serial och APU med fyra kanaler.
- **Gränssnitt (`ui.blood`, `web.blood`, `web/`)** – Blood UI ritar konsolen, knapparna och paletterna i WebAssembly via Bloods officiella `ui.web`. Webbläsarens `player.js` matar emulatorn per bildruta, ritar 160×144‑bilden på canvasen och skickar ljud till WebAudio.
- **CLI (`cli.blood`)** – huvudlös körare för test‑ROM och skärmdumpar (PPM). Används av testkommandona nedan.

## Kör webbversionen

Sidan ligger på **https://felixarvid2.github.io/Emulation/** och publiceras automatiskt från `web/` av `.github/workflows/pages.yml` varje gång `main` uppdateras.

Kör den lokalt i stället:

```sh
python3 -m http.server 3000 --directory web
# öppna http://localhost:3000
```

`web/` är en komplett statisk sida. `tobu.gb` laddas automatiskt från `web/roms/`.
Knappen **LOAD ROM** eller att släppa en `.gb`‑fil på sidan laddar ett annat spel.

### Spela

Klicka på konsolen en gång (ger fokus och startar ljudet), använd sedan tangenterna:

| Tangent | Game Boy |
|---|---|
| Piltangenter | Styrkors |
| Z | A |
| X | B |
| Enter | Start |
| Shift | Select |

**PAUSE/RESUME**, **RESET**, **LOAD ROM** och de fyra paletterna (BLOOD, DMG, POCKET, NOIR) styrs med musen eller tangentbordet (Tab + Enter).

## Bygg

Kräver Blood 0.0.29 samt clang och wasm‑ld från LLVM 19.

```sh
export PATH="$HOME/.blood/bin:$PATH"
export LD_LIBRARY_PATH="$HOME/.local/llvm19/root/usr/lib/x86_64-linux-gnu:$HOME/.local/llvm19/root/usr/lib/llvm-19/lib"
export BLOOD_CC="$HOME/.local/llvm19/root/usr/lib/llvm-19/bin/clang"
export BLOOD_WASM_LD="$HOME/.local/llvm19/root/usr/lib/llvm-19/bin/wasm-ld"

# Webversion (Blood UI via ui.web)
blood build bloodboy.app --cdylib --target wasm32-unknown-unknown -o web/surface.wasm

# CLI
blood build bloodboy.cli.main -o bloodboy-cli

# Kontroller
blood check
blood test --engine vm
blood lint
```

## Teststatus

Kört i den här miljön:

- `blood test --engine vm`: 21 enhetstester, alla gröna (CPU, PPU, timer, MBC, APU, EI;HALT).
- Blargg `cpu_instrs.gb`: alla 11 deltester + `Passed`.
- Blargg `instr_timing.gb`: `Passed`.
- `dmg-acid2.gb`: 0 pixelfel mot referensbilden.
- `tobu.gb` (Tobu Tobu Girl) och `2048.gb`: startar, ritar och spelar i både CLI och webbläsaren. Start, styrning, paus, återstart, palettbyte, ROM‑byte och ljudflöde är provat i förhandsvisningen.
- GitHub Pages: sidan bygger och publiceras automatiskt från `web/`.

## Kända begränsningar

- `mem_timing.gb` klarar inte testet: minnesaccesser har inte M‑cycle‑exakt timing.
- MBC3‑klockan (RTC) är inte emulerad och batteriminne sparas inte.
- APU:n är fungerande men förenklad (fas och envelope räknas per ljudexempel, inte per cykel) och är inte lyssnad på av en människa i denna miljö.
- Den inbyggda `web/`‑värden är Bloods `ui.web`‑host med Canvas 2D (WebGPU är avstängt så förhandsvisning fungerar utan GPU). Desktopfönster med native wgpu är inte byggt här eftersom wgpu‑native och Wayland/XCB‑paket saknas i miljön.
- Sprites och bakgrund är pixelkorrekta för DMG (dmg‑acid2), men GBC‑läget (dubbel hastighet, färg) stöds inte.

## Filstruktur

| Fil | Roll |
|---|---|
| `gb.blood`, `apu.blood` | Emulatorkärnan |
| `gb_tests.blood` | Enhetstester |
| `ui.blood` | Blood UI‑modell, layout och meddelanden |
| `web.blood` | Wasm‑exporter för UI och emulatorbrygga |
| `web/index.html`, `web/player.js` | Webbvärd, canvas, tangentbord, ROM‑laddning, WebAudio |
| `web/host.js`, `web/render.js`, ... | Bloods `ui.web`‑värd (0.0.29), med några små patchar markerade `BLOODBOY` |
| `cli.blood` | Huvudlös körare |
| `.github/workflows/pages.yml` | Publicerar `web/` till GitHub Pages |
| `roms/`, `web/roms/` | Open source‑homebrew och credits |

## ROM och licenser

Inga Nintendo‑ROM finns med. Standardrommen är hembryggda och öppna: se [roms/CREDITS.md](roms/CREDITS.md).

- **Tobu Tobu Girl** av Tangram Games – MIT (kod) / CC BY 4.0 (grafik och musik)
- **2048‑gb** av Sanqui m.fl. – öppen källkod, se credits
