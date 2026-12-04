// GBRV-004 Track B, Stage 3 feasibility: a minimal host runner for the QuickJS that ds-js-os runs on the ESP32-P4
// (firmware/third_party/quickjs, VERSION 2026-06-04, with its three PATCHES). quickjs-libc is not vendored there, so
// this runner provides the few host functions our compile path needs, and nothing else:
//
//   print(...s)            one line on stdout          eprint(...s)    one line on stderr
//   readFile(path)         the file as a string (UTF-8 bytes taken as Latin-1 would be wrong: the file is decoded
//                          with JS_NewStringLen, which takes UTF-8)
//   readBinary(path)       the file as an ArrayBuffer   writeFile(path, s)   write a string (as UTF-8)
//   now()                  CLOCK_MONOTONIC in ms (a double)
//   heapStats()            {live, peak, mallocs}: the runtime's heap as the tracking allocator counts it (like
//                          ds-js-os typed_p4.c's compile_heap: usable sizes of live blocks)
//   heapReset()            peak := live (to measure one phase's peak)
//   gc()                   JS_RunGC
//   evalScript(src, name)  JS_Eval of src as a global script named name (the CommonJS shim wraps modules with it,
//                          so stack traces name the module's file); returns the completion value
//   cwd(), getenv(name)    the process's working directory, an environment variable (or undefined)
//   scriptArgs             the arguments after "--"
//
// The JS heap is counted with malloc_usable_size, as ds-js-os's 01-qjs-bytecode.c does on the host (the P4's
// heap_caps block sizes differ by a few bytes per block). The C stack limit for JS is QJS_STACK bytes (default
// 1 MB; the P4 compiler runtimes use 56 KB, port_p4.c:45). QJS_STRIP=1|2 sets JS_SetStripInfo (source / debug).
// QJS_GC_SLACK=BYTES bounds the garbage QuickJS lets pile up before its cycle collector runs: an interrupt handler
// (every 1,000 calls and back-edges, ds-js-os's patched JS_INTERRUPT_COUNTER_INIT) runs JS_RunGC once the heap grew
// by BYTES since its last run, so the heap peak approaches the true working set (QuickJS's own rule lets it reach
// 1.5x the size after the last collection, js_trigger_gc in quickjs.c).
//
//   cc -O2 -DCONFIG_VERSION='"2026-06-04"' -I build/qjs/src -o build/qjs/qjs-run 10-qjs-runner.c
//      build/qjs/src/{quickjs,libregexp,libunicode,cutils,dtoa}.c -lm -lpthread
//      (quickjs.c and friends with -w -fwrapv -fno-strict-aliasing, as ds-js-os's CMakeLists.txt:68-74 builds them)
//   qjs-run FILE.js... [-- ARG...]      evaluates each FILE as a global script, in order, then runs pending jobs
#include <malloc.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include "quickjs.h"

static size_t live, peak, mallocs;
static void *t_malloc(JSMallocState *s, size_t n) {
  void *p = malloc(n);
  if (p) {
    live += malloc_usable_size(p);
    if (live > peak) peak = live;
    mallocs++;
    s->malloc_size = live;  // QuickJS starts its cycle collector from this (typed_compile_heap.c:19-29)
  }
  return p;
}
static void t_free(JSMallocState *s, void *p) {
  if (!p) return;
  live -= malloc_usable_size(p);
  s->malloc_size = live;
  free(p);
}
static void *t_realloc(JSMallocState *s, void *p, size_t n) {
  size_t before = p ? malloc_usable_size(p) : 0;
  void *q = realloc(p, n);
  if (!q && n) return NULL;
  live -= before;
  if (q) {
    live += malloc_usable_size(q);
    if (live > peak) peak = live;
  }
  s->malloc_size = live;
  return q;
}
static size_t t_usable(const void *p) { return malloc_usable_size((void *)p); }
static const JSMallocFunctions tracking = {t_malloc, t_free, t_realloc, t_usable};

static char *slurp(const char *path, size_t *length) {
  FILE *f = fopen(path, "rb");
  if (!f) return NULL;
  fseek(f, 0, SEEK_END);
  long n = ftell(f);
  fseek(f, 0, SEEK_SET);
  char *text = malloc(n + 1);
  if (fread(text, 1, n, f) != (size_t)n) { fclose(f); free(text); return NULL; }
  text[n] = 0;
  fclose(f);
  *length = n;
  return text;
}

