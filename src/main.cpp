// The web platform (platform.h): js/app.js drives it. It hands over the
// game's files, asks for a frame when one is due and for sound when the
// speakers need it, and shows and plays what comes back.
#include "cheats.h"
#include "chipset.h"
#include "cpu.h"
#include "interp.h"
#include "paula.h"
#include "platform.h"
#include "scene.h"
#include "whdload.h"

#include <emscripten.h>

#include <cstdarg>
#include <cstdlib>
#include <cstdio>
#include <cstring>

// Module.host is app.js's object: log, fatal, readFile, readSave, writeSave.
EM_JS_DEPS(host, "$UTF8ToString");
EM_JS(void, host_log, (const char *text), { Module.host.log(UTF8ToString(text)); });
EM_JS(void, host_fatal, (const char *text), { throw new Error(UTF8ToString(text)); });
// A file's bytes, malloc'd (0: missing); its size goes to *size.
EM_JS(u8 *, host_read, (const char *name, int save, u32 *size), {
    const data = Module.host[save ? "readSave" : "readFile"](UTF8ToString(name));
    if (!data) return 0;
    const at = _malloc(data.length || 1);
    HEAPU8.set(data, at);
    HEAPU32[size >> 2] = data.length;
    return at;
});
EM_JS(int, host_write_save, (const char *name, const void *data, int bytes), {
    return Module.host.writeSave(UTF8ToString(name), HEAPU8.slice(data, data + bytes)) ? 1 : 0;
});

namespace {

u32 raw[kScreenW * kScreenH], picture[kScreenW * kScreenH];     // the finished frame: 0xRRGGBB, and as canvas RGBA
int picture_top, picture_bottom = kScreenH;
Joystick joystick;

bool read(const char *name, bool save, std::vector<uint8_t> &out) {
    u32 size = 0;
    u8 *data = host_read(name, save, &size);
    if (!data) return false;
    out.assign(data, data + size);
    std::free(data);
    return true;
}

} // namespace

void platform_log(const char *format, ...) {
    char line[512];
    va_list args;
    va_start(args, format);
    std::vsnprintf(line, sizeof(line), format, args);
    va_end(args);
    host_log(line);
}

void platform_fatal(const char *format, ...) {
    char line[512];
    va_list args;
    va_start(args, format);
    std::vsnprintf(line, sizeof(line), format, args);
    va_end(args);
    cpu_dump();
    host_fatal(line);
    __builtin_unreachable();
}

bool platform_read(const char *name, std::vector<uint8_t> &out) { return read(name, false, out); }
bool platform_save_read(const char *name, std::vector<uint8_t> &out) { return read(name, true, out); }
bool platform_save_write(const char *name, const void *data, size_t bytes) { return host_write_save(name, data, int(bytes)); }

Joystick platform_joystick() { return joystick; }

void platform_frame(const uint32_t *pixels, int width, int height, int top, int bottom) {
    for (int i = 0; i < width * height; ++i) {
        const u32 p = raw[i] = pixels[i];
        picture[i] = 0xFF000000 | (p & 0xFF) << 16 | (p & 0xFF00) | (p >> 16 & 0xFF);
    }
    picture_top = top;
    picture_bottom = bottom;
    cpu_frame_done();
}
const u32 *platform_picture(int &top) { top = picture_top; return raw; }

extern "C" {

// The install's slave (js/files.js has relocated it) goes at web_slave(), then web_start.
u8 *web_slave() { return MEM + kSlave; }
void web_start() {
    chipset_reset();
    paula_reset();
    scene_reset();
    whdload_start();
}
void web_endless_lives(int on) { g_endless_lives = on; }
void web_invincible(int on) { g_invincible = on; }
void web_frame() {
    cheats_frame();
    cpu_frame();
}
u32 *web_screen() { return picture; }
int web_top() { return picture_top; }
int web_bottom() { return picture_bottom; }
Scene *web_scene() { return &g_scene; }
// The 16 colours, 0xRGB each.
u16 *web_colours() {
    static u16 out[16];
    for (int i = 0; i < 16; ++i) out[i] = chipset_reg(0x180 + 2 * i) & 0xFFF;
    return out;
}

// Bits: up, down, left, right, fire, fire 2.
void web_joystick(int bits) {
    joystick = {bool(bits & 1), bool(bits & 2), bool(bits & 4), bool(bits & 8), bool(bits & 16), bool(bits & 32)};
}
void web_key(int code) { chipset_key(code, true), chipset_key(code, false); }

// The next frames of sound (up to 4800), interleaved 16-bit stereo at 48 kHz.
s16 *web_mix(int frames) {
    static s16 out[4800 * 2];
    if (frames > 4800) frames = 4800;
    paula_mix(out, frames);
    return out;
}

} // extern "C"
