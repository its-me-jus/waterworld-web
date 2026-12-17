"""Rebuild the islanders' hair with Blender 5.x in background mode.

blender --background --factory-startup --python scripts/sculpt-hair.py
Each set of lofts is in the local space of its head joint. Edit the centreline
points in millimetres below. Use the saved Blender scene to inspect shapes,
normals and the painted colour attribute. The game uses the same mesh rings.
"""
import base64
import json
import math
import struct
from pathlib import Path

import bpy
from mathutils import Vector

BASE = Path(__file__).resolve().parents[1]
SCENE = BASE / 'review/tribe-local/Island-Hair.blend'
SCENE.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
bpy.context.scene.unit_settings.system = 'METRIC'
bpy.context.scene.unit_settings.length_unit = 'MILLIMETERS'
MAT = bpy.data.materials.new("Salt and sun")
if not MAT.node_tree:
    MAT.use_nodes = True
nodes = MAT.node_tree.nodes
attribute = nodes.new("ShaderNodeVertexColor")
attribute.layer_name = "Tint"
shader = nodes.get("Principled BSDF")
shader.inputs['Roughness'].default_value = .86
MAT.node_tree.links.new(attribute.outputs['Color'], shader.inputs['Base Color'])
SCALES = {'kael': (1.02, 1, 1), 'tala': (1.03, .94, 1), 'oru': (1, 1, 1)}
BATCHES = {k: [] for k in SCALES}
CENTRE = (0, 98, -1)
SILK = (58, 39, 30)
BRONZE = (207, 141, 69)
REEF = (48, 155, 148)
ASH = (212, 207, 196)
TAU = math.tau


def interp(points, x):
    """Catmull-Rom with clamped ends, including section width and height."""
    t = x * (len(points) - 1)
    i = min(len(points) - 2, int(t))
    k = t - i
    a, b, c, d = (points[min(len(points)-1, max(0, j))] for j in (i-1, i, i+1, i+2))
    return [v + .5 * k * (w-u + k * (2*u-5*v+4*w-y + k * (3*(v-w)+y-u)))
            for u,v,w,y in zip(a,b,c,d)]


