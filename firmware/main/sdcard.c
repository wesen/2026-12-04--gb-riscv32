/* sdcard.c — the SD cards (GBRV-010): the PicoCalc's own slot and the Waveshare module's slot, FAT, and console
 * commands to find out which works and how fast.
 *
 * Two slots (GBRV-010 design doc §2):
 *   pc   the PicoCalc mainboard's slot, on the side of the case: SPI. Pico GP16-19 and GP22 land on P4 GPIO48 (MISO),
 *        GPIO47 (CS), GPIO46 (SCK), GPIO33 (MOSI) and GPIO26 (card detect) through the same-position adapter
 *        (esp32-s3-m5 ESP32-P4-PICOCALC design-doc/03, "PicoCalc SD slot"). SPI3 (the LCD has SPI2).
 *   mod  the Waveshare module's own microSD slot: SDMMC slot 0, 4 bits, GPIO39-44 (IO MUX), its I/O supply from the
 *        P4's on-chip LDO channel 4 (as ESP-IDF's sdmmc example for the P4).
 * GPIO39-48 share one I/O power domain (VDD_IO_5), so the pc slot's GPIO46-48 may also need LDO channel 4: `sd ldo on`
 * turns it on at 3.3 V without touching a card.
 *
 * Safety: nothing here formats a card (format_if_mount_failed = false). Writes happen only under /<mount>/gbrv/.
 *
 * Who touches the card (GBRV-010 design doc §4): `sd` and `recv` run on the console task (core 0, sd_console_line);
 * battery saves are written by the sdsave task (core 0). The emulator on core 1 only copies its cartridge RAM into a
 * buffer (sd_save_post, never blocking in play) and reads a save once when a game is loaded (sd_save_load).
 * card_mx orders the card's lifecycle against the save path: mounting and unmounting (console task), the writer's
 * file work and sd_save_load all hold it, so a card is never unmounted under a save being written or read. (The
 * console's other card commands run on the task that mounts and unmounts, so they cannot overlap those.)
 *
 * A posted save is the writer's until it is on a card: a write that fails (card full, I/O or verify error) or that has
 * no card to go to keeps its snapshot pending and is tried again 30 s later, at the next post, or when a card is
 * mounted; sd_save_load of the same game reads the pending snapshot rather than the older file.
 *
 * Layout: <mount>/gbrv/<rom crc32, 8 hex digits>/save.sav (and game.txt: the title, for people browsing the card);
 * uploads go anywhere under <mount>/gbrv/ (recv), e.g. roms/, or <crc>/images/ for code images (GBRV-006 §3.5).
 */
#include "sdcard.h"

#include <dirent.h>
#include <errno.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>

#include "driver/gpio.h"
#include "driver/uart.h"
#include "driver/sdmmc_host.h"
#include "driver/sdspi_host.h"
#include "esp_heap_caps.h"
#include "esp_ldo_regulator.h"
#include "esp_timer.h"
#include "esp_vfs_fat.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "sd_pwr_ctrl_by_on_chip_ldo.h"
#include "sdmmc_cmd.h"

#define PC_MISO GPIO_NUM_48
#define PC_CS GPIO_NUM_47
#define PC_SCK GPIO_NUM_46
#define PC_MOSI GPIO_NUM_33
#define PC_CD GPIO_NUM_26
#define PC_HOST SPI3_HOST

static sdmmc_card_t *card;          /* the mounted card, or NULL */
static const char *mounted;         /* "/sd" or "/sdm" */
static int spi_bus_up;              /* SPI3 initialized (kept: freeing it and reinitializing is not needed) */
static esp_ldo_channel_handle_t ldo4; /* `sd ldo on` */
static SemaphoreHandle_t card_mx;   /* held while mounting or unmounting, and by the save path's file work */
static TaskHandle_t save_h;         /* the save writer (notified by a post, and when a card is mounted) */
static volatile int save_busy, save_retry; /* a save is pending or being written; the last write failed (kept) */
static sd_pwr_ctrl_handle_t mod_pwr; /* the module slot's power control */

const char *sd_mount_point(void) { return card ? mounted : NULL; }

