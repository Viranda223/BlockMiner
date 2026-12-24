# Баннер 640x360 для «Что умеет этот бот?» и приветствия. Запуск: python3 banner_gen.py && rsvg-convert banner.svg -o banner.png
import importlib.util,sys
def cube(cx,cy,e,top,left,right):
    P=lambda x,y,z:(cx+(x-y)*0.866*e, cy+(x+y)*0.5*e - z*e)
    f=lambda pts:' '.join('%.1f,%.1f'%p for p in pts)
    k=0.14
    return ''.join([
     '<polygon points="%s" fill="%s"/>'%(f([P(0,0,1),P(1,0,1),P(1,1,1),P(0,1,1)]),top),
     '<polygon points="%s" fill="%s"/>'%(f([P(1,0,1),P(1,1,1),P(1,1,0),P(1,0,0)]),right),
     '<polygon points="%s" fill="%s"/>'%(f([P(0,1,1),P(1,1,1),P(1,1,0),P(0,1,0)]),left),
     '<polygon points="%s" fill="#fff" opacity=".18"/>'%f([P(k,k,1),P(1-k,k,1),P(1-k,1-k,1),P(k,1-k,1)]),
     '<polyline points="%s" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="%.1f" stroke-linejoin="round"/>'%(f([P(0,1,1),P(0,0,1),P(1,0,1)]),max(1.5,e*.025))])
art=cube(150,200,105,'url(#tp)','url(#lf)','url(#rt)')+'<g filter="url(#gl)">'+cube(238,124,34,'#8ff5d3','#2ee6a6','#14966b')+cube(276,78,23,'#ffc06b','#f7931a','#b85f04')+cube(205,70,17,'#a9c2ff','#5b8cff','#2f55c4')+'</g>'
svg='''<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
<defs>
<radialGradient id="bg" cx="25%" cy="45%" r="80%"><stop offset="0" stop-color="#4f2f0c"/><stop offset=".5" stop-color="#1d1810"/><stop offset="1" stop-color="#0e1016"/></radialGradient>
<linearGradient id="tp" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd38a"/><stop offset="1" stop-color="#ffab3d"/></linearGradient>
<linearGradient id="lf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9d22"/><stop offset="1" stop-color="#d9760a"/></linearGradient>
<linearGradient id="rt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c86a05"/><stop offset="1" stop-color="#8a4502"/></linearGradient>
<filter id="sh" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="14" stdDeviation="12" flood-color="#000" flood-opacity=".6"/></filter>
<filter id="gl" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="0" stdDeviation="7" flood-color="#ffb347" flood-opacity=".7"/></filter>
</defs>
<rect width="640" height="360" fill="url(#bg)"/>
<g filter="url(#sh)">ART</g>
<text x="330" y="150" font-family="Archivo Black" font-size="50" fill="#ffffff">Block</text>
<text x="330" y="204" font-family="Archivo Black" font-size="50" fill="#f7931a">Miner</text>
<text x="332" y="248" font-family="Fira Sans" font-weight="500" font-size="21" fill="#d9cbb5">Ломай блоки, а не голову</text>
<text x="332" y="300" font-family="Fira Sans" font-size="17" fill="#8a91a6">Головоломка в Telegram</text>
</svg>'''.replace('ART',art)
open('banner.svg','w').write(svg)
