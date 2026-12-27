// The game run natively, without a browser, to test and debug the core:
//   host <install folder> <out folder> <frames> [frame:joy=bits | frame:key=code | frame:shot |
//     frame:lives=1 | frame:invincible=1 | frame:random=seed | frame:Level=n]...
// The folder holds the .slave and data/. Pictures are written as PPM, sound as sound.raw.
#include "interp.h"
#include "paula.h"
#include "whdload.h"
#include "cheats.h"
#include "chipset.h"
#include "cpu.h"
#include "platform.h"
#include "scene.h"
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <strings.h>
#include <filesystem>
#include <map>
#include <string>
namespace fs = std::filesystem;
static std::string dir, out;
static Joystick joy;
static u32 picture[kScreenW * kScreenH];
static int top_, bottom_;
static bool slurp(const fs::path &p, std::vector<uint8_t> &d) {
    FILE *f = std::fopen(p.c_str(), "rb");
    if (!f) return false;
    d.resize(fs::file_size(p));
    const bool ok = std::fread(d.data(), 1, d.size(), f) == d.size();
    std::fclose(f);
    return ok;
}
void platform_log(const char *f, ...) { va_list a; va_start(a, f); std::vprintf(f, a); va_end(a); }
void platform_fatal(const char *f, ...) { va_list a; va_start(a, f); std::vprintf(f, a); va_end(a); std::puts(""); cpu_dump(); std::fflush(stdout); std::exit(1); }
bool platform_read(const char *name, std::vector<uint8_t> &d) {
    for (auto &e : fs::directory_iterator(dir + "/data")) if (!strcasecmp(e.path().filename().c_str(), name)) return slurp(e.path(), d);
    return false;
}
bool platform_save_read(const char *name, std::vector<uint8_t> &d) { return slurp(out + "/" + name, d); }
bool platform_save_write(const char *name, const void *data, size_t n) {
    FILE *f = std::fopen((out + "/" + name).c_str(), "wb");
    std::fwrite(data, 1, n, f);
    std::fclose(f);
    return true;
}
const u32 *platform_picture(int &top) { top = top_; return picture; }
Joystick platform_joystick() { return joy; }
void platform_frame(const uint32_t *p, int, int, int t, int b) { std::memcpy(picture, p, sizeof(picture)); top_ = t; bottom_ = b; cpu_frame_done(); }
int main(int argc, char **argv) {
    dir = argv[1]; out = argv[2];
    std::multimap<int, std::string> script;
    for (int i = 4; i < argc; ++i) script.emplace(std::atoi(argv[i]), std::strchr(argv[i], ':') + 1);
    std::vector<uint8_t> slave;
    for (auto &e : fs::directory_iterator(dir)) if (!strcasecmp(e.path().extension().c_str(), ".slave")) slurp(e.path(), slave);
    std::memcpy(MEM + kSlave, slave.data() + 32, slave.size() - 32);      // one hunk, no relocations
    chipset_reset(); paula_reset(); scene_reset(); whdload_start();
    FILE *sound = std::fopen((out + "/sound.raw").c_str(), "wb");
    bool wander = false;
    int updates = 0, most = 0, wrong = 0, worst = 0, moved = 0, all = 0, still = 0;
    static s16 pcm[960 * 2];
    for (int f = 0; f < std::atoi(argv[3]); ++f) {
        for (auto [i, end] = script.equal_range(f); i != end; ++i) {
            const std::string &s = i->second;
            const int v = s.find('=') == s.npos ? 0 : std::strtol(s.c_str() + s.find('=') + 1, nullptr, 0);
            if (s[0] == 'j') joy = {bool(v & 1), bool(v & 2), bool(v & 4), bool(v & 8), bool(v & 16), bool(v & 32)};
            if (s[0] == 'k') chipset_key(v & 0x7F, true), chipset_key(v & 0x7F, false);
            if (s[0] == 'l') g_endless_lives = v;
            if (s[0] == 'i') g_invincible = v;
            if (s[0] == 'L' && rw(0x10120) == 0x7E00) wb(0x10121, u32(v));      // moveq #0,d7: the first level
            if (s[0] == 'r') std::srand(unsigned(v)), wander = true;
            if (s[0] == 'd') {                       // dump: the scene, for tests of the HD drawing
                FILE *p = std::fopen((out + "/scene" + std::to_string(f) + ".bin").c_str(), "wb");
                std::fwrite(&g_scene, 1, sizeof(g_scene), p);
                u16 colours[16];
                for (int i = 0; i < 16; ++i) colours[i] = chipset_reg(0x180 + 2 * i);
                std::fwrite(colours, 2, 16, p);
                std::fclose(p);
            }
            if (s[0] == 's') {
                char n[32]; std::snprintf(n, 32, "/f%05d.ppm", f);
                FILE *p = std::fopen((out + n).c_str(), "wb");
                std::fprintf(p, "P6 %d %d 255\n", kScreenW, kScreenH);
                for (u32 c : picture) { u8 b[3] = {u8(c >> 16), u8(c >> 8), u8(c)}; std::fwrite(b, 1, 3, p); }
                std::fclose(p);
                std::printf("colours");
                for (int i = 0; i < 16; ++i) std::printf(" %03X", chipset_reg(0x180 + 2 * i) & 0xFFF);
                std::printf("; map row %u + %u\n", rw(0x131E4), rb(0x131E6));
                std::printf("shot %d rows %d-%d\n", f, top_, bottom_);
            }
        }
        if (wander && f % 25 == 0) {         // mostly forwards, firing
            const int r = std::rand();
            joy = {r % 8 != 0, false, r / 8 % 4 == 0, r / 8 % 4 == 1, r / 32 % 2 == 0, false};
            if (r / 64 % 40 == 0) chipset_key(0x40, true), chipset_key(0x40, false);
        }
        cheats_frame();
        const int serial = g_scene.serial;
        cpu_frame();
        if (g_scene.mode == 1 && g_scene.serial != serial) {
            ++updates; most = std::max(most, g_scene.sprites), wrong += g_scene.differ, worst = std::max(worst, g_scene.differ), moved += g_scene.from_top != g_scene.top;
            for (int i = 0; i < g_scene.sprites; ++i) ++all, still += g_scene.sprite[i].from_x == g_scene.sprite[i].x && g_scene.sprite[i].from_y == g_scene.sprite[i].y;
        }
        paula_mix(pcm, 960); std::fwrite(pcm, 4, 960, sound);
    }
    std::fclose(sound);
    std::printf("scenes %d (%d scrolled), sprites up to %d (%d, %d still), pixels wrong %d, at worst %d\n", updates, moved, most, all, still, wrong, worst);
}
