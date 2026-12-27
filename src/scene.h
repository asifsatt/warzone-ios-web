// What the game is drawing, as things rather than pixels (scene.cpp): the map
// behind, the sprites and the rest, for the page to draw in HD (js/scene.js)
// and at the screen's own rate. The game itself makes 10 pictures a second.
#pragma once

#include "m68k.h"

constexpr int kPlayW = 224, kPlayH = 200;        // the playfield; the panel is to its right
constexpr int kBackMargin = 16, kBackH = kPlayH + 2 * kBackMargin;
constexpr int kSheetW = 256, kSheetH = 128;
constexpr int kUpdateFrames = 5;                 // the frames each of the game's updates lasts
constexpr int kMaxSprites = 96;
constexpr u8 kNone = 0xFF;

struct SceneSprite {
    s32 sheet_x, sheet_y, w, h;                  // its picture in the sheet
    s32 x, y;                                    // where it is on the playfield
    s32 from_x, from_y;                          // where it was an update ago
};
struct Scene {
    s32 serial;                                  // counts up with each new one
    s32 mode;                                    // 0: not in play (show the picture), 1: in play, 2: held (the tank was lost)
    s32 age;                                     // frames since the update
    s32 top, from_top;                           // the map's row at the top of the screen, now and an update ago
    s32 back_top;                                // the map's row at the top of `back`
    s32 sprites;
    s32 differ;                                  // pixels the scene got wrong, which `over` puts right
    SceneSprite sprite[kMaxSprites];
    u8 back[kBackH * kPlayW];                    // the map, in colour numbers
    u8 sheet[kSheetH * kSheetW];                 // kNone: see-through
    u8 over[200 * 320];                          // the panel, and what the rest leaves out
};
extern Scene g_scene;
extern bool g_scene_fast;                        // the game's own work takes (almost) no time

void scene_reset();
bool scene_step(u32 at);                         // before each instruction at $1xxxx; true: it is not to run yet
void scene_frame();                              // after each frame
