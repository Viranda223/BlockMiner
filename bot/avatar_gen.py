def cube(cx,cy,e,top,left,right,edge=None,bevel=True):
    P=lambda x,y,z:(cx+(x-y)*0.866*e, cy+(x+y)*0.5*e - z*e)
    f=lambda pts:' '.join('%.1f,%.1f'%p for p in pts)
    s=[]
    s.append('<polygon points="%s" fill="%s"/>'%(f([P(0,0,1),P(1,0,1),P(1,1,1),P(0,1,1)]),top))
    s.append('<polygon points="%s" fill="%s"/>'%(f([P(1,0,1),P(1,1,1),P(1,1,0),P(1,0,0)]),right))
    s.append('<polygon points="%s" fill="%s"/>'%(f([P(0,1,1),P(1,1,1),P(1,1,0),P(0,1,0)]),left))
    if bevel:
        k=0.14
        s.append('<polygon points="%s" fill="#fff" opacity=".18"/>'%f([P(k,k,1),P(1-k,k,1),P(1-k,1-k,1),P(k,1-k,1)]))
        s.append('<polyline points="%s" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="%.1f" stroke-linejoin="round"/>'%(f([P(0,1,1),P(0,0,1),P(1,0,1)]),max(1.5,e*0.025)))
        s.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="#fff" stroke-opacity=".35" stroke-width="%.1f"/>'%(*P(1,1,1),*P(1,1,0),max(1.2,e*0.02)))
    return ''.join(s)
big=cube(292,335,172,'url(#tp)','url(#lf)','url(#rt)')
# big cube vertical extent: top y = 300-190 = 110 ... bottom = 300+190 = 490 ; centered ~300
flying=[
 cube(436,238,52,'#8ff5d3','#2ee6a6','#14966b'),
 cube(494,172,36,'#ffc06b','#f7931a','#b85f04'),
 cube(392,158,27,'#a9c2ff','#5b8cff','#2f55c4'),
]
sparks=''.join('<path d="M{x} {a} Q{x} {y} {b} {y} Q{x} {y} {x} {c} Q{x} {y} {d} {y} Q{x} {y} {x} {a}Z" fill="#ffe2b0" opacity="{o}"/>'.format(x=x,y=y,a=y-r,b=x+r,c=y+r,d=x-r,o=o) for x,y,r,o in [(548,250,13,.9),(330,128,9,.8),(150,215,8,.6),(520,420,7,.55)])
svg='''<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640">
<defs>
<radialGradient id="bg" cx="50%%" cy="42%%" r="70%%"><stop offset="0" stop-color="#4f2f0c"/><stop offset=".5" stop-color="#1d1810"/><stop offset="1" stop-color="#0e1016"/></radialGradient>
<radialGradient id="glow" cx="50%%" cy="50%%" r="50%%"><stop offset="0" stop-color="#f7931a" stop-opacity=".6"/><stop offset="1" stop-color="#f7931a" stop-opacity="0"/></radialGradient>
<linearGradient id="tp" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd38a"/><stop offset="1" stop-color="#ffab3d"/></linearGradient>
<linearGradient id="lf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9d22"/><stop offset="1" stop-color="#d9760a"/></linearGradient>
<linearGradient id="rt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c86a05"/><stop offset="1" stop-color="#8a4502"/></linearGradient>
<filter id="sh" x="-30%%" y="-30%%" width="160%%" height="160%%"><feDropShadow dx="0" dy="20" stdDeviation="18" flood-color="#000" flood-opacity=".6"/></filter>
<filter id="gl" x="-50%%" y="-50%%" width="200%%" height="200%%"><feDropShadow dx="0" dy="0" stdDeviation="10" flood-color="#ffb347" flood-opacity=".7"/></filter>
</defs>
<rect width="640" height="640" fill="url(#bg)"/>
<circle cx="320" cy="320" r="270" fill="url(#glow)"/>
%s
<g filter="url(#sh)">%s</g>
<g filter="url(#gl)">%s</g>
</svg>'''%(sparks,big,''.join(flying))
open('avatar.svg','w').write(svg)
