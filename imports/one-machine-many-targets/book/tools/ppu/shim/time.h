/* time.h for Peanut-GB, whose clock for cartridges uses struct tm. */
#pragma once
struct tm {
  int tm_sec, tm_min, tm_hour, tm_mday, tm_mon, tm_year, tm_wday, tm_yday;
  int tm_isdst;
};
typedef long time_t;