static JSValue out(JSContext *ctx, int argc, JSValueConst *argv, FILE *to) {
  for (int i = 0; i < argc; i++) {
    const char *s = JS_ToCString(ctx, argv[i]);
    if (!s) return JS_EXCEPTION;
    fputs(s, to);
    if (i + 1 < argc) fputc(' ', to);
    JS_FreeCString(ctx, s);
  }
  fputc('\n', to);
  return JS_UNDEFINED;
}
static JSValue js_print(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) { return out(ctx, argc, argv, stdout); }
static JSValue js_eprint(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) { return out(ctx, argc, argv, stderr); }

static JSValue js_readFile(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  const char *path = JS_ToCString(ctx, argv[0]);
  if (!path) return JS_EXCEPTION;
  size_t n;
  char *text = slurp(path, &n);
  JSValue r = text ? JS_NewStringLen(ctx, text, n) : JS_ThrowReferenceError(ctx, "ENOENT: no such file '%s'", path);
  free(text);
  JS_FreeCString(ctx, path);
  return r;
}
static JSValue js_readBinary(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  const char *path = JS_ToCString(ctx, argv[0]);
  if (!path) return JS_EXCEPTION;
  size_t n;
  char *bytes = slurp(path, &n);
  JSValue r = bytes ? JS_NewArrayBufferCopy(ctx, (const uint8_t *)bytes, n)
                    : JS_ThrowReferenceError(ctx, "ENOENT: no such file '%s'", path);
  free(bytes);
  JS_FreeCString(ctx, path);
  return r;
}
static JSValue js_writeFile(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  const char *path = JS_ToCString(ctx, argv[0]);
  size_t n;
  const char *s = path ? JS_ToCStringLen(ctx, &n, argv[1]) : NULL;
  FILE *f = s ? fopen(path, "wb") : NULL;
  bool ok = f && fwrite(s, 1, n, f) == n;
  if (f) fclose(f);
  JS_FreeCString(ctx, s);
  JS_FreeCString(ctx, path);
  return ok ? JS_UNDEFINED : JS_ThrowInternalError(ctx, "cannot write file");
}
static JSValue js_now(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return JS_NewFloat64(ctx, ts.tv_sec * 1e3 + ts.tv_nsec / 1e6);
}
static JSValue js_heapStats(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  JSValue o = JS_NewObject(ctx);
  JS_SetPropertyStr(ctx, o, "live", JS_NewFloat64(ctx, (double)live));
  JS_SetPropertyStr(ctx, o, "peak", JS_NewFloat64(ctx, (double)peak));
  JS_SetPropertyStr(ctx, o, "mallocs", JS_NewFloat64(ctx, (double)mallocs));
  return o;
}
static JSValue js_heapReset(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  peak = live;
  return JS_UNDEFINED;
}
static JSValue js_gc(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  JS_RunGC(JS_GetRuntime(ctx));
  return JS_UNDEFINED;
}

static JSValue js_evalScript(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  size_t n;
  const char *src = JS_ToCStringLen(ctx, &n, argv[0]);
  const char *name = src ? JS_ToCString(ctx, argv[1]) : NULL;
  JSValue r = name ? JS_Eval(ctx, src, n, name, JS_EVAL_TYPE_GLOBAL) : JS_EXCEPTION;
  JS_FreeCString(ctx, name);
  JS_FreeCString(ctx, src);
  return r;
}
static JSValue js_cwd(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  char buf[4096];
  return getcwd(buf, sizeof buf) ? JS_NewString(ctx, buf) : JS_ThrowInternalError(ctx, "getcwd failed");
}
static JSValue js_getenv(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  const char *name = JS_ToCString(ctx, argv[0]);
  if (!name) return JS_EXCEPTION;
  const char *v = getenv(name);
  JS_FreeCString(ctx, name);
  return v ? JS_NewString(ctx, v) : JS_UNDEFINED;
}