static void print_card(void) {
  if (!card) { puts("no card mounted"); return; }
  uint64_t bytes = (uint64_t)card->csd.capacity * card->csd.sector_size;
  printf("#SD {\"mount\":\"%s\",\"name\":\"%s\",\"type\":\"%s\",\"mb\":%" PRIu64 ",\"khz\":%d", mounted,
         card->cid.name, card->is_sdio ? "sdio" : card->is_mmc ? "mmc" : (card->ocr & (1 << 30)) ? "sdhc/sdxc" : "sdsc",
         bytes >> 20, card->real_freq_khz);
  uint64_t total = 0, freeb = 0;
  if (esp_vfs_fat_info(mounted, &total, &freeb) == ESP_OK)
    printf(",\"fat_mb\":%" PRIu64 ",\"free_mb\":%" PRIu64, total >> 20, freeb >> 20);
  puts("}");
}

static esp_err_t mount_pc(int khz) {
  esp_err_t err;
  if (!spi_bus_up) {
    spi_bus_config_t bus = {.mosi_io_num = PC_MOSI, .miso_io_num = PC_MISO, .sclk_io_num = PC_SCK,
                            .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = 16384};
    err = spi_bus_initialize(PC_HOST, &bus, SPI_DMA_CH_AUTO);
    if (err != ESP_OK) { printf("spi_bus_initialize: %s\n", esp_err_to_name(err)); return err; }
    spi_bus_up = 1;
  }
  sdmmc_host_t host = SDSPI_HOST_DEFAULT();
  host.slot = PC_HOST;
  /* at most 20 MHz: above it the driver switches the card to high-speed mode, which failed over SPI and left the card
   * answering with CRC errors at any clock until it lost power (GBRV-010 diary, Step 2) */
  host.max_freq_khz = khz > SDMMC_FREQ_DEFAULT ? SDMMC_FREQ_DEFAULT : khz;
  sdspi_device_config_t dev = SDSPI_DEVICE_CONFIG_DEFAULT();
  dev.host_id = PC_HOST;
  dev.gpio_cs = PC_CS;
  dev.gpio_cd = SDSPI_SLOT_NO_CD; /* the detect switch is read separately (its polarity is not known yet) */
  esp_vfs_fat_sdmmc_mount_config_t mc = {.format_if_mount_failed = false, .max_files = 4,
                                         .allocation_unit_size = 16 * 1024};
  err = esp_vfs_fat_sdspi_mount("/sd", &host, &dev, &mc, &card);
  if (err == ESP_OK) mounted = "/sd";
  return err;
}

static esp_err_t mount_mod(int khz) {
  esp_err_t err;
  sdmmc_host_t host = SDMMC_HOST_DEFAULT();
  host.slot = SDMMC_HOST_SLOT_0;
  host.max_freq_khz = khz;
  if (!mod_pwr) {
    sd_pwr_ctrl_ldo_config_t lc = {.ldo_chan_id = 4};
    err = sd_pwr_ctrl_new_on_chip_ldo(&lc, &mod_pwr);
    if (err != ESP_OK) { printf("sd_pwr_ctrl_new_on_chip_ldo: %s\n", esp_err_to_name(err)); return err; }
  }
  host.pwr_ctrl_handle = mod_pwr;
  sdmmc_slot_config_t slot = SDMMC_SLOT_CONFIG_DEFAULT();
  slot.width = 4;
  slot.flags |= SDMMC_SLOT_FLAG_INTERNAL_PULLUP;
  esp_vfs_fat_sdmmc_mount_config_t mc = {.format_if_mount_failed = false, .max_files = 4,
                                         .allocation_unit_size = 16 * 1024};
  err = esp_vfs_fat_sdmmc_mount("/sdm", &host, &slot, &mc, &card);
  if (err == ESP_OK) mounted = "/sdm";
  return err;
}

/* the save writer's queue first (at most 3 s, not for a snapshot kept after a failed write: that one stays pending and
 * goes to the next card mounted), then, with card_mx, the card: no save is being written or read when it goes */
