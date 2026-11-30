"""Run PP-OCRv6 on controlled video-like frames, with traceable cue truth."""
import argparse, hashlib, json, itertools, os, subprocess, time
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

W,H=1000,200
STEP=250
OUT=Path(__file__).resolve().parent
F=Path(os.getenv('WINDIR','C:/Windows'))/'Fonts' if os.name=='nt' else Path('/usr/share/fonts/truetype/dejavu')
def font(size,style):
    return ImageFont.truetype(str(F/({'sub':'arialbd.ttf','sign':'arial.ttf','hud':'consola.ttf'} if os.name=='nt' else {'sub':'DejaVuSans-Bold.ttf','sign':'DejaVuSans.ttf','hud':'DejaVuSansMono.ttf'})[style]),size)
text_font={s:font(n,s) for s,n in [('sub',28),('sign',25),('hud',23)]}

def make():
    scenes={}
    def add(sid,frames,sub,n,sign=None,sub_y=115,sub_x=500,st='sign',sign_y=35,sign_x=780):
        entries=scenes.setdefault(sid,[])
        start=len(entries)
        for t in range(n):
            content=sign(t) if callable(sign) else sign
            sx=sign_x(t) if callable(sign_x) else sign_x
            entries.append(dict(t_ms=len(entries)*STEP, cue=frames, lines=sub, subY=sub_y, subX=sub_x,
                                scene=content, sceneXY=(sx,sign_y), role=st, segment=frames if sub else f'{sid}-{start}'))
    a=add
    # Each new shot starts a fresh Core-independent band tracker. Within a shot,
    # signs, cuts, blank intervals and returning subtitles are continuous.
    a('wide','wide-1',['Meet me by the docks.'],8,'WAREHOUSE 17')
    a('wide','wide-2',['I can go.'],4,'WAREHOUSE 17')
    a('wide','wide-3',['No.'],3,'WAREHOUSE 17')
    a('wide',None,[],8,'WAREHOUSE 17')
    a('wide','wide-4',['Wait in room 12.'],6,'WAREHOUSE 17')
    a('wide','wide-5',['That is not our train.','We should wait.'],8,'WAREHOUSE 17')
    a('wide','wide-6',['Go!'],3,'WAREHOUSE 17')
    a('wide',None,[],4)
    a('moving',None,[],4)
    a('moving',None,[],12,'PARKING EXIT',sign_x=lambda t:180+53*t)
    a('moving','moving-1',['Is this the way?'],6,'PARKING EXIT',sign_x=lambda t:300+76*t)
    a('moving','moving-2',['Yes.'],3,'PARKING EXIT',sign_x=lambda t:280+78*t)
    a('moving','moving-3',['The elevator is broken.'],8)
    a('moving','moving-4',['Wait outside.'],6,'NORTH PIER',sign_y=153)
    a('moving',None,[],4)
    a('hud','hud-1',['The next train is early.'],10,lambda t:f'ROUND {1+t//4}',st='hud')
    a('hud',None,[],12,lambda t:f'ROUND {3+t//4}',st='hud')
    a('hud','hud-2',['Stop!'],3,lambda t:f'ROUND {6+t//4}',st='hud')
    a('hud','hud-3',['12 minutes left.'],12,lambda t:f'ROUND {7+t//4}',st='hud')
    a('hud',None,[],5)
    a('same_row','same-1',['Stay here.'],8)
    a('same_row','same-2',['We will come back.'],8,'EXIT',sign_x=800,sign_y=115)
    a('same_row',None,[],12,'EXIT',sign_x=800,sign_y=115)
    a('same_row','same-3',['Please follow me.'],8,'EXIT',sign_x=810,sign_y=115)
    a('same_row','same-4',['Wait!'],4)
    a('centered_sign',None,[],14,'AUTHORIZED CREW ONLY',sign_x=500,sign_y=115)
    a('centered_sign','centered-1',['Come inside.'],5)
    a('centered_sign',None,[],4)
    a('centered_sign','centered-2',['Go now.'],3)
    a('relocated','relocated-1',['We are ready.'],7)
    a('relocated','relocated-2',['No.'],3,sub_x=140,sub_y=50)
    a('relocated','relocated-3',['Where are you going?'],6,sub_x=445,sub_y=56)
    a('relocated','relocated-4',['I can explain.','That was not the plan.'],7)
    a('relocated','relocated-5',['Never mind.'],5,'SCORE 15',sub_x=220,sign_y=35)
    a('relocated','relocated-6',['Hello?'],1,sub_x=220)
    a('relocated',None,[],4)
    # Active one-line dialogue and a nearby lower third that looks like a legitimate second line.
    a('lower_third','low-1',['I can go.'],4,'LENA PARK',sign_x=500,sign_y=154)
    a('lower_third','low-2',['We should go now.'],6,'LENA PARK',sign_x=500,sign_y=154)
    a('lower_third','low-3',['What do you think?'],5)
    a('lower_third',None,[],6,'MARCUS LEE',sign_x=500,sign_y=154)
    return scenes

