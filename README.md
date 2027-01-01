# BLOODBOY

En Game Boy (DMG)‑ och Game Boy Color (CGB)‑emulator skriven i [Blood](https://blood.dev) med Blood UI som gränssnitt.

**Spela direkt i webbläsaren:** https://felixarvid2.github.io/Emulation/

![BLOODBOY igång med Tobu Tobu Girl](docs/screenshot.png)

## Innehåll

- **Kärna (`gb.blood`, `apu.blood`)** – DMG‑ och CGB‑hårdvara i ren Blood: CPU (alla opcodes, CB‑prefix, HALT‑bugg, EI‑fördröjning, avbrott) med M‑cycle‑exakt minnes‑ och I/O‑timing, minnesbuss, kassettstyrning MBC1/MBC2/MBC3/MBC5, PPU som ritar per scanline (bakgrund, fönster, sprites, prioritet, STAT/LYC), timer, joypad, serial och cykelnoggrann APU med fyra kanaler.
- **Timer** – DIV/TAC/TIMA/TMA följer hårdvarans kantbeteende: skrivning till DIV eller TAC kan ge en fallande kant som ökar TIMA, och TIMA/TMA under pågående omladdning hanteras enligt Mooneye‑testerna.
- **OAM‑DMA och PPU‑lås** – skrivning till FF46 startar en fördröjd OAM‑DMA (2 M‑cykler innan start, sedan 160 byte med en byte per M‑cykel, med omstart och DMG‑källmappning). Under DMA är OAM låst för CPU:n; VRAM och CGB‑palett‑RAM är låsta under PPU‑mode 3 och OAM under mode 2–3.
- **APU** – frame sequencer styrd av DIV‑biten, längdkontroller, svep, envelope, vågkanal med wave‑RAM‑beteende och brus‑LFSR. Alla tolv Blargg `dmg_sound`‑tester passerar.
- **Batterisparning och RTC** – patroner med batteri (MBC1/2/3/5) sparar sitt RAM automatiskt. I webbläsaren sparas RAM och MBC3‑klockan i `localStorage` per ROM‑filnamn och återställs när samma fil laddas igen; klockan räknar även tid som webbläsaren var stängd. Första gången ett RTC‑spel startas utan sparad klocka sätts tiden från enhetens lokala tid (spel som ställer in klockan själva skriver över den). CLI använder `<rom>.sav` och `<rom>.rtc`; `.rtc`‑filen innehåller en tidsstämpel så att klockan räknar offline‑tid mellan CLI‑körningar. Panelen visar `BATTERY` för sådana patroner.
- **Snabbsparningar** – hela emulatorns tillstånd (CPU, minne, PPU, timer, APU, mapper och RTC) sparas och läses med **F5**/**F9** eller knapparna **SAVE STATE**/**LOAD STATE**. En snabbplats per ROM sparas i `localStorage`.
- **Game Boy Color** – CGB‑ och CGB‑kompatibla patroner (flagga `0x80`/`0xC0`) startar i CGB‑läge: 15‑bitars färgpaletter (8 bakgrunds‑ och 8 spritepaletter via BGPI/BGPD och OBPI/OBPD), två VRAM‑bankar med tile‑attribut (palett, VRAM‑bank, X/Y‑flip, BG‑till‑OAM‑prioritet), åtta WRAM‑bankar (SVBK), HDMA/GDMA (FF51–FF55) och dubbel hastighet via KEY1/STOP. I webbläsaren visas CGB‑spelets egna färger och panelen visar `CGB-001` / `CGB COLOR` i stället för DMG‑paletterna.
- **Gränssnitt (`ui.blood`, `web.blood`, `web/`)** – Blood UI ritar konsolen, knapparna och paletterna i WebAssembly via Bloods officiella `ui.web`. Webbläsarens `player.js` matar emulatorn per bildruta, ritar 160×144‑bilden på canvasen och skickar ljud via AudioWorklet (`web/audio-worklet.js`, med ScriptProcessor som reserv). Spelkontroller (Gamepad‑API) och pekskärmknappar på mobil stöds också.
- **Mobil layout** – på smala porträttskärmar visas en stor spelyta med knapprad under (LOAD ROM, PAUSE, RESET, SOUND, EXPORT/IMPORT .SAV, SAVE/LOAD STATE) och styrkors/knappar längst ned. I landskap ligger panelen ovanför pekskärmknapparna.
- **PWA och offline** – `web/manifest.webmanifest`, `web/sw.js` och `web/pwa.js` gör sidan installerbar. Service workern förcachar sidan, standardrommarna och ikonerna så att spelet startar utan nätverk. Öka `CACHE_VERSION` i `web/sw.js` när webbfilerna ändras.
- **CLI (`cli.blood`)** – huvudlös körare för test‑ROM och skärmdumpar (PPM). Läser och skriver batterisparfiler bredvid ROM‑filen.

## Kör webbversionen

Sidan ligger på **https://felixarvid2.github.io/Emulation/** och publiceras automatiskt från `web/` av `.github/workflows/pages.yml` varje gång `main` uppdateras.

Kör den lokalt i stället:

```sh
python3 -m http.server 3000 --directory web
# öppna http://localhost:3000
```

`web/` är en komplett statisk sida. `tobu.gb` laddas automatiskt från `web/roms/`.
Knappen **LOAD ROM** eller att släppa en `.gb`‑ eller `.gbc`‑fil på sidan laddar ett annat spel. CGB‑spel visas i sina egna färger; DMG‑spel använder den valda paletten.

### Spela

Klicka på konsolen en gång (ger fokus och startar ljudet), använd sedan tangenterna:

| Tangent | Game Boy |
|---|---|
| Piltangenter | Styrkors |
| Z | A |
| X | B |
| Enter | Start |
| Shift | Select |
| Håll Tab | Snabbspolning (4×) |
| F5 | Spara snabbsparning |
| F9 | Läs snabbsparning |

**PAUSE/RESUME**, **RESET**, **LOAD ROM**, **EXPORT .SAV**/**IMPORT .SAV** (batterisparfiler), **SAVE STATE · F5**/**LOAD STATE · F9**, **SOUND ON/OFF** och de fyra paletterna (BLOOD, DMG, POCKET, NOIR) styrs med musen eller tangentbordet (Tab + Enter).

En standardkontroll (Gamepad‑API) fungerar direkt: A/B, Start/Select, styrkors och vänster spak. På telefon och surfplatta visas en stor skärm, knappraden och pekskärmknappar. Spel med batteri sparar automatiskt till webbläsarens `localStorage`. Sidan kan läggas till på hemskärmen och fungerar offline efter första besöket.

## Bygg och testa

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

# Allt i ett: typkontroll, enhetstester, CLI/WASM‑bygge och ROM‑tester om /tmp/roms finns
scripts/check.sh
```

CI i `.github/workflows/ci.yml` kör JavaScript‑syntaxkontroll, `blood check` och `blood test --engine vm` vid push och pull request.

## Teststatus

Kört i den här miljön (Blood 0.0.29):

- `blood test --engine vm`: **33 enhetstester**, alla gröna. De täcker CPU, PPU, timer (inkl. DIV/TAC‑kanter och omladdning), OAM‑DMA‑fördröjning och lås, MBC, APU, EI;HALT, CGB (detektering, VRAM/WRAM‑bankar, palett‑RAM, dubbel hastighet, CGB‑PPU, HDMA/GDMA), MBC3‑RTC (tick, latch, överrullning, halt, spara/ladda och offline‑sekunder) samt batterispar‑API, snabbsparning (spara, ändra, läs tillbaka, avvisa trunkerad data) och PWA‑oberoende kärnlogik.
- Blargg `cpu_instrs.gb`: alla 11 deltester + `Passed`.
- Blargg `instr_timing.gb`: `Passed`.
- Blargg `mem_timing.gb`: alla tre deltester + `Passed`.
- Blargg `halt_bug.gb`: `Passed`.
- Blargg `dmg_sound`: **12 av 12** tester visar `Passed` (01 registers, 02 len ctr, 03 trigger, 04 sweep, 05 sweep details, 06 overflow on trigger, 07 len sweep period sync, 08 len ctr during power, 09 wave read while on, 10 wave trigger while on, 11 regs after power, 12 wave write while on).
- Blargg `oam_bug`: **2 av 8** visar `Passed` (`3-non_causes`, `6-timing_no_bug`); övriga kräver DMG:s OAM‑bugg (se begränsningar).
- Mooneye acceptanstester (75 ROM:ar i denna miljö): **51 passerar**. Alla fem OAM‑DMA‑testerna, alla `timer`‑tester utom `tima_write_reloading`, samt `cpu_instrs`‑nära CPU‑tester som `call_timing`, `jp_timing`, `push_timing`, `pop_timing`, `ret_timing`, `reti_timing`, `rst_timing`, `add_sp_e_timing`, `ld_hl_sp_e_timing`, `ei_timing`, `intr_timing`, `rapid_di_ei` och `instr__daa` passerar. Kvarvarande fel är främst PPU‑timing (mode 3‑längd/STAT/LCD‑påslagning), vissa boot‑ och `-S`/`-mgb`/`-sgb`/`-dmg0`‑varianter, `ei_sequence`, `interrupts__ie_push`, `serial__boot_sclk_align` och `timer__tima_write_reloading`.
- `dmg-acid2.gb`: 0 pixelfel av 23040 mot referensbilden.
- `cgb-acid2.gbc`: 0 pixelfel av 23040 mot referensbilden.
- `tobu.gb` (Tobu Tobu Girl), `2048.gb` och µCity (`ucity.gbc`, CGB, MBC5): startar, ritar och spelar i CLI och webbläsaren.
- Snabbspolning: uppmätt 61 fps normalt mot 242 fps med Tab (cirka 4×) i förhandsvisningen.
- Snabbsparningar i webbläsaren: F5 sparade 58 018 byte för `tobu.gb`, F9 återställde bildrutanumret från 131 till 41 och visade `Loaded state`; knapparna finns i panelen och i mobilknappraden.
- Ljud av/på: gain växlar 0 ↔ 0.7, etiketten `SOUND ON/OFF` och `localStorage` följer med.
- `.sav` export/import i webbläsaren: export gav 8192 byte, import av en ändrad fil gav förväntad skärmfärg och lagrad byte.
- RTC i webbläsaren: första starten satte klockan från enhetens lokala tid (samma timme/minut/sekund), sparade tidsstämpeln och räknade sedan uppåt; en lagrad klocka (+3 s) återställdes korrekt. CLI:s `<rom>.rtc` sparade tidsstämpel och räknade +3661 s offline (23:59:59 → dag 1, 01:01:00).
- PWA: service workern cachade 18 filer under `bloodboy-v5`; efter omladdning med nätverket avstängt startade sidan och `tobu.gb` spelade offline.
- Mobil layout: vid 390×844 visas stor skärm (356×320), åtta knappar i tre rader och pekskärm från y=704 utan överlapp; landskap 844×390 har panelen ovanför pekskärmen.
- GitHub Pages: sidan bygger och publiceras automatiskt från `web/`.

## Kända begränsningar

- Batterisparfiler och snabbsparningar i webbläsaren ligger i `localStorage` och följer därför webbläsaren och enheten; de synkas inte mellan enheter. Det finns en snabbplats per ROM, och snabbsparningen innehåller inte ROM‑bilden (samma ROM måste vara laddad).
- DMG:s OAM‑bugg (korruption vid OAM‑åtkomst och INC/DEC rp under mode 2/3) är inte implementerad, så `oam_bug` 1, 2, 4, 5, 7 och 8 misslyckas.
- En timer‑detalj (`timer__tima_write_reloading`) och flera PPU‑/boot‑timingtester i Mooneye är fortfarande fel. LCD‑påslagning och mode 3‑längder är förenklade.
- APU:n klarar alla `dmg_sound`‑tester men ljudet är inte lyssnat på av en människa i denna miljö; endast nivå, buffert och vågform är kontrollerade.
- Den inbyggda `web/`‑värden är Bloods `ui.web`‑host med Canvas 2D (WebGPU är avstängt så förhandsvisning fungerar utan GPU). Desktopfönster med native wgpu är inte byggt här eftersom wgpu‑native och Wayland/XCB‑paket saknas i miljön.
- CGB‑läget saknar infraröd port, SGB saknas helt, och CGB‑starttillståndet sätts direkt i stället för via en boot‑ROM.
- Länkkabel/Serial‑transfer är inte emulerad (endast enkelriktad test‑UART).
- PWA‑cachen uppdateras när `CACHE_VERSION` i `web/sw.js` höjs; nya filer måste också läggas till i `PRECACHE`.

## Filstruktur

| Fil | Roll |
|---|---|
| `gb.blood`, `apu.blood` | Emulatorkärnan |
| `gb_tests.blood` | Enhetstester |
| `ui.blood` | Blood UI‑modell, layout och meddelanden |
| `web.blood` | Wasm‑exporter för UI och emulatorbrygga |
| `web/index.html`, `web/player.js` | Webbvärd, canvas, tangentbord, spelkontroll, pekskärm, ROM‑laddning, batterisparning, snabbsparningar, WebAudio |
| `web/audio-worklet.js` | AudioWorklet‑processor för ljuduppspelning |
| `web/sw.js`, `web/pwa.js`, `web/manifest.webmanifest`, `web/icons/` | Service worker, registrering, manifest och ikoner för offline/PWA |
| `web/host.js`, `web/render.js`, ... | Bloods `ui.web`‑värd (0.0.29), med några små patchar markerade `BLOODBOY` |
| `cli.blood` | Huvudlös körare |
| `scripts/check.sh` | Kör typkontroll, enhetstester, byggen och ROM‑tester |
| `.github/workflows/pages.yml` | Publicerar `web/` till GitHub Pages |
| `.github/workflows/ci.yml` | CI: JS‑syntax, `blood check`, `blood test` |
| `roms/`, `web/roms/` | Open source‑homebrew och credits |

## ROM och licenser

Inga Nintendo‑ROM finns med. Standardrommen är hembryggda och öppna: se [roms/CREDITS.md](roms/CREDITS.md).

- **Tobu Tobu Girl** av Tangram Games – MIT (kod) / CC BY 4.0 (grafik och musik)
- **2048‑gb** av Sanqui m.fl. – öppen källkod, se credits

CGB‑läget är testat med [cgb‑acid2](https://github.com/mattcurrie/cgb-acid2) (pixelperfekt) och [µCity](https://github.com/AntonioND/ucity) (start, meny och spel). Inga av dem ingår i repot.
