#include "gb_script.h"

#include <stdio.h>
#include <string.h>

#include "gb.h"

uint8_t gb_key_bits(const char *names) {
  static const struct { const char *n; uint8_t b; } K[] = {
      {"right", GB_RIGHT}, {"left", GB_LEFT}, {"up", GB_UP}, {"down", GB_DOWN},
      {"a", GB_A}, {"b", GB_B}, {"select", GB_SELECT}, {"start", GB_START}};
  uint8_t bits = 0;
  const char *p = names;
  while (*p) {
    size_t n = strcspn(p, "+");
    for (size_t i = 0; i < sizeof K / sizeof K[0]; i++)
      if (strlen(K[i].n) == n && !strncmp(p, K[i].n, n)) bits |= K[i].b;
    p += n;
    if (*p == '+') p++;
  }
  return bits;
}

void gb_script_init(gb_script *s, const char *script, uint32_t monkey_seed, uint32_t monkey_start) {
  memset(s, 0, sizeof *s);
  const char *p = script ? script : "";
  while (*p && s->n < GB_SCRIPT_MAX) {
    char item[96];
    size_t n = strcspn(p, ",");
    if (n >= sizeof item) n = sizeof item - 1;
    memcpy(item, p, n);
    item[n] = 0;
    unsigned f = 0, d = 1;
    char keys[64] = {0};
    if (sscanf(item, "%u:%63[a-z+]:%u", &f, keys, &d) >= 2) {
      s->press[s->n].frame = f;
      s->press[s->n].dur = d;
      s->press[s->n].keys = gb_key_bits(keys);
      s->n++;
    }
    p += n;
    if (*p == ',') p++;
  }
  s->monkey_seed = monkey_seed ? monkey_seed : 1;
  s->monkey_start = monkey_start;
  s->m_state = s->monkey_seed;
}

static const uint8_t CHOICES[] = {GB_RIGHT, GB_RIGHT | GB_A, GB_RIGHT | GB_B, GB_RIGHT | GB_A | GB_B, GB_LEFT,
                                  GB_LEFT | GB_A, GB_A, GB_B, GB_UP, GB_DOWN, GB_UP | GB_B, GB_DOWN | GB_B, 0,
                                  0, GB_RIGHT, GB_START, GB_SELECT, GB_A | GB_UP, GB_RIGHT | GB_DOWN};

uint8_t gb_script_keys(gb_script *s, uint32_t f) {
  uint8_t k = 0;
  for (int i = 0; i < s->n; i++)
    if (f >= s->press[i].frame && f < s->press[i].frame + s->press[i].dur) k |= s->press[i].keys;
  if (s->monkey_start && f >= s->monkey_start) {
    if (s->m_left == 0) {
      uint32_t x = s->m_state;
      x ^= x << 13; x ^= x >> 17; x ^= x << 5;
      uint8_t c = CHOICES[x % sizeof CHOICES];
      if (c == GB_START || c == GB_SELECT) x ^= 0x5bd1e995; /* rarer */
      s->m_state = x;
      s->m_keys = c;
      s->m_left = (c == GB_START || c == GB_SELECT) ? 3 : 4 + (x >> 8) % 57;
    }
    k |= s->m_keys;
    s->m_left--;
  }
  return k;
}