static void umount(void) {
  if (!card) return;
  int64_t t0 = esp_timer_get_time();
  for (int i = 0; i < 300 && save_busy && !save_retry; i++) vTaskDelay(pdMS_TO_TICKS(10));
  xSemaphoreTake(card_mx, portMAX_DELAY);
  esp_vfs_fat_sdcard_unmount(mounted, card);
  card = NULL;
  printf("unmounted %s (%.0f ms waiting for saves%s)\n", mounted, (esp_timer_get_time() - t0) / 1000.0,
         save_busy ? "; a save is still pending" : "");
  mounted = NULL;
  xSemaphoreGive(card_mx);
}

static void ls(const char *path) {
  DIR *d = opendir(path);
  if (!d) { printf("opendir %s: %s\n", path, strerror(errno)); return; }
  struct dirent *e;
  int n = 0;
  char full[300];
  while ((e = readdir(d)) && n < 200) {
    struct stat st;
    snprintf(full, sizeof full, "%s/%s", path, e->d_name);
    if (stat(full, &st) == 0) printf("%10ld %s%s\n", (long)st.st_size, e->d_name, S_ISDIR(st.st_mode) ? "/" : "");
    else printf("         ? %s\n", e->d_name);
    n++;
  }
  closedir(d);
  printf("%d entries\n", n);
}

/* write MB megabytes to <mount>/gbrv/bench.bin in CHUNK pieces, read them back and check them, then delete the file;
 * raw: POSIX open/read/write instead of stdio (no FILE buffer between the call and FAT) */
static void bench(int mb, int raw) {
  if (!card) { puts("no card mounted"); return; }
  enum { CHUNK = 32 * 1024 };
  uint32_t *buf = heap_caps_malloc(CHUNK, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
  if (!buf) { puts("no buffer"); return; }
  char dir[32], path[48];
  snprintf(dir, sizeof dir, "%s/gbrv", mounted);
  mkdir(dir, 0777); /* EEXIST is fine */
  snprintf(path, sizeof path, "%s/bench.bin", dir);
  const int n = mb * (1024 * 1024 / CHUNK);
  int64_t t0 = esp_timer_get_time(), t1, t2;
  int bad = 0;
  if (raw) {
    int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0666);
    if (fd < 0) { printf("open %s: %s\n", path, strerror(errno)); free(buf); return; }
    for (int k = 0; k < n; k++) {
      for (int i = 0; i < CHUNK / 4; i++) buf[i] = (uint32_t)(k * (CHUNK / 4) + i) * 2654435761u;
      if (write(fd, buf, CHUNK) != CHUNK) { printf("write: %s\n", strerror(errno)); break; }
    }
    fsync(fd);
    close(fd);
    t1 = esp_timer_get_time();
    fd = open(path, O_RDONLY);
    for (int k = 0; fd >= 0 && k < n; k++) {
      if (read(fd, buf, CHUNK) != CHUNK) { bad = -1; break; }
      for (int i = 0; i < CHUNK / 4; i++)
        if (buf[i] != (uint32_t)(k * (CHUNK / 4) + i) * 2654435761u) bad++;
    }
    if (fd >= 0) close(fd);
    t2 = esp_timer_get_time();
  } else {
    FILE *f = fopen(path, "wb");
    if (!f) { printf("fopen %s: %s\n", path, strerror(errno)); free(buf); return; }
    for (int k = 0; k < n; k++) {
      for (int i = 0; i < CHUNK / 4; i++) buf[i] = (uint32_t)(k * (CHUNK / 4) + i) * 2654435761u;
      if (fwrite(buf, 1, CHUNK, f) != CHUNK) { printf("fwrite: %s\n", strerror(errno)); break; }
    }
    fflush(f);
    fsync(fileno(f));
    fclose(f);
    t1 = esp_timer_get_time();
    f = fopen(path, "rb");
    if (f) {
      for (int k = 0; k < n; k++) {
        if (fread(buf, 1, CHUNK, f) != CHUNK) { bad = -1; break; }
        for (int i = 0; i < CHUNK / 4; i++)
          if (buf[i] != (uint32_t)(k * (CHUNK / 4) + i) * 2654435761u) bad++;
      }
      fclose(f);
    }
    t2 = esp_timer_get_time();
  }
  unlink(path);
  double bytes = (double)n * CHUNK;
  printf("#SDBENCH {\"mount\":\"%s\",\"raw\":%d,\"bytes\":%.0f,\"write_kbs\":%.0f,\"read_kbs\":%.0f,\"bad\":%d}\n", mounted, raw, bytes,
         bytes / 1024 / ((t1 - t0) / 1e6), bytes / 1024 / ((t2 - t1) / 1e6), bad);
  free(buf);
}

