# gb-riscv32 — host builds and the recompiler. The firmware has its own ESP-IDF project in firmware/.
CC ?= cc
CFLAGS ?= -std=gnu11 -O2 -g -Wall -Wextra -Wno-unused-parameter
RT_SRC := runtime/gb_core.c runtime/gb_ppu.c runtime/gb_interp.c runtime/gb_run.c runtime/ppu_span.c
RT_HDR := runtime/gb.h runtime/gb_cpu.h runtime/ppu_span.h runtime/gen/interp_ops.inc
B := build

.PHONY: all host gen clean
all: host

runtime/gen/interp_ops.inc: recomp/sm83.js recomp/gen-interp.js
	node recomp/gen-interp.js

host: $(B)/host/gbrv-host $(B)/host/gbrv-host-profile

$(B)/host/gbrv-host: $(RT_SRC) $(RT_HDR) host/main.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -Iruntime $(RT_SRC) host/main.c -o $@

$(B)/host/gbrv-host-profile: $(RT_SRC) $(RT_HDR) host/main.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -DGB_PROFILE -Iruntime $(RT_SRC) host/main.c -o $@

# A game recompiled for the host: make host-game GAME=sml (needs build/games/$(GAME)/gen from the recompiler)
host-game: $(RT_SRC) $(RT_HDR) host/main.c
	@mkdir -p $(B)/host
	$(CC) $(CFLAGS) -Iruntime $(RT_SRC) host/main.c $(wildcard $(B)/games/$(GAME)/gen/*.c) -o $(B)/host/gbrv-host-$(GAME)

clean:
	rm -rf $(B)
