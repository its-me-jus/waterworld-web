"""Cocos nucifera for the landing cove. Blender 5.2, no add-ons required.
blender --background --factory-startup --python tools/sculpt-palms.py
"""
from math import sin, cos, pi, sqrt, exp, tau
from random import Random
from pathlib import Path

import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
rng = Random(713)
r = rng.uniform
Z = Vector((0, 0, 1))
X = Vector((1, 0, 0))
Y = Vector((0, 1, 0))
C = Vector
H = 6.2


def direction(a):
    return C((cos(a), sin(a), 0))


class Surface:
    def __init__(self):
        self.points, self.colors, self.faces, self.uvs = [], [], [], []

    def v(self, p, c, uv=(0, 0)):
        self.points.append(tuple(p))
        self.colors.append((*c, 1.0))
        self.uvs.append(uv)
        return len(self.points) - 1

    def bridge(self, a, b, closed=True):
        for i in range(len(a) if closed else len(a)-1):
            j = (i+1) % len(a)
            self.faces.append((a[i], a[j], b[j], b[i]))

    def finish(self, name):
        geo = bpy.data.meshes.new(name)
        geo.from_pydata(self.points, [], self.faces)
        geo.update()
        uv = geo.uv_layers.new()
        for i, loop in enumerate(geo.loops):
            uv.data[i].uv = self.uvs[loop.vertex_index]
        for f in geo.polygons:
            f.use_smooth = True
        tint = geo.color_attributes.new(name='Patina', type='BYTE_COLOR', domain='POINT')
        geo.color_attributes.active_color = tint
        for i, c in enumerate(self.colors):
            tint.data[i].color = c
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        shader = mat.node_tree.nodes.get("Principled BSDF")
        attr = mat.node_tree.nodes.new("ShaderNodeVertexColor")
        attr.layer_name = 'Patina'
        mat.node_tree.links.new(attr.outputs["Color"], shader.inputs["Base Color"])
        shader.inputs["Roughness"].default_value = .81
        geo.materials.append(mat)
        bpy.context.collection.objects.link(bpy.data.objects.new(name, geo))
        geo.calc_loop_triangles()
        print(name, len(geo.vertices), "vertices", len(geo.loop_triangles), "triangles")


bark = Surface()
crown = Surface()


def spine(h):
    t = max(0., h/H)
    return C((3.75*(1-(1-t)**1.85), .24*sin(t*tau), h))


# Young leaf scars crowd the crown. The older bole swells near the heel.
# Ring cross-sections follow the bending axis, relief on the lip catches the sun.
prev = []
for i in range(37):
    t = i / 36
    z = (H+.44)*(1-(1-t)**1.15) - .44
    base = .156 + .085*(1-t)**2 + .09*exp(-max(0,z)*2.1) + .072*t**10
    age = C((.34, .27, .204)).lerp(C((.175, .15, .068)), t**5)
    for dh, bevel, light in ((-.025, -.007, .49), (.01, .012, 1.18), (.041, .002, .91)):
        h = min(H, z+dh)
        center = spine(h)
        axis = (spine(min(H,h+.07))-spine(h-.07)).normalized()
        a = Y.cross(axis).normalized()
        b = axis.cross(a)
        ring = []
        for j in range(13):
            angle = tau*j/12
            rad = base*(1+.032*sin(5*angle+3*t)+.025*cos(3*angle)) + bevel
            pt = center+(a*cos(angle)+b*sin(angle))*rad + axis*(.013*cos(angle*3+i*.52))
            tone = age*light*(.82+.09*cos(angle*4+t*4)+.1*sin(angle*2+t*7))*r(.88,1.12)
            ring.append(bark.v(pt, tone, (j/12, 1-h*.36)))
        if prev:
            bark.bridge(prev,ring,False)
        prev = ring

# Irregular fan of exposed adventitious roots disappearing into the sand.
for i in range(19):
    theta = tau*(i+r(-.25,.25))/19
    along, side = direction(theta), direction(theta+pi/2)
    length = r(.28,.64)
    prev = []
    for t in (0., .45, 1.):
        center = spine(.19)*(1-t)+along*(.12+t*length)+Z*(-.5*t*t)
        ring = []
        for j in range(5):
            a = -j*tau/5
            offset = side*cos(a)+(Z+along*t)*sin(a)
            ring.append(bark.v(center+offset*(.085-.054*t), C((.12,.073,.035))*r(.65,1.1), (j/5,t*.17)))
        if prev:
            bark.bridge(prev,ring)
        prev = ring


