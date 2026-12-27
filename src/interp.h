// The 68000 interpreter (interp.cpp), beyond cpu.h.
#pragma once

#include "m68k.h"

void cpu_step();             // one instruction
void cpu_frame();            // up to the end of the frame
void cpu_frame_done();       // from platform_frame: a frame is finished
