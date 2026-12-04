/* The little of libc that Peanut-GB and gnuboy need, freestanding, for
 * tools/ppu/others.js: memory functions, a bump allocator, files that never
 * open, and printing that prints nothing. */
#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>

typedef struct FILE FILE;

void abort(void) { __builtin_trap(); }

void *memset(void *d, int c, size_t n) {
  unsigned char *p = d;
  while (n--) *p++ = (unsigned char)c;
  return d;
}
void *memcpy(void *d, const void *s, size_t n) {
  unsigned char *p = d;
  const unsigned char *q = s;
  while (n--) *p++ = *q++;
  return d;
}
void *memmove(void *d, const void *s, size_t n) {
  unsigned char *p = d;
  const unsigned char *q = s;
  if (p < q)
    while (n--) *p++ = *q++;
  else {
    p += n;
    q += n;
    while (n--) *--p = *--q;
  }
  return d;
}
int memcmp(const void *a, const void *b, size_t n) {
  const unsigned char *p = a, *q = b;
  for (; n; n--, p++, q++)
    if (*p != *q) return *p - *q;
  return 0;
}
size_t strlen(const char *s) {
  size_t n = 0;
  while (s[n]) n++;
  return n;
}
int strncmp(const char *a, const char *b, size_t n) {
  for (; n; n--, a++, b++) {
    if (*a != *b) return (unsigned char)*a - (unsigned char)*b;
    if (!*a) return 0;
  }
  return 0;
}

static uint8_t HEAP[3 << 20] __attribute__((aligned(16)));
static size_t heapTop;
void *malloc(size_t n) {
  n = (n + 15) & ~(size_t)15;
  if (heapTop + n > sizeof HEAP) __builtin_trap();
  void *p = HEAP + heapTop;
  heapTop += n;
  return p;
}
void *calloc(size_t n, size_t s) { return memset(malloc(n * s), 0, n * s); }
void free(void *p) { (void)p; }

static uint32_t seed = 1;
int rand(void) {
  seed = seed * 1103515245u + 12345u;
  return (seed >> 16) & 0x7fff;
}

FILE *fopen(const char *p, const char *m) { return 0; }
int fclose(FILE *f) { return 0; }
size_t fread(void *b, size_t s, size_t n, FILE *f) { return 0; }
size_t fwrite(const void *b, size_t s, size_t n, FILE *f) { return 0; }
int fseek(FILE *f, long o, int w) { return -1; }
long ftell(FILE *f) { return 0; }
int feof(FILE *f) { return 1; }
int printf(const char *f, ...) { return 0; }
int sprintf(char *b, const char *f, ...) {
  b[0] = 0;
  return 0;
}
int snprintf(char *b, size_t n, const char *f, ...) {
  if (n) b[0] = 0;
  return 0;
}
