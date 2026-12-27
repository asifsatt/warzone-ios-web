# Warzone in the browser (iPhone and iPad)

Plays the Amiga game Warzone (Paradox Software, 1986) in Safari, in new HD graphics with smooth motion, or as it was.

**The game is not included.** Open the page and choose your own WHDLoad install (`WarZone_v1.1_Paradox_1212.lha`). It is read on your device, never uploaded, and kept in your browser for the next visit.

## Play

- A thumb anywhere on the left half steers. Up drives faster, down stops.
- Fire is on the right. Bomb clears the screen once you have picked one up.
- Pause has the graphics, sound, auto-fire, infinite lives and invincible settings.
- Controllers and keyboards work too: arrows, Z to fire, Space for a bomb, Escape to pause.
- Share > Add to Home Screen makes it a full-screen app that also works offline.

## How it works

The original 68000 code runs, interpreted, on a small Amiga: the approach (and the runtime) of [RXDK-Xenon2](https://github.com/Team-Resurgent/RXDK-Xenon2) as in [xenon2-ios-web](https://github.com/asifsatt/xenon2-ios-web).

| File | What it does |
|---|---|
| `src/interp.cpp`, `chipset.cpp`, `paula.cpp` | the 68000, the Amiga's custom chips and its sound |
| `src/whdload.cpp` | what the install's slave asks of WHDLoad |
| `src/scene.cpp` | follows the game's drawing: the map, the sprites and where each was an update ago |
| `js/scene.js` | draws that in HD (WebGL 2), and the motion between the game's 10 pictures a second |
| `js/screen.js`, `src/upscale.cpp` | the "smoothed" graphics (xBR), and the screens outside play |
| `js/files.js` | LhA archives |
| `src/cheats.cpp` | infinite lives, invincible |

The game's pace is the original's: an update every 5 frames of 50 a second. Each HD scene is checked against the game's own picture, and whatever differs is drawn from that.

## Build

    python build.py

Needs Emscripten (`emcc`). It writes `index.html` and the Home Screen files beside it; GitHub Pages serves the `main` branch from its root.

## Tests

They need your own copy of the game.

    node tests/page_test.js <WarZone .lha> <folder for screenshots>
    g++ -std=c++20 -O2 -fno-strict-aliasing -Wno-narrowing -Isrc tests/host.cpp src/{interp,whdload,chipset,paula,cheats,scene}.cpp -o host
    ./host <unpacked install> <out folder> 6000 1000:lives=1 1200:joy=16 1210:joy=0 1500:random=1 3000:shot

## Licence

GPLv3 (`LICENSE.md`), as RXDK-Xenon2 is. Warzone belongs to its owners; this project is not connected with them.