static size_t gc_slack, gc_base;
static int slack_interrupt(JSRuntime *rt, void *opaque) {
  // Setting the threshold (JS_SetGCThreshold(rt, live + gc_slack)) stopped collection instead of tightening it
  // (diary log/03 Step 4), so the handler runs the collector itself once the heap grew by gc_slack since the last
  // collection it ran.
  if (live > gc_base + gc_slack) {
    JS_RunGC(rt);
    gc_base = live;
  }
  return 0;
}

static void report(JSContext *ctx) {
  JSValue e = JS_GetException(ctx);
  const char *m = JS_ToCString(ctx, e);
  fprintf(stderr, "qjs-run: uncaught: %s\n", m ? m : "?");
  JS_FreeCString(ctx, m);
  if (JS_IsError(ctx, e)) {
    JSValue st = JS_GetPropertyStr(ctx, e, "stack");
    const char *s = JS_IsString(st) ? JS_ToCString(ctx, st) : NULL;
    if (s) fprintf(stderr, "%s\n", s);
    JS_FreeCString(ctx, s);
    JS_FreeValue(ctx, st);
  }
  JS_FreeValue(ctx, e);
}

int main(int argc, char **argv) {
  JSRuntime *rt = JS_NewRuntime2(&tracking, NULL);
  const char *stack = getenv("QJS_STACK"), *strip = getenv("QJS_STRIP");
  JS_SetMaxStackSize(rt, stack ? strtoul(stack, NULL, 0) : 1 << 20);
  const char *slack = getenv("QJS_GC_SLACK");
  if (slack) {
    gc_slack = strtoul(slack, NULL, 0);
    JS_SetInterruptHandler(rt, slack_interrupt, NULL);
  }
  if (strip) JS_SetStripInfo(rt, atoi(strip) == 2 ? JS_STRIP_DEBUG : atoi(strip) == 1 ? JS_STRIP_SOURCE : 0);
  JSContext *ctx = JS_NewContext(rt);
  JSValue g = JS_GetGlobalObject(ctx);
  struct { const char *name; JSCFunction *fn; int n; } fns[] = {
    {"print", js_print, 1}, {"eprint", js_eprint, 1}, {"readFile", js_readFile, 1}, {"readBinary", js_readBinary, 1},
    {"writeFile", js_writeFile, 2}, {"now", js_now, 0}, {"heapStats", js_heapStats, 0}, {"heapReset", js_heapReset, 0},
    {"gc", js_gc, 0}, {"evalScript", js_evalScript, 2}, {"cwd", js_cwd, 0}, {"getenv", js_getenv, 1},
  };
  for (size_t i = 0; i < sizeof fns / sizeof *fns; i++)
    JS_SetPropertyStr(ctx, g, fns[i].name, JS_NewCFunction(ctx, fns[i].fn, fns[i].name, fns[i].n));
  int first_arg = argc;
  for (int i = 1; i < argc; i++)
    if (!strcmp(argv[i], "--")) { first_arg = i + 1; break; }
  JSValue args = JS_NewArray(ctx);
  for (int i = first_arg; i < argc; i++) JS_SetPropertyUint32(ctx, args, i - first_arg, JS_NewString(ctx, argv[i]));
  JS_SetPropertyStr(ctx, g, "scriptArgs", args);
  JS_FreeValue(ctx, g);
  int status = 0;
  for (int i = 1; i < argc && strcmp(argv[i], "--"); i++) {
    size_t n;
    char *text = slurp(argv[i], &n);
    if (!text) { fprintf(stderr, "qjs-run: cannot read %s\n", argv[i]); return 2; }
    JSValue r = JS_Eval(ctx, text, n, argv[i], JS_EVAL_TYPE_GLOBAL);
    free(text);
    if (JS_IsException(r)) { report(ctx); status = 1; break; }
    JS_FreeValue(ctx, r);
  }
  for (JSContext *c;;) {
    int k = JS_ExecutePendingJob(rt, &c);
    if (k <= 0) { if (k < 0) { report(c); status = 1; } break; }
  }
  fprintf(stderr, "qjs-run: heap peak=%zu live=%zu mallocs=%zu\n", peak, live, mallocs);
  JS_FreeContext(ctx);
  JS_FreeRuntime(rt);
  return status;
}
