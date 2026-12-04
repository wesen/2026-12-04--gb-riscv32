/* The UART0 console: one command per line in, text lines out. Each command's reply ends with "#OK <command>". */
#pragma once
typedef void (*console_handler)(const char *line);
void console_start(console_handler h);