static int gbrv_path(const char *rel, char *out, size_t n);
static int file_crc(const char *full, uint32_t *n, uint32_t *crc);
static volatile int save_fail; /* `sd savefail N`: the next N save writes fail (testing the retry) */

void sd_command(int argc, char **argv) {
  const char *op = argc > 1 ? argv[1] : "info";
  if (!strcmp(op, "cd")) {
    gpio_config_t io = {.pin_bit_mask = 1ull << PC_CD, .mode = GPIO_MODE_INPUT, .pull_up_en = 1};
    gpio_config(&io);
    printf("pc slot card-detect GPIO%d = %d (pull-up on)\n", PC_CD, gpio_get_level(PC_CD));
  } else if (!strcmp(op, "ldo") && argc > 2) {
    if (!strcmp(argv[2], "on") && !ldo4) {
      esp_ldo_channel_config_t c = {.chan_id = 4, .voltage_mv = 3300};
      esp_err_t err = esp_ldo_acquire_channel(&c, &ldo4);
      printf("LDO channel 4 at 3300 mV: %s\n", esp_err_to_name(err));
    } else if (!strcmp(argv[2], "off") && ldo4) {
      esp_ldo_release_channel(ldo4);
      ldo4 = NULL;
      puts("LDO channel 4 released");
    }
  } else if (!strcmp(op, "mount") && argc > 2) {
    if (card) umount();
    int khz = argc > 3 ? atoi(argv[3]) : 20000;
    int64_t t0 = esp_timer_get_time();
    xSemaphoreTake(card_mx, portMAX_DELAY);
    esp_err_t err = !strcmp(argv[2], "pc") ? mount_pc(khz) : !strcmp(argv[2], "mod") ? mount_mod(khz) : ESP_ERR_INVALID_ARG;
    xSemaphoreGive(card_mx);
    printf("mount %s at up to %d kHz: %s (%.0f ms)\n", argv[2], khz, esp_err_to_name(err),
           (esp_timer_get_time() - t0) / 1000.0);
    if (err == ESP_OK) print_card();
    if (err == ESP_OK && save_h) xTaskNotifyGive(save_h); /* saves kept while there was no card */
  } else if (!strcmp(op, "umount")) {
    umount();
  } else if (!strcmp(op, "ls")) {
    ls(argc > 2 ? argv[2] : (mounted ? mounted : "/"));
  } else if ((!strcmp(op, "rm") || !strcmp(op, "crc")) && argc > 2) {
    char full[264];
    if (!gbrv_path(argv[2], full, sizeof full)) { puts("#SDCRC {\"error\":\"no card, or not a path under gbrv/\"}"); return; }
    if (op[0] == 'r') { /* a file, or an empty directory */
      printf("rm %s: %s\n", full, unlink(full) && rmdir(full) ? strerror(errno) : "ok");
      return;
    }
    uint32_t n = 0, crc = 0;
    if (file_crc(full, &n, &crc)) printf("#SDCRC {\"path\":\"%s\",\"error\":\"%s\"}\n", argv[2], strerror(errno));
    else printf("#SDCRC {\"path\":\"%s\",\"bytes\":%" PRIu32 ",\"crc\":\"%08" PRIx32 "\"}\n", argv[2], n, crc);
  } else if (!strcmp(op, "savefail") && argc > 2) {
    save_fail = atoi(argv[2]);
    printf("the next %d save writes fail\n", save_fail);
  } else if (!strcmp(op, "bench")) {
    bench(argc > 2 ? atoi(argv[2]) : 4, argc > 3 && !strcmp(argv[3], "raw"));
  } else {
    print_card();
  }
}

