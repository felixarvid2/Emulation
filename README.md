# BLOODBOY

En Game Boy (DMG), Game Boy Color (CGB) och Super Game Boy (SGB)‑emulator skriven i [Blood](https://blood.dev) med Blood UI som gränssnitt.

**Spela direkt i webbläsaren:** https://felixarvid2.github.io/Emulation/

![BLOODBOY igång med Tobu Tobu Girl](docs/screenshot.png)

## Innehåll

- **Kärna (`gb.blood`, `apu.blood`)** – DMG‑, CGB‑ och SGB‑hårdvara i ren Blood: CPU (alla opcodes, CB‑prefix, HALT‑bugg, EI‑fördröjning, avbrott) med M‑cycle‑exakt minnes‑ och I/O‑timing, minnesbuss, kassettstyrning MBC1/MBC2/MBC3/MBC5, PPU som ritar per scanline (bakgrund, fönster, sprites, prioritet, STAT/LYC, mode 3‑längd och LCD‑påslagning), timer, joypad, serial och cykelnoggrann APU med fyra kanaler. Efter start utan boot‑ROM sätts DMG‑hårdvarans startvärden och DIV/serial‑fas enligt Mooneye (dmgABCmgb).
- **Timer** – DIV/TAC/TIMA/TMA följer hårdvarans kantbeteende: skrivning till DIV eller TAC kan ge en fallande kant som ökar TIMA, och TIMA/TMA under pågående omladdning hanteras enligt Mooneye‑testerna.
- **OAM‑DMA och PPU‑lås** – skrivning till FF46 startar en fördröjd OAM‑DMA (2 M‑cykler innan start, sedan 160 byte med en byte per M‑cykel, med omstart och DMG‑källmappning). Under DMA är OAM låst för CPU:n; VRAM och CGB‑palett‑RAM är låsta under PPU‑mode 3 och OAM under mode 2–3.
- **DMG:s OAM‑bugg** – i DMG‑läge korrumperar OAM‑åtkomster och 16‑bitars inkrement/dekrement (INC/DEC rp, PUSH/POP, LD A,(HL±)) i FE00–FEFF under PPU‑mode 2 raderna som PPU‑skanningen läser, enligt hårdvarans mönster (skrivning, läsning och radspecifika fall). CGB‑läget påverkas inte. LCD‑påslagning synkroniserar första raden 4 punkter tidigare, som på DMG.
- **APU** – frame sequencer styrd av DIV‑biten, längdkontroller, svep, envelope, vågkanal med wave‑RAM‑beteende och brus‑LFSR. Alla tolv Blargg `dmg_sound`‑tester passerar. Enhetstesterna kontrollerar att alla fyra kanalerna ger ljud, stereo‑panorering (NR51) och 44,1 kHz‑utgång. Webbläsaren begär AudioContext i 44,1 kHz med `latencyHint: "interactive"`, resamplar om webbläsaren använder annan frekvens och kastar gammalt buffrat ljud när ljudet startar.
- **Batterisparning och RTC** – patroner med batteri (MBC1/2/3/5) sparar sitt RAM automatiskt. I webbläsaren sparas RAM och MBC3‑klockan i `localStorage` per ROM‑filnamn och återställs när samma fil laddas igen; klockan räknar även tid som webbläsaren var stängd. Första gången ett RTC‑spel startas utan sparad klocka sätts tiden från enhetens lokala tid (spel som ställer in klockan själva skriver över den). CLI använder `<rom>.sav` och `<rom>.rtc`; `.rtc`‑filen innehåller en tidsstämpel så att klockan räknar offline‑tid mellan CLI‑körningar. Panelen visar `BATTERY` för sådana patroner.
- **Snabbsparningar** – hela emulatorns tillstånd (CPU, minne, PPU, timer, APU, serial/länkkabel, mapper, RTC, modell och SGB‑värd) sparas i **fyra snabbplatser per ROM**. Formatet är `v0x03` med RLE‑komprimering (cirka 5–10 KB i stället för 49 KB); gamla `v0x02`‑sparningar kan fortfarande läsas. **F5**/**F9** eller **SAVE · F5**/**LOAD · F9** sparar och läser den valda platsen; **SLOT** växlar 1–4, **F1–F4** sparar respektive plats och **Shift+F1–F4** läser den. **EXPORT STATE**/**IMPORT STATE** skriver och läser en `.state`-fil. När sidan stängs eller döljs sparas en automatisk snabbplats som återupptas nästa gång samma ROM laddas (stäng av med `localStorage.setItem('bloodboy:autosave', '0')`).
- **Game Boy Color** – CGB‑ och CGB‑kompatibla patroner (flagga `0x80`/`0xC0`) startar i CGB‑läge: 15‑bitars färgpaletter (8 bakgrunds‑ och 8 spritepaletter via BGPI/BGPD och OBPI/OBPD), två VRAM‑bankar med tile‑attribut (palett, VRAM‑bank, X/Y‑flip, BG‑till‑OAM‑prioritet), åtta WRAM‑bankar (SVBK), HDMA/GDMA (FF51–FF55), dubbel hastighet via KEY1/STOP, infraröd port (RP, FF56) och snabb seriell klocka (SC‑bit 1, 256/512 kHz). I webbläsaren visas CGB‑spelets egna färger och panelen visar `CGB-001` / `CGB COLOR` i stället för DMG‑paletterna.
- **Super Game Boy** – SGB‑ och SGB2‑modeller med startvärden och rubrikberoende DIV enligt Mooneye, plus en inbyggd SGB‑värd över JOYP‑protokollet: kommandopaket (16 byte + stoppbit), `MLT_REQ` (1/2/4 spelare och spelar‑ID via JOYP), `PAL01`/`PAL23`/`PAL03`/`PAL12`, attributkommandon (`ATTR_BLK`, `ATTR_LIN`, `ATTR_DIV`, `ATTR_CHR`, `ATTR_SET`) och `MASK_EN` (frys/vit/svart). SGB‑färgerna ritas med 15‑bitars SNES‑paletter. SGB‑flagga i rubriken (`0x146 = 0x03`, `0x14B = 0x33`) väljer SGB‑modell automatiskt.
- **Gränssnitt (`ui.blood`, `web.blood`, `web/`)** – Blood UI ritar konsolen, knapparna och paletterna i WebAssembly via Bloods officiella `ui.web`. Webbläsarens `player.js` matar emulatorn per bildruta, ritar 160×144‑bilden på canvasen och skickar ljud via AudioWorklet (`web/audio-worklet.js`, med ScriptProcessor som reserv). Spelkontroller (Gamepad‑API) och pekskärmknappar på mobil stöds också. Panelen har **SLOT**, **EXPORT/IMPORT STATE**, **FULLSCREEN**, **REMAP**, **MODEL**, **LINK ON/OFF** och **UPDATE APP**. **REMAP** öppnar en dialog där varje knapp (styrkors, A, B, Start, Select) kan ges en ny tangent och en ny spelkontrollsknapp; inställningarna sparas i `localStorage` och kan återställas. **MODEL** växlar mellan DMG, DMG0, MGB, SGB, SGB2 och (för CGB‑patroner) CGB; konsolen startas om. **SOUND** tystar ljudet, **VOL** växlar volym (100/75/50/25 %) och **FAST** slår på fast snabbspolning (4×) utan att hålla Tab. **LINK** kopplar ihop två flikar på samma origin via `BroadcastChannel` så att serial‑överföringar utbyter bytes som en lokal länkkabel; samma knapp öppnar en **LINK CABLE**‑dialog där två enheter kan kopplas ihop över WebRTC med utbytta offer/answer‑koder. **UPDATE APP** rensar service worker och cache och laddar om sidan.
- **Mobil layout** – på smala porträttskärmar visas en stor spelyta med knapprad under (LOAD ROM, PAUSE, RESET, SOUND, EXPORT/IMPORT .SAV, SAVE/LOAD STATE, SLOT, EXPORT/IMPORT STATE, FULLSCREEN) och styrkors/knappar längst ned. I landskap ligger panelen ovanför pekskärmknapparna.
- **PWA och offline** – `web/manifest.webmanifest`, `web/sw.js` och `web/pwa.js` gör sidan installerbar. Service workern förcachar sidan, standardrommarna och ikonerna så att spelet startar utan nätverk. Öka `CACHE_VERSION` i `web/sw.js` när webbfilerna ändras. Knappen **UPDATE APP** tar bort gamla cachar och service workers och laddar om sidan för att hämta en ny version.
- **CLI (`cli.blood`)** – huvudlös körare för test‑ROM och skärmdumpar (PPM). Läser och skriver batterisparfiler bredvid ROM‑filen. Flaggan `--dmg` tvingar DMG‑läge även för patroner med CGB‑flagga `0x80` (till exempel Blarggs test‑ROM). Flaggan `--boot-rom <fil>` startar med en valfri boot‑ROM (DMG 256 byte, CGB upp till 2304 byte); ingen boot‑ROM ingår i repot.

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
| F1–F4 | Spara snabbsparning i plats 1–4 |
| Shift+F1–F4 | Läs snabbsparning från plats 1–4 |
| F5 | Spara snabbsparning i vald plats |
| F9 | Läs snabbsparning från vald plats |

**PAUSE/RESUME**, **RESET**, **LOAD ROM**, **EXPORT .SAV**/**IMPORT .SAV** (batterisparfiler), **SAVE · F5**/**LOAD · F9**, **SLOT**, **EXPORT STATE**/**IMPORT STATE**, **FULLSCREEN**, **REMAP**, **MODEL**, **LINK ON/OFF**, **UPDATE APP**, **SOUND ON/OFF**, **VOL** och **FAST** samt de fyra paletterna (BLOOD, DMG, POCKET, NOIR) styrs med musen eller tangentbordet (Tab + Enter). Tangentbord och spelkontroll kan bytas i **REMAP**-dialogen.

För lokal länkkabel: öppna sidan i två flikar, slå på **LINK ON** i båda och ladda ett länkkabelspel i varje flik. Överföringen går mellan flikarna på samma enhet och samma origin; ingen server behövs. För två enheter: en spelare trycker **CREATE OFFER** och skickar koden; den andra klistrar in koden, trycker **CONNECT** och skickar tillbaka svarskoden; den första klistrar in svarskoden och trycker **CONNECT**. WebRTC‑anslutningen använder en offentlig STUN‑server (Google) för att hitta en väg mellan enheterna.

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
# Välj modell för startvärden (standard: dmg)
bloodboy-cli --model dmg0|mgb|sgb|sgb2|dmg|cgb [--boot-rom file] <rom.gb> [max_frames] [screenshot.ppm]

# Kontroller
blood check
blood test --engine vm

# Allt i ett: typkontroll, enhetstester, CLI/WASM‑bygge och ROM‑tester om /tmp/roms finns
scripts/check.sh
```

CI i `.github/workflows/ci.yml` kör JavaScript‑syntaxkontroll, `blood check`, `blood test --engine vm`, Blargg `oam_bug`, Mooneye‑acceptanstesterna (`scripts/run-mooneye.py`), Blargg `dmg_sound` (`scripts/run-dmg-sound.py`) och bygger wasm för att kontrollera att `web/surface.wasm` är aktuell mot källkoden.

## Teststatus

Kört i den här miljön (Blood 0.0.29):

- `blood test --engine vm`: **45 enhetstester**, alla gröna. De täcker CPU, PPU (inkl. mode 3‑längd, STAT och LCD‑påslagning), timer (inkl. DIV/TAC‑kanter och omladdning), OAM‑DMA‑fördröjning och lås, DMG:s OAM‑bugg (skrivning, läsning och avstängd i CGB), MBC, APU (alla fyra kanalerna och stereo‑panorering), EI;HALT, serial/länkkabel (byte‑utbyte master/slave), modellväxling och modellcykeln DMG→DMG0→MGB→SGB→SGB2→CGB, modellstartvärden för DMG0/MGB/SGB/SGB2 (register, DIV, JOYP, NR52 och SGB:s rubrikberoende DIV), CGB (detektering, VRAM/WRAM‑bankar, palett‑RAM, dubbel hastighet, CGB‑PPU, HDMA/GDMA, IR‑porten, snabb seriell klocka), valfri boot‑ROM (mappning, FF50 och återstart), SGB‑värden (PAL01, ATTR_BLK/LIN/DIV/CHR, MLT_REQ med spelar‑ID, MASK_EN), MBC3‑RTC (tick, latch, överrullning, halt, spara/ladda och offline‑sekunder) samt batterispar‑API, snabbsparning `v0x03` (spara, ändra, läs tillbaka, RLE‑komprimering, modell/SGB‑tillstånd, bakåtkompatibilitet med `v0x02`, avvisa trunkerad data) och PWA‑oberoende kärnlogik.
- Blargg `cpu_instrs.gb`: alla 11 deltester + `Passed`.
- Blargg `instr_timing.gb`: `Passed`.
- Blargg `mem_timing.gb`: alla tre deltester + `Passed`.
- Blargg `halt_bug.gb`: `Passed`.
- Blargg `dmg_sound`: **12 av 12** tester visar `Passed` (01 registers, 02 len ctr, 03 trigger, 04 sweep, 05 sweep details, 06 overflow on trigger, 07 len sweep period sync, 08 len ctr during power, 09 wave read while on, 10 wave trigger while on, 11 regs after power, 12 wave write while on).
- Blargg `oam_bug` (körd med `--dmg`): samlings‑ROM:en `oam_bug.gb` visar `01:ok` till `08:ok` och `Passed`. Enskilda ROM visar `Passed` för 1–6 och 8; `7-timing_effect` ensam skriver över sin egen 8 KiB‑kassett‑RAM och blir vit (samma beteende som på hårdvara och i SameBoy), men delprov 7 ger `07:ok` i samlings‑ROM:en.
- Mooneye acceptanstester (75 ROM:ar i denna miljö): **75 passerar, 0 fel** när varje ROM körs på rätt modell (`--model dmg0|mgb|sgb|sgb2|dmg`). Alla 13 `timer`‑tester (inkl. `tima_write_reloading`), alla fem OAM‑DMA‑testerna, PPU‑timinggruppen (`hblank_ly_scx_timing-GS`, `intr_2_mode0_timing`, `intr_2_mode0_timing_sprites`, `intr_2_mode3_timing`, `intr_2_oam_ok_timing`, `lcdon_timing-GS`, `lcdon_write_timing-GS`, `stat_lyc_onoff`, `vblank_stat_intr-GS`), `ei_sequence`, `interrupts__ie_push`, `serial/boot_sclk_align-dmgABCmgb` och alla `boot_*`‑tester passerar, inklusive de modellspecifika `boot_div-S`, `boot_div2-S`, `boot_div-dmg0`, `boot_hwio-S`, `boot_hwio-dmg0`, `boot_regs-dmg0`, `boot_regs-mgb`, `boot_regs-sgb` och `boot_regs-sgb2`.
- `scripts/check.sh`: `blood check`, alla 45 enhetstester, CLI‑bygge, WASM‑bygge, `mem_timing.gb`, `instr_timing.gb`, `cpu_instrs.gb`, `oam_bug.gb` och båda acid2‑ROM:erna passerar.
- `dmg-acid2.gb`: 0 pixelfel av 23040 mot referensbilden.
- `cgb-acid2.gbc`: 0 pixelfel av 23040 mot referensbilden.
- `tobu.gb` (Tobu Tobu Girl), `2048.gb` och µCity (`ucity.gbc`, CGB, MBC5): startar, ritar och spelar i CLI och webbläsaren.
- Snabbspolning: uppmätt 61 fps normalt mot 242 fps med Tab (cirka 4×) i förhandsvisningen.
- Snabbsparningar: **SAVE · F5** sparade plats 1 för `tobu.gb` som `v0x03` med RLE (2 923 byte, huvud `42 42 53 03 01 C7 E4 00 00` = magi, version 3, komprimerad flagga, rå längd 58 567 byte); **LOAD · F9** gav `Loaded state slot 1`. Automatisk snabbplats gav `Resumed auto-save` vid omladdning. Tidigare mätning med `v0x02` (49–58 KB per plats) gäller fortfarande som bakåtkompatibelt format.
- Ljud: AudioWorklet i 44,1 kHz, alla fyra kanaler gav ljud (peak 0,48) och stereo‑panorering testades i enhetstest. Uppmätt fördröjning i webbläsaren efter buffertjustering: **26,7 ms** (16,7 ms kö + 10 ms `baseLatency`, 0 ms `outputLatency`). Ljudet är kontrollerat med tester, vågform och nivå; det är inte lyssnat på av en människa i denna miljö.
- Tangentbords‑ och spelkontrollbyte: **REMAP** öppnades, A ändrades från `KeyZ` till `KeyC`, och **RESET DEFAULTS** återställde till `KeyZ`.
- Modellcykel i webbläsaren: med `tobu.gb` (DMG) växlade **MODEL** DMG→DMG0→MGB→SGB→SGB2→DMG; med en CGB‑patron (rubrikflagga `0x80`) visade panelen `CGB` och cykeln gick CGB→DMG→DMG0→MGB→SGB→SGB2→CGB.
- **VOL** i webbläsaren: 100 %→75 %→50 %→25 %→100 %, och `localStorage['bloodboy:volume']` sparades som `3` (100 %).
- **FAST** i webbläsaren: etiketten växlade FAST ON/OFF och `gb_frame_count` visade 60 bildrutor på en sekund med FAST OFF och 239 med FAST ON (cirka 4×).
- **LINK**‑dialogen i webbläsaren: **LINK OFF** öppnade dialogen och etiketten blev LINK ON; **CREATE OFFER** gav en 1 044 tecken lång kod med giltig `offer`‑SDP; **RESET** gav `Pairing reset` och tömde koden; **CLOSE** stängde dialogen och länken kunde stängas av med LINK ON→OFF. Själva WebRTC‑anslutningen mellan två enheter är inte provad här (ingen andra enhet/webbläsare).
- Länkkabel: två flikar med master‑ och slave‑test‑ROM utbytte en byte via `BroadcastChannel` (master skickade 21 försök och fick 1 svar, slave tog emot 1 byte, båda `pending` 0).
- Fullskärm: **FULLSCREEN** satte `document.fullscreenElement` och Escape lämnade fullskärm.
- PWA‑cache: **UPDATE APP** tog bort gamla cachar och service workers, laddade om sidan och registrerade den aktuella cachen igen (`bloodboy-v9`).
- Mobil layout: vid 390×844 visar den mobila vyn skärmen och 12 knappar i fyra rader utan att överlappa styrkorset längst ned.
- GitHub Pages: sidan bygger och publiceras automatiskt från `web/`.

## Kända begränsningar

- Batterisparfiler och snabbsparningar i webbläsaren ligger i `localStorage` och följer därför webbläsaren och enheten; de synkas inte mellan enheter. Snabbsparningen innehåller inte ROM‑bilden (samma ROM måste vara laddad).
- Blargg `oam_bug`‑ROM:erna har CGB‑flagga `0x80`; i CGB‑läge finns ingen OAM‑bugg på hårdvaran, så kör dem med `--dmg` för att testa DMG‑beteendet. Enskilda `7-timing_effect` skriver ut mer än 8 KiB och kraschar på samma sätt som på hårdvara; använd samlings‑ROM:en för delprov 7.
- Modell väljs i webb‑UI:t med **MODEL** (DMG, DMG0, MGB, SGB, SGB2 och CGB för CGB‑patroner), i kärnan med `Gb.set_model`/`Gb.cycle_model` och i CLI med `--model`. SGB‑värden täcker kommandopaket, paletter, attribut, multiplayer och `MASK_EN`, men inte SNES‑ramen (256×224 med border), SNES‑ljud, `DATA_SND`/`DATA_TRN`/`JUMP` eller SGB:s cirka 2,4 % snabbare klocka.
- APU:n klarar alla `dmg_sound`‑tester och alla fyra kanalerna är kontrollerade, men ljudet är inte lyssnat på av en människa i denna miljö.
- Webben använder Bloods `ui.web`‑host med `web/ui.wgsl` (Bloods UI‑shader). WebGPU används när webbläsaren har en GPU‑adapter och enheten fungerar; om enheten tappas (till exempel GPU‑processen kraschar i en virtuell maskin) laddar sidan om en gång med Canvas 2D via `sessionStorage['bloodboy:canvas2d'] = '1'`. `?canvas2d=1` eller `localStorage.setItem('bloodboy:webgpu', '0')` tvingar Canvas 2D direkt. I molnwebbläsaren som användes för testet tappades WebGPU‑enheten direkt, så sidan föll tillbaka till Canvas 2D (`Blood / Wasm / Canvas 2D`); själva WebGPU‑ritningen kunde därför inte verifieras visuellt. Desktopfönster med native wgpu är inte byggt här eftersom wgpu‑native och Wayland/XCB‑paket saknas i miljön; `blood pkg add ui.app` krävs dessutom.
- CGB‑starttillståndet sätts direkt i stället för via en boot‑ROM. En extern boot‑ROM kan laddas i CLI med `--boot-rom`; ingen boot‑ROM finns i repot.
- Länkkabeln använder `BroadcastChannel` mellan två flikar på samma enhet och samma origin, eller WebRTC mellan två enheter med utbytta koder. WebRTC‑delen är inte provkörd i den här miljön (inget nätverk mellan webbläsare); länkkabeln är testad med master/slave‑test‑ROM, inte med alla kommersiella länkkabelspel.
- PWA‑cachen uppdateras när `CACHE_VERSION` i `web/sw.js` höjs; nya filer måste också läggas till i `PRECACHE`. **UPDATE APP** tömmer cachen och laddar om sidan.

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
| `web/ui.wgsl` | WGSL‑shader för Bloods UI (från Bloods `ui`‑paket) som används av WebGPU‑vägen |
| `web/host.js`, `web/render.js`, ... | Bloods `ui.web`‑värd (0.0.29), med några små patchar markerade `BLOODBOY` |
| `cli.blood` | Huvudlös körare |
| `scripts/check.sh` | Kör typkontroll, enhetstester, byggen och ROM‑tester |
| `scripts/run-mooneye.py`, `scripts/run-dmg-sound.py` | Kör Mooneye‑ respektive Blargg `dmg_sound`‑ROM via CLI |
| `.github/workflows/pages.yml` | Publicerar `web/` till GitHub Pages |
| `.github/workflows/ci.yml` | CI: JS‑syntax, `blood check`, `blood test`, Mooneye, `dmg_sound`, `oam_bug` och WASM‑jämförelse |
| `roms/`, `web/roms/` | Open source‑homebrew och credits |

## ROM och licenser

Inga Nintendo‑ROM finns med. Standardrommen är hembryggda och öppna: se [roms/CREDITS.md](roms/CREDITS.md).

- **Tobu Tobu Girl** av Tangram Games – MIT (kod) / CC BY 4.0 (grafik och musik)
- **2048‑gb** av Sanqui m.fl. – öppen källkod, se credits

CGB‑läget är testat med [cgb‑acid2](https://github.com/mattcurrie/cgb-acid2) (pixelperfekt) och [µCity](https://github.com/AntonioND/ucity) (start, meny och spel). Inga av dem ingår i repot.
