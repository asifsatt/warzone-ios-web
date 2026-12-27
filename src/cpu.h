// The 68000 runtime (interp.cpp).
#pragma once

#include "m68k.h"

void cpu_reset(u32 pc, u32 stack);
extern u32 g_last_resume;               // the last instruction's address
void cpu_dump();                        // the registers and the last jumps, to the log
