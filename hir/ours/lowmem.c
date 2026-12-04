/* hir/ours/lowmem.c — host builds of Stage 0 modules (GBRV-004): every guest memory below 4 GB.
 *
 * A Stage 0 module (hir/ours/) keeps addresses in 32-bit values, as the P4 does: the gb_t pointer, and the page tables'
 * pointers, of which it reads the low 32 bits. On x86-64 that is right only if every such address is below 4 GB. A
 * non-PIE build places the static gb_t (host/main.c) and this arena there; host/main.c is compiled with
 *   -Dmalloc=gbrv_lo_malloc -Dcalloc=gbrv_lo_calloc -Dfree=gbrv_lo_free
 * so that the ROM it reads (and everything else it allocates) comes from the arena. No source file changes. */
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint8_t arena[64u << 20] __attribute__((aligned(16)));
static size_t used;

void *gbrv_lo_malloc(size_t n) {
  n = (n + 15) & ~(size_t)15;
  if (n > sizeof arena - used) {
    fprintf(stderr, "lowmem: arena full (%zu bytes asked)\n", n);
    abort();
  }
  void *p = arena + used;
  used += n;
  return p;
}

void *gbrv_lo_calloc(size_t k, size_t n) {
  void *p = gbrv_lo_malloc(k * n);
  memset(p, 0, k * n);
  return p;
}

void gbrv_lo_free(void *p) { (void)p; /* a bump allocator: the host runs are short */ }

__attribute__((constructor)) static void lowmem_check(void) {
  if ((uintptr_t)arena + sizeof arena > 0xffffffffu || (uintptr_t)&lowmem_check > 0xffffffffu) {
    fprintf(stderr, "lowmem: static data above 4 GB: build with -fno-pie -no-pie\n");
    abort();
  }
}
