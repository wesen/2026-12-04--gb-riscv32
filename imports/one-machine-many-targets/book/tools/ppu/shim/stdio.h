/* stdio.h for Peanut-GB and gnuboy: what tools/ppu/libc.c defines. */
#pragma once
#include <stddef.h>
typedef struct FILE FILE;
#define SEEK_SET 0
#define SEEK_END 2
FILE *fopen(const char *path, const char *mode);
int fclose(FILE *f);
size_t fread(void *b, size_t s, size_t n, FILE *f);
size_t fwrite(const void *b, size_t s, size_t n, FILE *f);
int fseek(FILE *f, long off, int whence);
long ftell(FILE *f);
int feof(FILE *f);
int printf(const char *fmt, ...);
int sprintf(char *b, const char *fmt, ...);
int snprintf(char *b, size_t n, const char *fmt, ...);
