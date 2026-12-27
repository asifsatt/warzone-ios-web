// What the runtime needs from the platform (main.cpp, or tests/host.cpp).
#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

void platform_log(const char *format, ...);
[[noreturn]] void platform_fatal(const char *format, ...);

// A file of the game's (case-insensitive); false if missing.
bool platform_read(const char *name, std::vector<uint8_t> &out);

// The game's save (the high scores): a file of it, read or written whole.
bool platform_save_read(const char *name, std::vector<uint8_t> &out);
bool platform_save_write(const char *name, const void *data, size_t bytes);

// The joystick in port 2: Amiga direction bits and two fire buttons.
struct Joystick {
    bool up, down, left, right, fire, fire2;
};
Joystick platform_joystick();

// A finished frame (0xXXRRGGBB). Rows top to bottom are the display window
// (the rest is border).
void platform_frame(const uint32_t *pixels, int width, int height, int top, int bottom);