def lock(points, tint, centre=CENTRE, steps=8, solid=False):
    """A flattened, tapering strand. Its wide side follows the scalp."""
    verts, colors, quads = [], [], []
    frame = []
    for i in range(steps + 1):
        t = i / steps
        sample = interp(points, t)
        mid = Vector(sample[:3])
        tangent = (Vector(interp(points, min(1, t+.001))[:3]) -
                   Vector(interp(points, max(0, t-.001))[:3])).normalized()
        normal = (mid - Vector(centre)).normalized()
        side = normal.cross(tangent).normalized()
        frame.append((sample, mid, tangent, side))
    # Roots can enter almost perpendicularly. Orient each section from
    # the middle, where the lock runs tangentially across the scalp.
    for direction in (1,-1):
        for i in range(steps//2 + direction, steps+1 if direction>0 else -1, direction):
            side = frame[i][3]
            if side.dot(frame[i-direction][3]) < 0:
                side.negate()
    for i, (sample, mid, tangent, side) in enumerate(frame):
        t = i / steps
        normal = tangent.cross(side)
        width, rise = max(.65, sample[3]), max(.65, sample[4])
        for j in range(8):
            s = math.sin(j * TAU / 8)
            c = math.cos(j * TAU / 8)
            pt = mid + side * (width * c) + normal * (rise * s)
            x,y,z = [a*b for a,b in zip(pt, SCALES[person])]
            verts.append((x*.001, -z*.001, y*.001))
            # Darken roots, valleys and the underside. Fine warm highlight
            # along the lock, broken near the tip to suggest sun bleaching.
            tone = (.94 + .13 * s) if solid else (
                (.78 + .26 * s + (.09 if j == 1 else 0))
                * (.82 + .23 * math.sin((.9*t+.03)*math.pi)))
            colors.append([min(255, round(n*tone)) for n in tint])
            if i:
                a = (i-1)*8 + j
                b = (i-1)*8 + (j+1)%8
                quads.append((a,b,b+8,a+8))
    label = person.title() + ' ' + str(len(BATCHES[person])+1).zfill(2)
    mesh = bpy.data.meshes.new(label)
    mesh.from_pydata(verts, [], quads)
    mesh.update()
    assert not mesh.validate(), label
    assert all(poly.area > 0 for poly in mesh.polygons), label
    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.materials.append(MAT)
    color = mesh.color_attributes.new(name="Tint", type='BYTE_COLOR', domain='POINT')
    for dest, rgb in zip(color.data, colors):
        dest.color_srgb = [v / 255 for v in rgb] + [1]
    obj = bpy.data.objects.new(label, mesh)
    obj.location.x = list(SCALES).index(person) * .32 - .32
    collection.objects.link(obj)
    BATCHES[person].append(mesh)


def kael():
    # The centre breaks into three short rolls above the brow. Uneven
    # lengths leave a few dips along the skyline rather than a flat cap.
    for i in range(-3,4):
        x = i * 20
        h = 1 - (x/101)**2
        lift = (0,0,3,4,2,-2,-5)[i+3]
        y = 158 - (x/65)**4 * 34
        z = -74 * math.sqrt(max(.04, 1 - (x/74)**2))
        lock([(x*.94-5, y, z+3, 3, 2),
              (x*.98-4, 99+77*h, -78+54*(1-h), 14, 12),
              (x+7, 99+110*h+lift, -62+20*(1-h), 17, 16),
              (x+12, 106+123*h, -28, 19, 15),
              (x-3, 106+121*h, 15, 14, 10),
              (x-7, 104+103*h, 58, 2, 2)],
             [(56,39,31),(64,44,32),(53,37,30)][(i+4)%3],steps=10)
    # Fasten the high side of the part back in a single flatter twist.
    lock([(-54,154,-49,2,1),(-70,180,-52,11,8),
          (-66,201,-31,15,11),(-60,211,8,17,10),
          (-53,207,47,14,9),(-41,189,64,3,2)], (61,43,32),steps=10)
    for side in (-1,1):
        lock([(side*58,145,-47,4,3),(side*72,167,-51,14,11),
              (side*76,190,-17,19,13),(side*70,196,20,20,12),
              (side*64,181,53,15,12),(side*50,149,71,3,2)], (55,39,28),steps=10)
        for j in range(3):
            lock([(side*(70-j*3), 90+25*j, -32-10*j, 4, 3),
                  (side*(84-6*j), 111+19*j, -39-8*j, 13+j, 9),
                  (side*(96-6*j), 131+20*j, -9, 17+j, 11),
                  (side*(92-6*j), 133+21*j, 40, 16, 10),
                  (side*(60-8*j), 98+22*j, 78, 2, 2)],
                 [(52,37,30),(61,43,33),(53,37,29)][j])
    for j in range(-2,3):
        x = 30*j
        edge = abs(j)
        lock([(x*.8, 92-7*edge, 72, 4, 2),
              (x, 130, 111-10*edge, 18, 10),
              (x+4, 177-8*edge, 90-10*edge, 20, 13),
              (x, 213-10*edge, 55, 18, 15),
              (x-10, 216-10*edge, 8, 4, 4)],
             (51+edge*3,37+edge,30),steps=8)


def tala():
    # The brass band sits across the hairline at 143 mm and just below
    # the knot at the nape. Sweep the locks up from its upper edge.
    for s in (-1,1):
        for i, path in enumerate((
                [(9,158,-72,5,4),(7,181,-62,15,9),(6,205,-35,14,11),(9,209,1,17,9),(4,194,33,3,3)],
                [(29,158,-68,6,3),(35,177,-57,14,9),(36,193,-25,18,10),(32,197,10,16,9),(12,193,48,4,4)],
                [(57,150,-47,4,2),(65,161,-36,14,8),(65,177,-9,20,9),(52,184,27,17,10),(19,192,45,3,3)],
                [(69,144,-37,4,2),(76,149,-20,12,7),(76,161,6,15,8),(58,172,38,13,8),(46,183,51,3,3)],
                [(78,131,-14,5,3),(82,137,1,10,8),(70,153,34,15,10),(48,170,57,17,9),(24,181,55,4,3)],
                [(69,125,32,4,3),(62,139,67,13,9),(43,148,85,15,10),(23,164,84,15,11),(8,189,67,5,4)],
                [(13,106,89,3,3),(16,126,100,15,8),(10,147,97,16,8),(3,177,73,8,4)],
        )):
            lock([(s*x,y,z,w,d) for x,y,z,w,d in path], (54+4*(i%2),36+2*(i%2),28))
    # An overlapping crown of twists around the game bun. Individual
    # sections lift and fall as they pass over the neighbouring tuck.
    for j in range(7):
        path=[]
        for i in range(7):
            t=i/6
            angle=j*TAU/7 + (t-.5)*1.7
            radius=(27,43,49,46,37,23,9)[i]
            width=(5,17,22,23,19,14,4)[i]
            path.append((radius*math.sin(angle),
                         (179,185,200,221,237,247,239)[i]+2*math.sin(j),
                         51+radius*math.cos(angle), width,width*.55))
        lock(path, (57+5*(j%3),37+3*(j%3),28+2*(j%3)),(0,208,51))
    # Woven reef-coloured binding with a warm cord laid around one edge.
    for y,tint,w in ((184,REEF,5.0),(190,BRONZE,2.1)):
        path=[]
        for i in range(17):
            angle=i*TAU/16
            path.append((54*math.sin(angle), y+1.8*math.sin(angle*3), 52+56*math.cos(angle), w,w))
        lock(path,tint,(0,y,52),steps=16,solid=True)
    # Asymmetric loose tendril on the side opposite the flower.
    lock([(-64,150,-31,4,3),(-82,143,-33,10,7),(-89,114,-29,8,6),
          (-84,87,-42,6,4),(-87,61,-43,4,3),(-78,49,-32,1,1)],SILK,steps=10)
    lock([(-70,104,-15,3,3),(-82,88,-32,4,4),(-76,64,-43,4,3),
          (-81,43,-44,3,3),(-78,33,-50,1,1)],(72,45,32))


def oru():
    # Receding front, a deep part on the left, silver swept back in
    # flat dry ribbons which turn out a little behind the ears.
    for i in range(-2,3):
        x = 20*i
        h = 1-(x/98)**2
        lock([(x-3,174 - abs(i)*3,-53+6*abs(i),2,2),
              (x-7,98+90*h,-55+6*abs(i),16,8),
              (x,102+111*h,-36,18,14),
              (x+11,103+113*h,0,18,15),
              (x+18,100+101*h,49,16,11),
              (x+7,90+80*h,81,7,6),
              (x-2,96+55*h,70,2,1)],
             (208+i*3,204+i*3,193+i*3),steps=10)
    for s in (-1,1):
        for i,path in enumerate((
            [(42,155,-45,2,1),(55,175,-44,13,7),(58,189,-12,18,10),(51,186,49,20,12),(36,161,87,14,8),(19,120,92,3,2)],
            [(59,131,-48,2,2),(73,150,-33,13,7),(79,159,3,22,10),(70,148,53,23,11),(62,118,89,15,9),(55,83,103,2,1)],
            [(68,104,-39,2,1),(81,121,-23,12,6),(87,128,14,20,9),(78,109,60,21,10),(67,77,85,14,8),(54,47,95,1,1)],
            [(73,87,-22,2,1),(83,99,4,14,6),(84,92,36,18,7),(75,61,65,15,8),(67,39,74,7,5),(58,19,80,1,1)],
            [(58,20,40,2,1),(54,61,78,12,7),(56,103,90,17,9),(55,140,81,17,8),(33,179,52,4,3)],
            [(51,8,40,2,1),(33,39,82,12,7),(33,91,110,19,9),(23,140,105,17,11),(14,179,71,4,3)],
        )):
            lock([(s*x,y,z,w,d) for x,y,z,w,d in path],
                 (218-6*i,214-6*i,202-5*i),steps=10 if i<4 else 8)
        lock([(54*s,144,-45,2,1),(66*s,160,-35,10,7),
              (72*s,174,-12,12,7),(72*s,174,21,15,8),
              (66*s,166,45,12,7),(47*s,141,65,2,1)], ASH)
    lock([(0,5,32,1,1),(0,47,92,17,9),(3,98,112,16,12),(-2,144,111,17,12),(-7,190,64,3,3)],ASH)


# Encode the actual Blender meshes. Millimetres × 10 fit signed shorts,
# and a strip count replaces a separate index buffer for every lock.
result = {}
for person, sculpt in [('kael',kael),('tala',tala),('oru',oru)]:
    collection = bpy.data.collections.new(person.title())
    bpy.context.scene.collection.children.link(collection)
    sculpt()
    data = bytearray()
    for mesh in BATCHES[person]:
        data.append(len(mesh.vertices)//8)
        for vert, col in zip(mesh.vertices, mesh.color_attributes['Tint'].data):
            x,y,z = vert.co
            data.extend(struct.pack('<hhhBBB',
                round(x*10000), round(z*10000), round(-y*10000),
                *(round(channel*255) for channel in col.color_srgb[:3])))
    result[person] = base64.b64encode(data).decode('ascii')
    print(person, 'locks',len(BATCHES[person]), 'bytes', len(data))
out = BASE / 'src/tribe/hair-data.ts'
out.write_text('// Generated by scripts/sculpt-hair.py from the Blender mesh rings.\n'
               'export const locks = ' + json.dumps(result,indent=2) + ' as const\n',
               encoding='utf8', newline='\n')
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            view = area.spaces.active
            view.shading.type = 'SOLID'
            view.shading.color_type = 'VERTEX'
            view.overlay.show_overlays = False
            view.region_3d.view_distance = .78
            view.region_3d.view_location = (0,0,.14)
            view.region_3d.view_rotation = (0,0,.70710678,.70710678)
            view.region_3d.view_perspective = 'ORTHO'
bpy.ops.wm.save_as_mainfile(filepath=str(SCENE))
