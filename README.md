# BLOODBOY

En Game Boy (DMG)‑ och Game Boy Color (CGB)‑emulator skriven i [Blood](https://blood.dev) med Blood UI som gränssnitt.

**Spela direkt i webbläsaren:** https://felixarvid2.github.io/Emulation/

![BLOODBOY igång med Tobu Tobu Girl](docs/screenshot.png)

## Innehåll

- **Kärna (`gb.blood`, `apu.blood`)** – DMG‑ och CGB‑hårdvara i ren Blood: CPU (alla opcodes, CB‑prefix, HALT‑bugg, EI‑fördröjning, avbrott) med M‑cycle‑exakt minnes‑ och I/O‑timing, minnesbuss, kassettstyrning MBC1/MBC2/MBC3/MBC5, PPU som ritar per scanline (bakgrund, fönster, sprites, prioritet, STAT/LYC), timer, joypad, serial och APU med fyra kanaler.
- **Batterisparning och RTC** – patroner med batteri (MBC1/2/3/5) sparar sitt RAM automatiskt. I webbläsaren sparas RAM och MBC3‑klockan i `localStorage` per ROM‑filnamn och återställs när samma fil laddas igen; klockan räknar även tid som webbläsaren var stängd. CLI använder sidofilerna `<rom>.sav` och `<rom>.rtc`. Panelen visar `BATTERY` för sådana patroner.
- **Game Boy Color** – CGB‑ och CGB‑kompatibla patroner (flagga `0x80`/`0xC0`) startar i CGB‑läge: 15‑bitars färgpaletter (8 bakgrunds‑ och 8 spritepaletter via BGPI/BGPD och OBPI/OBPD), två VRAM‑bankar med tile‑attribut (palett, VRAM‑bank, X/Y‑flip, BG‑till‑OAM‑prioritet), åtta WRAM‑bankar (SVBK), HDMA/GDMA (FF51–FF55) och dubbel hastighet via KEY1/STOP. I webbläsaren visas CGB‑spelets egna färger och panelen visar `CGB-001` / `CGB COLOR` i stället för DMG‑paletterna.
- **Gränssnitt (`ui.blood`, `web.blood`, `web/`)** – Blood UI ritar konsolen, knapparna och paletterna i WebAssembly via Bloods officiella `ui.web`. Webbläsarens `player.js` matar emulatorn per bildruta, ritar 160×144‑bilden på canvasen och skickar ljud via AudioWorklet (`web/audio-worklet.js`, med ScriptProcessor som reserv). Spelkontroller (Gamepad‑API) och pekskärmknappar på mobil stöds också.
- **CLI (`cli.blood`)** – huvudlös körare för test‑ROM och skärmdumpar (PPM). Läser och skriver batterisparfiler bredvid ROM‑filen. Används av testkommandona nedan.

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

**PAUSE/RESUME**, **RESET**, **LOAD ROM** och de fyra paletterna (BLOOD, DMG, POCKET, NOIR) styrs med musen eller tangentbordet (Tab + Enter).

En standardkontroll (Gamepad‑API) fungerar direkt: A/B, Start/Select, styrkors och vänster spak. På telefon och surfplatta visas pekskärmknappar längst ned på sidan. Spel med batteri sparar automatiskt till webbläsarens `localStorage`.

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

- `blood test --engine vm`: 29 enhetstester, alla gröna (CPU, PPU, timer, MBC, APU, EI;HALT, CGB: detektering, VRAM/WRAM‑bankar, palett‑RAM, dubbel hastighet, CGB‑PPU och HDMA/GDMA, MBC3‑RTC: tick, latch, överrullning, halt och spara/ladda, samt batterispar‑API).
- Blargg `cpu_instrs.gb`: alla 11 deltester + `Passed`.
- Blargg `instr_timing.gb`: `Passed`.
- Blargg `mem_timing.gb`: alla tre deltester (`01-read_timing`, `02-write_timing`, `03-modify_timing`) + `Passed`.
- `dmg-acid2.gb`: 0 pixelfel mot referensbilden.
- `cgb-acid2.gbc`: 0 pixelfel mot referensbilden (CGB‑paletter, tile‑attribut, spriteprioritet, master priority, 10‑spritgräns, 8×16‑sprites).
- `tobu.gb` (Tobu Tobu Girl) och `2048.gb`: startar, ritar och spelar i både CLI och webbläsaren. Start, styrning, paus, återstart, palettbyte, ROM‑byte och ljudflöde är provat i förhandsvisningen.
- µCity (`ucity.gbc`, CGB, MBC5): startar i dubbel hastighet, visar titel och meny och spelar i CLI och webbläsaren.
- Batterisparning: provat med ett litet test‑ROM som visar sin sparade byte på skärmen. CLI skapade `<rom>.sav`, läste tillbaka en ändrad byte och bevarade den; i webbläsaren sparades byten till `localStorage` och återställdes efter omladdning av sidan. RTC‑sidofilen i CLI provades på samma sätt.
- Webb: ljud via AudioWorklet (`state: running`, buffert och toppvärde kontrollerade), spelkontroll via syntetisk Gamepad‑enhet (Start och nedåt bytte skärm), pekskärmknappar på mobilbredd (Start öppnade menyn), batterietikett i panelen.
- GitHub Pages: sidan bygger och publiceras automatiskt från `web/`.

## Kända begränsningar

- Batterisparfiler i webbläsaren ligger i `localStorage` och följer därför webbläsaren och enheten; de synkas inte mellan enheter. Det finns inga snabbsparningar (save states).
- MBC3‑klockan (RTC) börjar på 00:00:00 tills spelet ställer in den. I webbläsaren sparas klockan och räknar tid som sidan var stängd; CLI:s `<rom>.rtc` sparar klockan men räknar inte tid när CLI inte kör.
- APU:n är fungerande men förenklad (fas och envelope räknas per ljudexempel, inte per cykel) och är inte lyssnad på av en människa i denna miljö.
- Den inbyggda `web/`‑värden är Bloods `ui.web`‑host med Canvas 2D (WebGPU är avstängt så förhandsvisning fungerar utan GPU). Desktopfönster med native wgpu är inte byggt här eftersom wgpu‑native och Wayland/XCB‑paket saknas i miljön.
- CGB‑läget saknar infraröd port och SGB. CGB‑starttillståndet sätts direkt i stället för via en boot‑ROM, och vissa timingdetaljer är förenklade (t.ex. OAM‑DMA‑fördröjning och låsning av palett‑RAM under mode 3).
- Endast DMG‑ och CGB‑lägena finns; SGB (Super Game Boy) stöds inte.

## Filstruktur

| Fil | Roll |
|---|---|
| `gb.blood`, `apu.blood` | Emulatorkärnan |
| `gb_tests.blood` | Enhetstester |
| `ui.blood` | Blood UI‑modell, layout och meddelanden |
| `web.blood` | Wasm‑exporter för UI och emulatorbrygga |
| `web/index.html`, `web/player.js` | Webbvärd, canvas, tangentbord, spelkontroll, pekskärm, ROM‑laddning, batterisparning, WebAudio |
| `web/audio-worklet.js` | AudioWorklet‑processor för ljuduppspelning |
| `web/host.js`, `web/render.js`, ... | Bloods `ui.web`‑värd (0.0.29), med några små patchar markerade `BLOODBOY` |
| `cli.blood` | Huvudlös körare |
| `.github/workflows/pages.yml` | Publicerar `web/` till GitHub Pages |
| `roms/`, `web/roms/` | Open source‑homebrew och credits |

## ROM och licenser

Inga Nintendo‑ROM finns med. Standardrommen är hembryggda och öppna: se [roms/CREDITS.md](roms/CREDITS.md).

- **Tobu Tobu Girl** av Tangram Games – MIT (kod) / CC BY 4.0 (grafik och musik)
- **2048‑gb** av Sanqui m.fl. – öppen källkod, se credits

CGB‑läget är testat med [cgb‑acid2](https://github.com/mattcurrie/cgb-acid2) (pixelperfekt) och [µCity](https://github.com/AntonioND/ucity) (start, meny och spel). Inga av dem ingår i repot.
