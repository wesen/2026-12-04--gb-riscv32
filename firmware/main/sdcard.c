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
 * All of this runs on the console task (core 0); the emulator on core 1 never waits on it.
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
#include "driver/sdmmc_host.h"
#include "driver/sdspi_host.h"
#include "esp_heap_caps.h"
#include "esp_ldo_regulator.h"
#include "esp_timer.h"
#include "esp_vfs_fat.h"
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

static void umount(void) {
  if (!card) return;
  esp_vfs_fat_sdcard_unmount(mounted, card);
  card = NULL;
  printf("unmounted %s\n", mounted);
  mounted = NULL;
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
    esp_err_t err = !strcmp(argv[2], "pc") ? mount_pc(khz) : !strcmp(argv[2], "mod") ? mount_mod(khz) : ESP_ERR_INVALID_ARG;
    printf("mount %s at up to %d kHz: %s (%.0f ms)\n", argv[2], khz, esp_err_to_name(err),
           (esp_timer_get_time() - t0) / 1000.0);
    if (err == ESP_OK) print_card();
  } else if (!strcmp(op, "umount")) {
    umount();
  } else if (!strcmp(op, "ls")) {
    ls(argc > 2 ? argv[2] : (mounted ? mounted : "/"));
  } else if (!strcmp(op, "bench")) {
    bench(argc > 2 ? atoi(argv[2]) : 4, argc > 3 && !strcmp(argv[3], "raw"));
  } else {
    print_card();
  }
}