def frond(i, length, theta, start, bend, rise, color, pairs, old=False):
    # Arc length parameterised midrib, with the crown sheaths flaring apart.
    e = direction(theta)
    side = direction(theta+pi/2)
    base = spine(H)+Z*rise
    bend_side = r(-.31,.31)
    def path(t):
        a = start-bend*t
        return base+(e*(sin(start)-sin(a))+Z*(cos(a)-cos(start)))*(length/bend)+side*bend_side*t*t

    stem = C((.4,.29,.065)) if not old else C((.265,.15,.052))
    prev = []
    for j in range(13):
        t = j/12
        p = path(t)
        angle = start-bend*t
        up = Z*cos(angle)-e*sin(angle)
        thickness = .011+.044*(1-t)**2+.08*(1-t)**12
        ring = []
        for k in range(3):
            a = tau*k/3+pi/2
            ring.append(crown.v(p+(side*cos(a)*1.28+up*sin(a))*thickness, stem*(.52+.36*t)*r(.76,1.08)))
        if prev:
            crown.bridge(prev,ring)
        prev = ring

    # Narrow, individually bowed pinnae. Stagger attachment, flutter, sun
    # bleaching and storm tears. Tips point along the rachis at its end.
    roll = r(-.36,.36)
    for sign in (-1,1):
        for j in range(pairs):
            if rng.random() < (.27 if old else .035):
                continue
            t = .114+.86*(j+r(.12,.81))/pairs
            a = start-bend*t
            forward, up = e*cos(a)+Z*sin(a), Z*cos(a)-e*sin(a)
            p = path(t)
            n = (t-.1)/.9
            extent = (.24+.61*sin(n*pi)**.7)*(1-.44*n*n)*r(.88,1.12)*sqrt(length/4)
            torn = rng.random() < (.29 if old else .079)
            if torn:
                extent *= r(.32,.79)
            sweep = .36+.56*n*n+r(-.13,.13)
            tip = (side*sign*(1-.6*n*n)+forward*sweep)*extent
            curl = (roll*sign+.19*sin(i*.25+j*.87)+r(-.13,.18))*extent
            droop = extent*(.94 if old else r(.41,.83))
            width = length/pairs*r(.26,.43)*(1-.25*n)
            # The bent blade catches a highlight on one side and has a sharper,
            # wind-combed taper on the trailing side.
            width_dir = forward+up*(.2+sign*.15+r(-.32,.2))
            col = color*r(.7,1.19)*(.6+.38*t)
            root = col*.61
            mid = p+tip*.49+up*(.115+curl*.45)-Z*(droop*.17)
            end = p+tip+up*curl-Z*droop
            pin = [crown.v(p-width_dir*width*.64,root),
                   crown.v(p+width_dir*width*.64,root),
                   crown.v(mid-width_dir*width,col*1.09),
                   crown.v(mid+width_dir*width,col*.78),
                   crown.v(end,col.lerp(C((.355,.215,.045)),.46 if torn else .13))]
            for tri in ((0,1,2),(1,3,2),(2,3,4)):
                crown.faces.append(tuple(pin[k] for k in (tri if sign==1 else tri[::-1])))


# Golden-angle crown: open, sweeping mature leaves, then compact spears and
# three hanging fronds. Stops short of a symmetric firework silhouette.
for i in range(20):
    az = 2.399963*i+r(-.21,.21)
    if i < 4:
        frond(i,r(2.24,3.16),az,r(1.32,1.53),r(.84,1.23),.13,
              C((.218,.322,.048)),15)
    elif i < 13:
        frond(i,r(3.72,4.64),az,r(.72,1.02),r(1.4,2.03),.05,
              C((r(.072,.152),r(.176,.265),.034)),22)
    elif i < 17:
        frond(i,r(3.11,4.05),az,r(.18,.59),r(1.74,2.03),-.095,
              C((.096,.154,.027)),19)
    else:
        frond(i,r(1.84,2.72),az,r(-.45,-.28),r(1.1,1.71),-.19,
              C((.31,.164,.053)),13,True)

# Fruit ripens in bunches pressed together under the petioles.
for i in range(3):
    heading = i*tau/3+.43
    for j in range(4):
        a = heading+(j-1.5)*.52
        radial = direction(a)
        center = spine(H)+radial*(.266+.08*(j%2))-Z*(.26+.18*(j%2))
        col = C((.26,.28,.033)).lerp(C((.41,.147,.019)),r(.15,.93))
        prev = []
        for level in range(5):
            lat = (level-2)*.74
            ring = []
            for k in range(7):
                pos = center+Z*(.202*sin(lat))+direction(tau*k/7)*(.129*cos(lat))-radial*(.048*sin(lat))
                ring.append(crown.v(pos,col*r(.67,1.05)*(1-.064*level)))
            if prev:
                crown.bridge(prev,ring)
            prev = ring

bark.finish('Cove_bark')
crown.finish('Cove_crown')
path = Path(__file__).resolve().parents[1]/'src/assets/palms.glb'
bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', export_yup=True,
                         export_texcoords=True, export_vertex_color='ACTIVE')
print('Cove palms:', path.stat().st_size, 'bytes')
