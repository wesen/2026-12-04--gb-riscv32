# gbrv-p4: Game Boy games recompiled to RV32, running on the PicoCalc's ESP32-P4 (ESP-IDF v5.4.2).
#   source ~/esp/esp-idf-5.4.2/export.sh
#   idf.py -C firmware -B build/fw -D GBRV_GAMES="metroid2;sml;sml2" build
# The games' C comes from tools/recompile-game.sh (build/games/GAME/gen); a game without it runs interpreted.
cmake_minimum_required(VERSION 3.16)
include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(gbrv-p4)
