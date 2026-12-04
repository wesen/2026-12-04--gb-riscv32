import sys,re,subprocess,os
# cgtable.py VARIANT...: x86 instructions per frame (renderer none, 20,000 frames, gb_crc32 excluded) per game and the
# change from base; also the PPU-timing, MBC and bus-slow-path categories
def load(f):
    out=subprocess.run(['callgrind_annotate','--auto=no','--inclusive=no','--threshold=100',f],capture_output=True,text=True).stdout
    tot=None; fn={}
    for l in out.splitlines():
        m=re.match(r'\s*([\d,]+) \(\s*([\d.]+)%\)\s+(\S.*)$',l)
        if not m: continue
        n=int(m.group(1).replace(',','')); name=re.sub(r' \[.*\]$','',m.group(3))
        if 'PROGRAM TOTALS' in name: tot=n; continue
        k=name.rpartition(':')[2]; fn[k]=fn.get(k,0)+n
    return tot,fn
games=['sml','metroid2','sml2']; F=20000
base={g:load(f'out/cg-base-{g}-none.out') for g in games}
def tot(t): return (t[0]-t[1].get('gb_crc32',0))/F
print('| variant | '+' | '.join(f'{g} x86/frame (change)' for g in games)+' |'); print('|---'*(len(games)+1)+'|')
for v in ['base']+sys.argv[1:]:
    row=[]
    for g in games:
        f=f'out/cg-{v}-{g}-none.out'
        if not os.path.exists(f): row.append('n/a'); continue
        t=load(f); a=tot(t); b=tot(base[g])
        row.append(f'{a:,.0f} ({a-b:+,.0f}, {100*(a-b)/b:+.1f}%)' if v!='base' else f'{a:,.0f}')
    print(f'| {v} | '+' | '.join(row)+' |')
