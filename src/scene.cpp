// Follows the game's main loop (the program is loaded at $10000; addresses
// are the ones of the 1986 Paradox release).
#include "scene.h"

#include "chipset.h"

#include <algorithm>
#include <cstdlib>
#include <cstring>

Scene g_scene;
bool g_scene_fast;

extern const u32 *platform_picture(int &top);    // the last finished frame, 320 wide

namespace {

constexpr u32 kLoop = 0x101A8;           // the main loop starts over
constexpr u32 kFlip = 0x102A6;           // a picture is finished: show it
constexpr u32 kWait = 0x102B2;           // the loop that waits for the screen to have it
constexpr u32 kLost = 0x116EA;           // the tank is lost
constexpr u32 kDraw = 0x18520;           // draw a sprite: d1, d2 = x, y; d5 / 4 + 1 words, d6 + 1 rows; a0, a1 = picture, mask
constexpr u32 kDrawClipped = 0x18816;    // the same, 16 rows up, between the playfield's top and bottom
constexpr u32 kSpriteBase = 0x23038;
constexpr u32 kDrawTo = 0x15B4C;         // the picture being drawn
constexpr u32 kMap = 0x15136, kTiles = 0x189B2, kRow = 0x131E4, kFine = 0x131E6;
constexpr u32 kPlane = 0x1F40, kMapRows = 4096;

struct Drawn { int x, y, words, rows, clip_top, clip_bottom; u32 picture, mask, caller; };
Drawn drawn[kMaxSprites], before[kMaxSprites];
int drawn_count, before_count;
int frames, updated;                     // frames since the loop's wait last let go; since the update
bool playing;
u8 flat[200 * 320];                      // the scene as the game would have drawn it
u8 shown[200 * 320];

u8 planar(u32 a, int bit) {
    u8 c = 0;
    for (int p = 0; p < 4; ++p) c |= u8((rw(a + p * kPlane) >> bit & 1) << p);
    return c;
}

// Row y of the map (0: its top), 224 colour numbers.
void map_row(int y, u8 *out) {
    const u32 tiles = rl(kTiles), line = rl(kMap) + u32(y >> 3) * 14;
    for (int t = 0; t < 7; ++t) {
        const u32 at = tiles + rw(line + 2 * t) * 128 + (y & 7) * 16;
        for (int x = 0; x < 32; ++x) {
            const u32 word = at + (x >> 4) * 8;
            u8 c = 0;
            for (int p = 0; p < 4; ++p) c |= u8((rw(word + 2 * p) >> (15 - (x & 15)) & 1) << p);
            *out++ = c;
        }
    }
}

// A sprite's pixel; kNone where the background shows.
u8 sprite_pixel(const Drawn &d, int x, int y) {
    const u32 at = u32(y * d.words + (x >> 4)) * 8;
    const int bit = 15 - (x & 15);
    u8 c = 0, m = 0;
    for (int p = 0; p < 4; ++p) {
        c |= u8((rw(d.picture + at + 2 * p) >> bit & 1) << p);
        m |= u8((rw(d.mask + at + 2 * p) >> bit & 1) << p);
    }
    return m == 15 && !c ? kNone : c;
}

void record(bool clipped) {
    if (drawn_count >= kMaxSprites) return;
    Drawn &d = drawn[drawn_count];
    d.x = s16(R.d[1]);
    d.y = s16(R.d[2]) - (clipped ? 16 : 0);
    d.words = int((R.d[5] & 0xFFFF) >> 2) + 1;
    d.rows = int(R.d[6] & 0xFFFF) + 1;
    d.clip_top = clipped ? 1 : 0;
    d.clip_bottom = kPlayH;
    d.picture = kSpriteBase + R.a[0];
    d.mask = kSpriteBase + R.a[1];
    d.caller = rl(R.a[7]);
    if (d.words > 8 || d.rows > 128) return;
    ++drawn_count;
}

void put_sprites() {
    static bool used[kMaxSprites];
    std::memset(used, 0, sizeof(used));
    std::memset(g_scene.sheet, kNone, sizeof(g_scene.sheet));
    int sx = 1, sy = 1, tall = 0, n = 0;
    for (int i = 0; i < drawn_count; ++i) {
        const Drawn &d = drawn[i];
        const int w = d.words * 16, left = d.x & ~15;
        if (sx + w + 1 > kSheetW) sx = 1, sy += tall + 1, tall = 0;
        if (sy + d.rows + 1 > kSheetH) break;
        for (int y = 0; y < d.rows; ++y)
            for (int x = 0; x < w; ++x) {
                const u8 c = sprite_pixel(d, x, y);
                if (c == kNone) continue;
                g_scene.sheet[(sy + y) * kSheetW + sx + x] = c;
                const int px = left + x, py = d.y + y;
                if (px >= 0 && px < 320 && py >= d.clip_top && py < d.clip_bottom) flat[py * 320 + px] = c;
            }
        SceneSprite &s = g_scene.sprite[n++];
        s = {sx, sy, w, d.rows, left, d.y, left, d.y};
        // The same thing an update ago: drawn by the same code, and near.
        int best = -1, near = 17;
        for (int j = 0; j < before_count; ++j) {
            const Drawn &b = before[j];
            const int far = std::max(std::abs(b.x - d.x), std::abs(b.y - d.y));
            if (!used[j] && b.caller == d.caller && b.words == d.words && b.rows == d.rows && far < near) best = j, near = far;
        }
        if (best >= 0) {
            used[best] = true;
            s.from_x += before[best].x - d.x;
            s.from_y += before[best].y - d.y;
        }
        sx += w + 1;
        if (d.rows > tall) tall = d.rows;
    }
    g_scene.sprites = n;
}

void put_back(int top, int from_top) {
    const int first = std::min(top, from_top) - kBackMargin / 2;
    g_scene.back_top = first;
    for (int y = 0; y < kBackH; ++y) map_row(std::min(std::max(first + y, 0), int(kMapRows) * 8 - 1), g_scene.back + y * kPlayW);
}

// What the scene doesn't account for, from the picture itself.
void put_over() {
    int differ = 0;
    for (int y = 0; y < 200; ++y)
        for (int x = 0; x < 320; ++x) {
            const int i = y * 320 + x;
            const bool same = x < kPlayW && flat[i] == shown[i];
            g_scene.over[i] = same ? kNone : shown[i];
            differ += x < kPlayW && !same;
        }
    g_scene.differ = differ;
}

void flat_back(int top) {
    std::memset(flat, 0, sizeof(flat));
    for (int y = 0; y < kPlayH; ++y) map_row(std::min(std::max(top + y, 0), int(kMapRows) * 8 - 1), flat + y * 320);
}

void capture() {
    const u32 picture = rl(kDrawTo);
    for (int y = 0; y < 200; ++y)
        for (int x = 0; x < 320; ++x) shown[y * 320 + x] = planar(picture + y * 40 + (x >> 4) * 2, 15 - (x & 15));
    const int top = s16(rw(kRow)) * 8 + int(rb(kFine)), was = g_scene.top;
    g_scene.from_top = g_scene.mode == 1 && std::abs(top - was) <= kBackMargin / 2 ? was : top;
    g_scene.top = top;
    flat_back(top);
    if (g_scene.mode != 1) before_count = 0;
    put_sprites();
    put_back(top, g_scene.from_top);
    put_over();
    std::memcpy(before, drawn, sizeof(before));
    before_count = drawn_count;
    drawn_count = 0;
    g_scene.mode = g_scene.differ > kPlayW * kPlayH / 4 ? 0 : 1;
    ++g_scene.serial;
    updated = 0;
}

} // namespace

