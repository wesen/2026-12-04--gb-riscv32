# QuickJS 2026-06-04 as an ESP-IDF component (GBRV-004 Stage 3: our compiler on the P4). The sources in src/ are
# ds-js-os's copy (/home/manuel/code/wesen/2026-10-20--ds-js-os firmware/third_party/quickjs, MIT, see src/LICENSE)
# with its three patches (src/PATCHES). No quickjs-libc: firmware/main/p4jit.c provides the host functions.
#
# Built only for the Stage 3 firmware (idf.py ... -D GBRV_P4JIT=1); otherwise an empty component, so the normal
# firmware does not grow.
if(NOT GBRV_P4JIT)
  idf_component_register()
  return()
endif()
set(Q "${CMAKE_CURRENT_LIST_DIR}/src")
file(READ "${Q}/VERSION" QJS_VERSION)
string(STRIP "${QJS_VERSION}" QJS_VERSION)
# -D GBRV_QJS_IRAM=1: the interpreter's hottest functions in internal RAM (iram.lf, about 56 KB)
set(lf "")
if(GBRV_QJS_IRAM)
  set(lf "iram.lf")
endif()
idf_component_register(SRCS "${Q}/quickjs.c" "${Q}/libregexp.c" "${Q}/libunicode.c" "${Q}/cutils.c" "${Q}/dtoa.c"
                       INCLUDE_DIRS "src"
                       LDFRAGMENTS ${lf})
# As ds-js-os builds it (firmware/port/esp32p4/main/CMakeLists.txt there):
#   -fno-strict-aliasing: GCC 14 for RISC-V at -O2 miscompiles QuickJS's 32-bit NaN-boxed values without it
#   -fwrapv: upstream's own Makefile; -w and -Wno-error=incompatible-pointer-types: upstream mixes int and int32_t
#   p4_compat.h: declares malloc_usable_size, which newlib has but does not declare
target_compile_definitions(${COMPONENT_LIB} PRIVATE CONFIG_VERSION="${QJS_VERSION}")
target_compile_options(${COMPONENT_LIB} PRIVATE -w -Wno-error=incompatible-pointer-types -fwrapv -fno-strict-aliasing
                       "-include;${CMAKE_CURRENT_LIST_DIR}/p4_compat.h")
