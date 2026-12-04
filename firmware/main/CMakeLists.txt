# The firmware component: the portable runtime (../../runtime), the PicoCalc drivers, and the games.
# For each game in GBRV_GAMES it embeds the ROM (from ../../roms, never committed) and links the recompiled
# blocks from ../../build/games/GAME/gen when they exist; build/gbrv_games.c lists what was embedded.
set(GBRV_REQUIRES esp_driver_spi esp_driver_i2c esp_driver_uart esp_driver_gpio esp_timer esp_psram heap esp_mm vfs)
if(CMAKE_BUILD_EARLY_EXPANSION)
  # ESP-IDF first runs this file in script mode only to learn the requirements
  idf_component_register(PRIV_REQUIRES ${GBRV_REQUIRES})
  return()
endif()
set(GBRV_ROOT "${CMAKE_CURRENT_LIST_DIR}/../..")
get_filename_component(GBRV_ROOT "${GBRV_ROOT}" ABSOLUTE)
set(RT "${GBRV_ROOT}/runtime")

if(NOT DEFINED GBRV_GAMES)
  set(GBRV_GAMES "metroid2;sml;sml2")
endif()
set(GBRV_ROM_metroid2 "${GBRV_ROOT}/roms/Metroid II - Return of Samus (World).gb")
set(GBRV_ROM_sml "${GBRV_ROOT}/roms/Super Mario Land (World) (Rev 1).gb")
set(GBRV_ROM_sml2 "${GBRV_ROOT}/roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb")
set(GBRV_TITLE_metroid2 "Metroid II - Return of Samus")
set(GBRV_TITLE_sml "Super Mario Land")
set(GBRV_TITLE_sml2 "Super Mario Land 2 - 6 Golden Coins")

set(srcs app_main.c lcd.c kbd.c console.c
    ${RT}/gb_core.c ${RT}/gb_ppu.c ${RT}/gb_interp.c ${RT}/gb_run.c ${RT}/ppu_span.c ${RT}/gb_script.c)
if(EXISTS "${RT}/ppu_span_pie.c")
  list(APPEND srcs "${RT}/ppu_span_pie.c")
endif()
set(roms "")
set(decls "")
set(entries "")
set(n 0)
foreach(g ${GBRV_GAMES})
  if(NOT EXISTS "${GBRV_ROM_${g}}")
    message(WARNING "gbrv: no ROM for ${g} at ${GBRV_ROM_${g}}; skipped")
    continue()
  endif()
  configure_file("${GBRV_ROM_${g}}" "${CMAKE_BINARY_DIR}/rom_${g}.gb" COPYONLY)
  list(APPEND roms "${CMAKE_BINARY_DIR}/rom_${g}.gb")
  file(GLOB gsrc CONFIGURE_DEPENDS "${GBRV_ROOT}/build/games/${g}/gen/*.c")
  string(APPEND decls "extern const uint8_t _binary_rom_${g}_gb_start[], _binary_rom_${g}_gb_end[];\n")
  if(gsrc)
    list(APPEND srcs ${gsrc})
    string(APPEND decls "extern const gb_program gbrv_program_${g};\n")
    set(prog "&gbrv_program_${g}")
  else()
    message(WARNING "gbrv: ${g} has no recompiled code (run tools/recompile-game.sh ${g}); it will be interpreted")
    set(prog "0")
  endif()
  string(APPEND entries "  {\"${g}\", \"${GBRV_TITLE_${g}}\", _binary_rom_${g}_gb_start, _binary_rom_${g}_gb_end, ${prog}},\n")
  math(EXPR n "${n} + 1")
endforeach()
file(WRITE "${CMAKE_BINARY_DIR}/gbrv_games.c.in"
  "/* written by firmware/main/CMakeLists.txt */\n#include \"gbrv_games.h\"\n${decls}const gbrv_game gbrv_games[] = {\n${entries}  {0, 0, 0, 0, 0}};\nconst int gbrv_ngames = ${n};\n")
configure_file("${CMAKE_BINARY_DIR}/gbrv_games.c.in" "${CMAKE_BINARY_DIR}/gbrv_games.c" COPYONLY)
list(APPEND srcs "${CMAKE_BINARY_DIR}/gbrv_games.c")

idf_component_register(SRCS ${srcs}
                       INCLUDE_DIRS "." "${RT}"
                       EMBED_FILES ${roms}
                       PRIV_REQUIRES ${GBRV_REQUIRES})
target_compile_options(${COMPONENT_LIB} PRIVATE -Wno-unused-variable -Wno-unused-but-set-variable -Wno-unused-label)
if(EXISTS "${RT}/ppu_span_pie.c")
  # the PIE span renderer (renderer pie, console "pie test"); ESP-IDF already compiles with -march=..._xesppie
  target_compile_definitions(${COMPONENT_LIB} PRIVATE GBRV_PIE)
endif()