void scene_reset() {
    std::memset(&g_scene, 0, sizeof(g_scene));
    drawn_count = before_count = 0;
    frames = updated = 0;
    playing = g_scene_fast = false;
}

bool scene_step(u32 at) {
    switch (at) {
        case kLoop:
            if (!playing) drawn_count = 0, frames = kUpdateFrames;
            playing = g_scene_fast = true;
            break;
        case kDraw: case kDrawClipped:
            if (playing) record(at == kDrawClipped);
            break;
        case kFlip:
            if (playing) capture();
            break;
        case kWait:
            // The original's pace, whatever the work takes here: done at once
            // rather than over 3 frames, so what the player does shows sooner.
            if (playing && frames < kUpdateFrames) return true;
            if (playing && !rb(0x58729)) frames = 0;
            break;
        case kLost:
            playing = g_scene_fast = false;
            break;
    }
    return false;
}

void scene_frame() {
    ++frames;
    g_scene.age = ++updated;
    if (playing || !g_scene.mode) return;
    // Between lives: the last view, with what is drawn on it now.
    int top = 0;
    const u32 *p = platform_picture(top);
    u32 colours[16];
    for (int i = 0; i < 16; ++i) {
        const u32 c = chipset_reg(0x180 + 2 * i);
        colours[i] = (c >> 8 & 15) * 0x11 << 16 | (c >> 4 & 15) * 0x11 << 8 | (c & 15) * 0x11;
    }
    for (int i = 0; i < 200 * 320; ++i) {
        const u32 c = p[i + top * 320] & 0xFFFFFF;
        // Of two numbers with one colour, the one the scene has there.
        if (colours[shown[i] & 15] == c) continue;
        for (int k = 0; k < 16; ++k) if (colours[k] == c) { shown[i] = u8(k); break; }
    }
    // Which of the game's two pictures it is, an update apart, shows by where the ground fits.
    const int was = g_scene.top;
    int best = was, least = 1 << 30;
    for (const int step : {0, 2, -2, 4, -4}) {
        flat_back(was + step);
        put_over();
        if (g_scene.differ < least) least = g_scene.differ, best = was + step;
        if (least < kPlayW * kPlayH / 10) break;
    }
    flat_back(best);
    g_scene.sprites = 0;
    g_scene.top = g_scene.from_top = best;
    put_back(best, best);
    put_over();
    g_scene.mode = g_scene.differ > kPlayW * kPlayH / 4 ? 0 : 2;
    ++g_scene.serial;
}