/* ------------------------------------------------------------------ CRC-32 (zlib's), files, paths */
static uint32_t crc_tab[256];
static void crc_init(void) {
  for (uint32_t i = 0; i < 256; i++) {
    uint32_t c = i;
    for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xedb88320u & (0u - (c & 1)));
    crc_tab[i] = c;
  }
}
/* crc32(0, p, n) is zlib.crc32(p); crc32(prev, ...) continues prev */
static uint32_t crc32(uint32_t c, const uint8_t *p, size_t n) {
  c = ~c;
  while (n--) c = crc_tab[(c ^ *p++) & 0xff] ^ (c >> 8);
  return ~c;
}

/* REL, a plain relative path, to <mount>/gbrv/REL; 0 without a card or for an absolute path or one with ".." */
static int gbrv_path(const char *rel, char *out, size_t n) {
  if (!card || !rel || !*rel || rel[0] == '/' || strstr(rel, "..") || strchr(rel, '\\')) return 0;
  return snprintf(out, n, "%s/gbrv/%s", mounted, rel) < (int)n;
}

static void mkdirs(const char *full) { /* every parent directory of FULL */
  char p[264];
  snprintf(p, sizeof p, "%s", full);
  for (char *q = p + 1; *q; q++)
    if (*q == '/') { *q = 0; mkdir(p, 0777); *q = '/'; }
}

/* an internal, DMA-capable buffer: whole-cluster writes and reads then go to the card in multi-block transfers;
 * from PSRAM or unaligned memory the driver bounces each 512-byte sector on its own */
