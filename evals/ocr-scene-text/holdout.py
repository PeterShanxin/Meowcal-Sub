"""Explicit layout counterexamples, injecting ideal OCR boxes (not image inference)."""
import json, sys
cases=[
 ('side_with_centered_title',['Turn left.'],'Chapter Two',[(110,115),(500,115)]),
 ('side_plus_main_caption',['Turn left.','Go on ahead.'],None,[(820,115),(500,115)]),
 ('two_true_with_large_vertical_gap',['We need help.','Leave now.'],None,[(500,37),(500,115)]),
 ('centered_two_line_ordinary',['We need help.','Leave now.'],None,[(500,77),(500,115)]),
 ('sole_offcenter',['Turn left.'],None,[(110,115)]),
]
for sid,truth,scene,boxes in cases:
    ss=truth+([scene] if scene else [])
    o=dict(x=0,y=0,w=1000,h=200,ms=0,result=dict(lines=ss,boxes=[dict(x=x-90,y=y-15,width=180,height=30) for x,y in boxes]))
    for f in range(8):
        print(json.dumps(dict(scene_id=sid,t_ms=f*250,cue=sid+'-1',lines=truth,scene=scene,obs={'wide':o,'tight':o})))
