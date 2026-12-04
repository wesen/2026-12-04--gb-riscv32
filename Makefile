# gb-riscv32 — host builds and the recompiler. The firmware has its own ESP-IDF project in firmware/.
CC ?= cc
CFLAGS ?= -std=gnu11 -O2 -g -Wall -Wextra -Wno-unused-parameter
RT_SRC := runtime/gb_core.c runtime/gb_ppu.c runtime/gb_interp.c runtime/gb_run.c runtime/ppu_span.c runtime/gb_script.c \
          runtime/gb_apu.c
RT_HDR := runtime/gb.h runtime/gb_apu.h runtime/gb_cpu.h runtime/ppu_span.h runtime/gb_script.h runtime/gen/interp_ops.inc
B := build

.PHONY: all host gen clean cpu-test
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
	printf '#include "gb.h"\nextern const gb_program gbrv_program_%s;\nconst gb_program *const gbrv_programs[] = {&gbrv_program_%s, 0};\n' $(GAME) $(GAME) > $(B)/games/$(GAME)/registry.c
	$(CC) $(CFLAGS) -Iruntime $(RT_SRC) host/main.c $(wildcard $(B)/games/$(GAME)/gen/*.c) $(B)/games/$(GAME)/registry.c -o $(B)/host/gbrv-host-$(GAME)

# The SM83 instruction semantics (recomp/sm83.js over runtime/gb_cpu.h) against the book's specification:
# tests/cpu/gen-vectors.js makes single-instruction vectors with the spec, tests/cpu/check-meta.js checks sm83.js's
# metadata (len, maxcyc, writes, kind, targets, conditions, defs), and tests/cpu/cpu_vectors.c replays the vectors
# through the interpreter, built twice: with logged RD/WR (-DGB_TEST_BUS: access times) and with the production ones.
BOOK_SPEC := $(addprefix imports/one-machine-many-targets/book/lib/,sm83/spec.js sem/core.js)
CPU_VEC := $(B)/cpu-vectors/vectors.bin
CPU_BINS := $(B)/cpu-test/cpu_vectors_bus $(B)/cpu-test/cpu_vectors_flat

$(CPU_VEC): tests/cpu/gen-vectors.js recomp/sm83.js $(BOOK_SPEC)
	node tests/cpu/gen-vectors.js $@

$(B)/cpu-test/cpu_vectors_bus: $(RT_SRC) $(RT_HDR) tests/cpu/cpu_vectors.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -DGB_TEST_BUS -Iruntime $(RT_SRC) tests/cpu/cpu_vectors.c -o $@

$(B)/cpu-test/cpu_vectors_flat: $(RT_SRC) $(RT_HDR) tests/cpu/cpu_vectors.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -Iruntime $(RT_SRC) tests/cpu/cpu_vectors.c -o $@

cpu-test: $(CPU_VEC) $(CPU_BINS)
	@st=0; \
	node tests/cpu/check-meta.js || st=1; \
	$(B)/cpu-test/cpu_vectors_bus $(CPU_VEC) || st=1; \
	$(B)/cpu-test/cpu_vectors_flat $(CPU_VEC) --show 0 || st=1; \
	if [ $$st -eq 0 ]; then echo "cpu-test: PASS"; else echo "cpu-test: FAIL"; fi; exit $$st

clean:
	rm -rf $(B)
