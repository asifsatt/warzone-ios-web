// Changes to the game in memory, each made only where the code is the one
// expected (the program is loaded at $10000).
#include "cheats.h"

#include "m68k.h"

bool g_endless_lives, g_invincible;

namespace {

constexpr u32 kTakeLife = 0x11AB6;       // subi.b #1,lives
constexpr u32 kWasHit = 0x101C2;         // tst.b hit; bne.w dies
constexpr u32 kFuel = 0x1553A;           // two decimal digits; at 0 the tank is lost

void swap(u32 at, u32 was, u32 now, u32 next, bool on) {
    if (rl(at + 4) == next && rl(at) == (on ? was : now)) wl(at, on ? now : was);
}

} // namespace

void cheats_frame() {
    // subi.b #0 takes nothing.
    swap(kTakeLife, 0x04390001, 0x04390000, 0x00013EA8, g_endless_lives);
    // clr.b forgets the hit, and leaves nothing for the bne to see.
    if (rl(kWasHit) == (g_invincible ? 0x4A390001u : 0x42390001u) && rl(kWasHit + 4) == 0x0F4E6600)
        ww(kWasHit, g_invincible ? 0x4239 : 0x4A39);
    if (g_invincible && rw(kWasHit) == 0x4239 && rb(kFuel) < 0x20) wb(kFuel, 0x99);
}