def render(frame, seed):
    k=frame['t_ms']//STEP
    img=Image.new('RGB',(W,H),(31+seed%4*8,42,51)); d=ImageDraw.Draw(img)
    # Vary the background between samples and keep all glyphs authored/known.
    for j in range(9):
        x=(j*141+k*9+seed*47)%1400-200
        d.rectangle((x,0,x+105,H),fill=(31+j*3,36+j*2,47+j*5))
        d.line((x-70,0,x+40,H),fill=(72,90,99),width=2)
    if frame['scene']:
        x,y=frame['sceneXY']; s=frame['scene']; f=text_font[frame['role']]
        bbox=d.textbbox((x,y),s,font=f,anchor='mm')
        d.rounded_rectangle((bbox[0]-9,bbox[1]-5,bbox[2]+9,bbox[3]+5),radius=5,fill=(33,56,47))
        d.text((x,y),s,font=f,anchor='mm',fill=(218,228,198))
    for i,s in enumerate(reversed(frame['lines'])):
        x,y=frame['subX'],frame['subY']-i*38
        d.text((x,y),s,font=text_font['sub'],anchor='mm',fill=(250,250,248),stroke_width=2,stroke_fill=(7,7,7))
    return img

def session(exe):
    p=subprocess.Popen([str(exe)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    n=itertools.count(1)
    def req(method, params={}, payload=b''):
        idx=next(n)
        b=(json.dumps(dict(id=idx,api=1,method=method,params=params,payloadBytes=len(payload)))+'\n').encode()
        p.stdin.write(b)
        if payload:p.stdin.write(payload)
        p.stdin.flush()
        while True:
            line=p.stdout.readline()
            if not line: raise RuntimeError(f'Core closed: {p.poll()}')
            resp=json.loads(line)
            if resp.get('id')==idx and 'event' not in resp:
                if 'error' in resp: raise RuntimeError(resp['error'])
                return resp['result']
    return p,req

def main():
    ap=argparse.ArgumentParser(); ap.add_argument('--exe',type=Path); ap.add_argument('--preview-only',action='store_true'); a=ap.parse_args()
    scenes=make()
    if a.preview_only:
        for j,(s,frames) in enumerate(scenes.items()):
            render(max(frames,key=lambda f:len(f['lines'])+bool(f['scene'])),j).save(OUT/f'preview-{s}.png')
        return
    if not a.exe or not a.exe.is_file():
        ap.error("--exe must point to the Meowcal Core executable unless using --preview-only")
    exe=a.exe.resolve()
    digest=hashlib.sha256(exe.read_bytes()).hexdigest()
    print(f"Core SHA-256: {digest}", flush=True)
    p,req=session(exe)
    out=OUT/'observed.jsonl'
    try:
        req('hello',dict(client='sub1',profile='development',expectedVersion='0.2.2',forceCpu=True,storageRoot=str(OUT/'isolated-core'),legacyRoots=[]))
        print(req('ocrInitialize',dict(engine='ppOcrV6',maxThreads=2)),flush=True)
        with out.open('w',encoding='utf-8') as fp:
            for j,(s,frames) in enumerate(scenes.items()):
                for f in frames:
                    img=render(f,j)
                    views={'wide':(img,0,0),'tight':(img.crop((160,57,840,151)),160,57)}
                    obs={}
                    for view,(im,x,y) in views.items():
                        w,h=im.size
                        bytes=im.convert('RGBA').tobytes('raw','BGRA')
                        t=time.perf_counter()
                        result=req('ocrRecognizeBgra',dict(engine='ppOcrV6',maxThreads=2,width=w,height=h,stride=w*4,timeoutMs=12000),bytes)
                        obs[view]=dict(x=x,y=y,w=w,h=h,ms=round(1000*(time.perf_counter()-t),1),result=result)
                    fp.write(json.dumps(dict(scene_id=s,**f,obs=obs),ensure_ascii=True)+'\n')
                fp.flush(); print(s,len(frames),flush=True)
        req('shutdown')
    finally:
        p.terminate(); p.wait()
    print(out,flush=True)
if __name__=='__main__':main()

