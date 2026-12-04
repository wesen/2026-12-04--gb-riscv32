import sys,re,collections,subprocess
# cgsum.py FILE FRAMES [incl]: self (or inclusive) cost per function name (callgrind_annotate --auto=no),
# with categories. The one-time gb_crc32 (ROM check at start) is excluded from the per-frame totals.
f,frames=sys.argv[1],int(sys.argv[2]); incl=len(sys.argv)>3 and sys.argv[3]=='incl'
out=subprocess.run(['callgrind_annotate','--auto=no','--inclusive='+('yes' if incl else 'no'),'--threshold=100',f],capture_output=True,text=True).stdout
tot=None; fn=collections.Counter()
for l in out.splitlines():
    m=re.match(r'\s*([\d,]+) \(\s*([\d.]+)%\)\s+(\S.*)$',l)
    if not m: continue
    n=int(m.group(1).replace(',','')); name=re.sub(r' \[.*\]$','',m.group(3))
    if 'PROGRAM TOTALS' in name: tot=n; continue
    fn[name.rpartition(':')[2]]+=n
CAT=[('blocks (compiled)',lambda k: re.match(r'^b[0-9a-f]{2}_[0-9a-f]{4}',k)),
     ('dispatcher gb_run_frame',lambda k: k.startswith('gb_run_frame')),
     ('interpreter',lambda k: k in('interp','gb_interp_run','gb_interp_one','gb_interp_step')),
     ('PPU timing',lambda k: k.startswith('gb_ppu') or k in('stat_update','line_start')),
     ('scheduler (catch_up/reschedule/timer/serial)',lambda k: k in('gb_service_events','gb_catch_up','gb_reschedule','timer_catch_up','timer_next','serial_catch_up','gb_service_interrupt')),
     ('MBC remap (gb_map_rom/map_eram/mbc_write)',lambda k: k in('gb_map_rom','map_eram','mbc_write','map_all')),
     ('bus slow path (gb_read_slow/gb_write_slow/io_*)',lambda k: k in('gb_read_slow','gb_write_slow','io_read','io_write','joypad_read','gb_read8','gb_write8','gb_peek')),
     ('renderer',lambda k: k.startswith('ppu_span') or k.startswith('span_') or k in('ppu_frame_start','line_setup','render_line')),
     ('one-time gb_crc32',lambda k: k=='gb_crc32')]
cats=collections.Counter(); other=collections.Counter()
for k,v in fn.items():
    for c,t in CAT:
        if t(k): cats[c]+=v; break
    else: other[k]+=v
crc=cats['one-time gb_crc32']; per=(tot-crc)
if not incl:
    print(f'total {tot/frames:.0f} x86 Ir/frame; excluding the one-time gb_crc32 {per/frames:.0f}/frame')
    for c,_ in CAT:
        if c.startswith('one-time'): continue
        print(f'  {cats[c]/frames:9.0f}/frame {100*cats[c]/per:6.2f}%  {c}')
    o=sum(other.values()); print(f'  {o/frames:9.0f}/frame {100*o/per:6.2f}%  other: '+', '.join(f'{k} {v/frames:.0f}' for k,v in other.most_common(6)))
    print('  top functions: '+', '.join(f'{k} {v/frames:.0f}' for k,v in fn.most_common(14) if k!='gb_crc32'))
else:
    for k in sys.argv[4:]:
        print(f'  inclusive {k}: {fn[k]/frames:.0f}/frame {100*fn[k]/per:.2f}%')
