/* stdlib.h for Peanut-GB and gnuboy: what tools/ppu/libc.c defines. */
#pragma once
#include <stddef.h>
void abort(void);
void *malloc(size_t n);
void *calloc(size_t n, size_t s);
void free(void *p);
int rand(void);
