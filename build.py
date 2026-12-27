#!/usr/bin/env python3
"""Build the Warzone player as a web page (for Safari on iPhone and iPad, or any browser).

  python build.py

Needs emcc (Emscripten) on the PATH. Writes index.html (the whole player in
one file) and, beside it, what makes it installable to the Home Screen. No
game data goes in: the page asks for the player's own file.
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "build"
SOURCES = ["interp", "main", "paula", "whdload", "upscale", "chipset", "cheats", "scene"]
SCRIPTS = {"core.js": OUT / "core.js", "core-js.js": OUT / "core-js.js", **{n: ROOT / "js" / n for n in ("files.js", "screen.js", "scene.js", "app.js")}}
EXPORTS = ["_malloc", "_free", "_web_slave", "_web_start", "_web_frame", "_web_upscale", "_web_changed", "_web_endless_lives", "_web_invincible",
           "_web_mix", "_web_screen", "_web_top", "_web_bottom", "_web_joystick", "_web_key", "_web_scene", "_web_colours"]

INSTALL = """<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">"""


def main() -> int:
    OUT.mkdir(exist_ok=True)
    common = ["emcc", "-std=c++20", "-O2", "-fno-strict-aliasing", "-Wall", "-Wno-parentheses", "-Wno-unused-function",
              "-Wno-c++11-narrowing", f"-I{ROOT / 'src'}", *(str(ROOT / f"src/{n}.cpp") for n in SOURCES),
              "-sMODULARIZE", "-sSINGLE_FILE", "-sENVIRONMENT=web,node", "-sFILESYSTEM=0",
              f"-sEXPORTED_FUNCTIONS={','.join(EXPORTS)}", "-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPU16,HEAP32,HEAP16"]
    if "--page" not in sys.argv:         # --page: the scripts and page alone, the core as last built
        # WebAssembly, and the same as plain JavaScript where that is refused (Lockdown Mode).
        builds = [subprocess.Popen(common + ["-o", str(OUT / "core.js"), "-sEXPORT_NAME=createCore", "-sALLOW_MEMORY_GROWTH"]),
                  subprocess.Popen(common + ["-o", str(OUT / "core-js.js"), "-sEXPORT_NAME=createCoreJs", "-sWASM=0", "-sINITIAL_MEMORY=64MB"])]
        if any([b.wait() for b in builds]):
            return 1
    # One page: its scripts inlined, so a single file is the whole player.
    page = (ROOT / "page.html").read_text()
    for name, path in SCRIPTS.items():
        tag = f'<script src="{name}"></script>'
        if tag not in page:
            sys.exit(f"build: page.html has no {tag}")
        page = page.replace(tag, "<script>\n" + path.read_text().replace("</script", "<\\/script") + "</script>")
    page = page.replace("<!-- install -->", INSTALL)
    (ROOT / "index.html").write_text(page)
    for extra in sorted((ROOT / "public").glob("*")):
        (ROOT / extra.name).write_bytes(extra.read_bytes())
    print(f"build: {ROOT / 'index.html'} ({len(page) >> 10} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