static uint8_t *bounce(uint32_t *size) {
  for (uint32_t z = 32 * 1024; z >= 4096; z /= 2) {
    uint8_t *b = heap_caps_malloc(z, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    if (b) { *size = z; return b; }
  }
  return NULL;
}

static int file_crc(const char *full, uint32_t *n, uint32_t *crc) {
  uint32_t z;
  uint8_t *b = bounce(&z);
  int fd = b ? open(full, O_RDONLY) : -1;
  if (fd < 0) { free(b); return -1; }
  int r;
  *n = 0;
  *crc = 0;
  while ((r = read(fd, b, z)) > 0) { *crc = crc32(*crc, b, (size_t)r); *n += (uint32_t)r; }
  close(fd);
  free(b);
  return r < 0 ? -1 : 0;
}

/* write DATA (N bytes, any memory) to FULL.new, replace FULL by it, read FULL back and check its CRC. 0 on success,
 * else -1 and *why. ms[0], ms[1]: the milliseconds writing and verifying */
static int write_file(const char *full, const uint8_t *data, uint32_t n, const char **why, double ms[2]) {
  uint32_t z;
  uint8_t *b = bounce(&z);
  if (!b) { *why = "no internal buffer"; return -1; }
  char tmp[272];
  snprintf(tmp, sizeof tmp, "%s.new", full);
  mkdirs(full);
  int64_t t0 = esp_timer_get_time();
  int fd = open(tmp, O_WRONLY | O_CREAT | O_TRUNC, 0666), rc = -1;
  if (fd < 0) { *why = "open"; goto out; }
  for (uint32_t off = 0; off < n;) {
    uint32_t k = n - off < z ? n - off : z;
    memcpy(b, data + off, k);
    if (write(fd, b, k) != (int)k) { close(fd); *why = "write"; goto out; }
    off += k;
  }
  fsync(fd);
  close(fd);
  unlink(full); /* FAT's rename does not replace a file */
  if (rename(tmp, full)) { *why = "rename"; goto out; }
  int64_t t1 = esp_timer_get_time();
  uint32_t got = 0, crc = 0;
  free(b);
  b = NULL;
  if (file_crc(full, &got, &crc) || got != n || crc != crc32(0, data, n)) { *why = "verify"; goto out; }
  ms[0] = (t1 - t0) / 1000.0;
  ms[1] = (esp_timer_get_time() - t1) / 1000.0;
  rc = 0;
out:
  free(b);
  return rc;
}

/* ------------------------------------------------------------------ recv: uploads from the host */
/* recv REL SIZE CRC [BAUD]: the host sends SIZE bytes in blocks of RECV_BLOCK, each followed by its CRC-32 (4 bytes,
 * little-endian); the board answers "#A k" (block k taken) or "#N k" (send it again). The console runs at BAUD for
 * the blocks only: "#RECV ready" goes out at 115,200, the last "#A" at BAUD, and the result at 115,200 again, so a
 * host that dies in the middle leaves the console at 115,200 after the read timeouts. The file collects in PSRAM, its
 * CRC is checked, and only then is it written to the card (write_file). tools/gbrv.py put is the host side. */
#define RECV_BLOCK 4096
#define RECV_MAX (16u << 20)

static void uart_say(const char *fmt, uint32_t v) {
  char m[32];
  int n = snprintf(m, sizeof m, fmt, v);
  uart_write_bytes(UART_NUM_0, m, (size_t)n);
}

static void recv_file(int argc, char **argv) {
  char full[264];
  if (argc < 4 || !gbrv_path(argv[1], full, sizeof full)) {
    puts("#RECV {\"error\":\"usage: recv REL SIZE CRCHEX [BAUD]; REL under gbrv/ on a mounted card\"}");
    return;
  }
  uint32_t size = (uint32_t)strtoul(argv[2], NULL, 10), want = (uint32_t)strtoul(argv[3], NULL, 16);
  uint32_t baud = argc > 4 ? (uint32_t)strtoul(argv[4], NULL, 10) : 115200;
  uint8_t *data = size && size <= RECV_MAX ? heap_caps_malloc(size, MALLOC_CAP_SPIRAM) : NULL;
  uint8_t *blk = heap_caps_malloc(RECV_BLOCK + 4, MALLOC_CAP_INTERNAL);
  if (!data || !blk || baud < 9600 || baud > 6000000) {
    printf("#RECV {\"error\":\"size %" PRIu32 " or baud %" PRIu32 " not possible\"}\n", size, baud);
    free(data);
    free(blk);
    return;
  }
  printf("#RECV ready %" PRIu32 "\n", baud);
  fflush(stdout);
  uart_wait_tx_done(UART_NUM_0, pdMS_TO_TICKS(500));
  if (baud != 115200) uart_set_baudrate(UART_NUM_0, baud);
  uint32_t off = 0, k = 0, naks = 0, fails = 0, short_blocks = 0;
  int64_t t0 = esp_timer_get_time();
  while (off < size) {
    uint32_t len = size - off < RECV_BLOCK ? size - off : RECV_BLOCK, c = 0;
    /* twice the block's time on the wire and 100 ms: a block that lost bytes costs 0.1 s at 6 Mbaud, not seconds */
    uint32_t wait_ms = 100 + 2 * (uint32_t)((uint64_t)(len + 4) * 10 * 1000 / baud);
    int got = uart_read_bytes(UART_NUM_0, blk, len + 4, pdMS_TO_TICKS(wait_ms));
    if (got == (int)len + 4) memcpy(&c, blk + len, 4);
    if (got == (int)len + 4 && c == crc32(0, blk, len)) {
      memcpy(data + off, blk, len);
      off += len;
      uart_say("#A %" PRIu32 "\n", k++);
      fails = 0;
    } else {
      naks++;
      if (got != (int)len + 4) short_blocks++;
      if (++fails > 8) break;
      vTaskDelay(pdMS_TO_TICKS(30)); /* let the rest of a broken block arrive, then drop it */
      uart_flush_input(UART_NUM_0);
      uart_say("#N %" PRIu32 "\n", k);
    }
  }
  int64_t t1 = esp_timer_get_time();
  uart_wait_tx_done(UART_NUM_0, pdMS_TO_TICKS(500));
  if (baud != 115200) {
    vTaskDelay(pdMS_TO_TICKS(30));
    uart_set_baudrate(UART_NUM_0, 115200);
    vTaskDelay(pdMS_TO_TICKS(30));
    uart_flush_input(UART_NUM_0);
  }
  free(blk);
  uint32_t crc = off == size ? crc32(0, data, size) : 0;
  const char *why = off < size ? "transfer" : crc != want ? "crc" : NULL;
  double ms[2] = {0, 0};
  if (!why) write_file(full, data, size, &why, ms);
  if (why)
    printf("#RECV {\"path\":\"%s\",\"error\":\"%s\",\"at\":%" PRIu32 ",\"naks\":%" PRIu32 "}\n", argv[1], why, off, naks);
  else
    printf("#RECV {\"path\":\"%s\",\"bytes\":%" PRIu32 ",\"crc\":\"%08" PRIx32 "\",\"baud\":%" PRIu32 ",\"naks\":%" PRIu32
           ",\"short\":%" PRIu32 ",\"uart_kbs\":%.0f,\"sd_write_ms\":%.0f,\"sd_verify_ms\":%.0f}\n", argv[1], size, crc,
           baud, naks, short_blocks,
           size / 1.024 / ((t1 - t0) / 1000.0), ms[0], ms[1]);
  free(data);
}

/* ------------------------------------------------------------------ battery saves */
/* One slot: the newest snapshot posted and not yet on a card (pend_full), or being written. While a save is busy
 * (pending, being written, or kept after a failure) the slot belongs to its game, pend_crc: a post of another game
 * waits, so that one game's unwritten save never replaces another's. */
static SemaphoreHandle_t save_mx;
static uint8_t *save_pend; /* PSRAM: the newest contents posted, not yet taken by the writer */
static uint32_t pend_crc, pend_n;
static char pend_title[48];
static volatile int pend_full;

static void save_dir(uint32_t crc, char *out, size_t n) { snprintf(out, n, "%s/gbrv/%08" PRIx32, mounted, crc); }

static void save_writer(void *arg) {
  uint8_t *buf = heap_caps_malloc(0x8000, MALLOC_CAP_SPIRAM);
  for (;;) {
    /* a post or a mount; after a failed write, also 30 s */
    ulTaskNotifyTake(pdTRUE, save_retry ? pdMS_TO_TICKS(30000) : portMAX_DELAY);
    save_retry = 0;
    for (;;) {
      xSemaphoreTake(card_mx, portMAX_DELAY); /* held to the end of the write: no unmount, no load in between */
      if (!card) { xSemaphoreGive(card_mx); break; } /* the snapshot stays pending until a card is mounted */
      xSemaphoreTake(save_mx, portMAX_DELAY);
      if (!pend_full) { save_busy = 0; xSemaphoreGive(save_mx); xSemaphoreGive(card_mx); break; }
      uint32_t crc = pend_crc, n = pend_n;
      char title[48], dir[64], full[96];
      memcpy(title, pend_title, sizeof title);
      memcpy(buf, save_pend, n);
      pend_full = 0;
      xSemaphoreGive(save_mx);
      save_dir(crc, dir, sizeof dir);
      snprintf(full, sizeof full, "%s/game.txt", dir);
      struct stat st;
      if (stat(full, &st)) { /* the first save of this ROM: say which game the directory is */
        mkdirs(full);
        FILE *f = fopen(full, "w");
        if (f) { fprintf(f, "%s\nrom crc32 %08" PRIx32 "\n", title, crc); fclose(f); }
      }
      snprintf(full, sizeof full, "%s/save.sav", dir);
      const char *why = NULL;
      double ms[2] = {0, 0};
      int rc;
      if (save_fail > 0) { save_fail--; why = "injected (sd savefail)"; rc = -1; }
      else rc = write_file(full, buf, n, &why, ms);
      int kept = 0;
      if (rc) { /* not on the card: pending again, unless the game has posted newer contents meanwhile */
        xSemaphoreTake(save_mx, portMAX_DELAY);
        if (!pend_full) {
          memcpy(save_pend, buf, n);
          pend_n = n;
          snprintf(pend_title, sizeof pend_title, "%s", title);
          pend_full = 1;
          save_retry = kept = 1;
        }
        xSemaphoreGive(save_mx);
      }
      xSemaphoreGive(card_mx);
      printf("#SAVE {\"ev\":\"write\",\"crc32\":\"%08" PRIx32 "\",\"bytes\":%" PRIu32 ",\"ms\":%.0f,\"error\":\"%s\"%s}\n",
             crc, n, ms[0] + ms[1], why ? why : "", kept ? ",\"kept\":1" : "");
      if (kept) break; /* again in 30 s, or at the next post or mount */
    }
  }
}

int sd_save_post(uint32_t rom_crc, const char *title, const uint8_t *eram, uint32_t n, int wait_ms) {
  if (!card || !save_mx || !save_pend || n > 0x8000) return 0;
  int64_t until = esp_timer_get_time() + (int64_t)wait_ms * 1000;
  for (;;) {
    if (xSemaphoreTake(save_mx, 0) == pdTRUE) { /* the writer holds it only to copy the buffer in or out */
      if (!save_busy || pend_crc == rom_crc) {  /* never replace another game's unwritten save */
        memcpy(save_pend, eram, n);
        pend_crc = rom_crc;
        pend_n = n;
        snprintf(pend_title, sizeof pend_title, "%s", title ? title : "");
        pend_full = save_busy = 1;
        xSemaphoreGive(save_mx);
        xTaskNotifyGive(save_h);
        return 1;
      }
      xSemaphoreGive(save_mx);
    }
    if (esp_timer_get_time() >= until) return 0;
    vTaskDelay(pdMS_TO_TICKS(2));
  }
}

/* this game's newest save: its snapshot still pending (posted, or kept after a failed write), else the card's file.
 * card_mx first: a write in flight finishes before, and no unmount happens during, the read */
int sd_save_load(uint32_t rom_crc, uint8_t *eram, uint32_t n) {
  if (!card_mx || !save_mx) return -1;
  xSemaphoreTake(card_mx, portMAX_DELAY);
  int got = -1;
  const char *from = "card";
  xSemaphoreTake(save_mx, portMAX_DELAY);
  if (pend_full && pend_crc == rom_crc) {
    got = (int)(pend_n < n ? pend_n : n);
    memcpy(eram, save_pend, (size_t)got);
    from = "pending";
  }
  xSemaphoreGive(save_mx);
  if (got < 0 && card) {
    char dir[64], full[96];
    save_dir(rom_crc, dir, sizeof dir);
    snprintf(full, sizeof full, "%s/save.sav", dir);
    int fd = open(full, O_RDONLY);
    if (fd < 0) { /* a write that stopped between its unlink and its rename leaves save.sav.new */
      snprintf(full, sizeof full, "%s/save.sav.new", dir);
      fd = open(full, O_RDONLY);
    }
    got = fd < 0 ? -1 : read(fd, eram, n);
    if (fd >= 0) close(fd);
  }
  xSemaphoreGive(card_mx);
  printf("#SAVE {\"ev\":\"load\",\"crc32\":\"%08" PRIx32 "\",\"bytes\":%d,\"from\":\"%s\"}\n", rom_crc, got, from);
  return got;
}

/* ------------------------------------------------------------------ boot, console */
void sd_init(void) {
  crc_init();
  card_mx = xSemaphoreCreateMutex();
  esp_ldo_channel_config_t c = {.chan_id = 4, .voltage_mv = 3300}; /* GPIO46-48's I/O supply (diary Step 1) */
  if (!ldo4 && esp_ldo_acquire_channel(&c, &ldo4) != ESP_OK) ldo4 = NULL;
  vTaskDelay(pdMS_TO_TICKS(5));
  int64_t t0 = esp_timer_get_time();
  esp_err_t err = mount_pc(20000);
  printf("sd: mount pc: %s (%.0f ms)\n", esp_err_to_name(err), (esp_timer_get_time() - t0) / 1000.0);
  if (err == ESP_OK) print_card();
  save_mx = xSemaphoreCreateMutex();
  save_pend = heap_caps_malloc(0x8000, MALLOC_CAP_SPIRAM);
  xTaskCreatePinnedToCore(save_writer, "sdsave", 6144, NULL, 2, &save_h, 0);
}

int sd_console_line(const char *line) {
  int sd = !strncmp(line, "sd", 2) && (line[2] == 0 || line[2] == ' ' || line[2] == '\t');
  if (!sd && strncmp(line, "recv ", 5)) return 0;
  char buf[256], *argv[8];
  int argc = 0;
  snprintf(buf, sizeof buf, "%s", line);
  for (char *t = strtok(buf, " \t"); t && argc < 8; t = strtok(NULL, " \t")) argv[argc++] = t;
  if (sd) sd_command(argc, argv);
  else recv_file(argc, argv);
  printf("#OK %s\n", argv[0]);
  fflush(stdout);
  return 1;
}
