"""Download OSM roads, landmarks, and terrain tiles around Stanford into data/.

Standard library only:  python3 data/prepare_map.py [roads|places|terrain]   (default: all)
Map data © OpenStreetMap contributors, ODbL. Terrain: Mapzen Terrarium / USGS via AWS
Open Data; the browser decodes and shades the tiles (demo/terrain.js).
"""

import json
import math
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

CENTER = (37.4275, -122.1697)  # Stanford Main Quad
HALF_KM = 15
STEPS = sys.argv[1:] or ["roads", "places", "terrain"]
TERRAIN_ZOOM = 12  # ~30 m per pixel here, about the same as the rendered relief
# Map label → Nominatim search. Hospital and clinics are the proposal's motivating
# example of a destination people would rather not reveal.
PLACES = {
    "main quad": "Main Quad, Stanford",
    "hoover tower": "Hoover Tower",
    "stanford stadium": "Stanford Stadium",
    "stanford hospital": "Stanford Hospital, 500 Pasteur Drive",
    "the dish": "Stanford Dish",
    "slac": "SLAC National Accelerator Laboratory",
    "stanford shopping center": "Stanford Shopping Center",
    "downtown palo alto": "Lytton Plaza",
    "meta hq": "1 Hacker Way, Menlo Park",
    "googleplex": "Googleplex",
    "computer history museum": "Computer History Museum",
    "shoreline amphitheatre": "Shoreline Amphitheatre",
    "nasa ames": "Ames Research Center",
    "downtown mountain view": "Castro Street & Villa Street, Mountain View",
    "downtown redwood city": "Courthouse Square, Redwood City",
    "downtown los altos": "Main Street, Los Altos",
    "apple park": "Apple Park",
    # The hills: open space preserves, parks, and towns along the ridge.
    "jasper ridge": "Jasper Ridge Biological Preserve",
    "windy hill": "Windy Hill Open Space Preserve",
    "russian ridge": "Russian Ridge Open Space Preserve",
    "skyline ridge": "Skyline Ridge Open Space Preserve",
    "monte bello": "Monte Bello Open Space Preserve",
    "black mountain": "Black Mountain, Santa Clara County",
    "rancho san antonio": "Rancho San Antonio County Park",
    "foothills preserve": "Foothills Nature Preserve",
    "arastradero": "Pearson-Arastradero Preserve",
    "hidden villa": "Hidden Villa",
    "huddart park": "Huddart County Park",
    "wunderlich park": "Wunderlich County Park",
    "edgewood park": "Edgewood Park",
    "el corte de madera": "El Corte de Madera Creek Open Space Preserve",
    "purisima creek": "Purisima Creek Redwoods Open Space Preserve",
    "skeggs point": "Skeggs Point",
    "alice's restaurant": "Alice's Restaurant, Skyline Boulevard",
    "crystal springs": "Upper Crystal Springs Reservoir",
    "woodside": "Woodside, San Mateo County",
    "portola valley": "Portola Valley",
    "los altos hills": "Los Altos Hills",
}
HEADERS = {"User-Agent": "cs350s-private-navigation-demo"}
ROADS = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street"
ARTERIAL = ("motorway", "trunk", "primary")
DATA = Path(__file__).parent

lat0, lon0 = CENTER
m_lat = 111_320
m_lon = 111_320 * math.cos(math.radians(lat0))
dlat, dlon = HALF_KM * 1000 / m_lat, HALF_KM * 1000 / m_lon
south, north, west, east = lat0 - dlat, lat0 + dlat, lon0 - dlon, lon0 + dlon


def xy(lat, lon):
    return round((lon - west) * m_lon, 1), round((north - lat) * m_lat, 1)


def roads():
    query = f"""[out:json][timeout:180];
    way["highway"~"^({ROADS})(_link)?$"]["area"!="yes"]({south},{west},{north},{east});
    (._;>;);
    out;"""
    request = urllib.request.Request(
        "https://overpass-api.de/api/interpreter",
        data=urllib.parse.urlencode({"data": query}).encode(),
        headers=HEADERS)
    print(f"querying Overpass for a {2 * HALF_KM:.0f} km square around Stanford…")
    elements = json.load(urllib.request.urlopen(request, timeout=300))["elements"]

    coords = {e["id"]: (e["lat"], e["lon"]) for e in elements if e["type"] == "node"}
    ways = [e for e in elements if e["type"] == "way"]

    # Keep only intersections and way ends as graph nodes, plus enough shape points that
    # curves still read as curves when zoomed in.
    uses = {}
    for way in ways:
        for i, n in enumerate(way["nodes"]):
            uses[n] = uses.get(n, 0) + (2 if i in (0, len(way["nodes"]) - 1) else 1)

    def bends(a, b, c, tolerance=4.0):
        """Whether dropping b (going straight from a to c) would move the road by > tolerance m."""
        (ax, ay), (bx, by), (cx, cy) = xy(*coords[a]), xy(*coords[b]), xy(*coords[c])
        span = math.hypot(cx - ax, cy - ay) or 1
        return abs((cx - ax) * (ay - by) - (ax - bx) * (cy - ay)) / span > tolerance

    index, nodes, edges = {}, [], set()

    def node(n):
        if n not in index:
            index[n] = len(nodes)
            nodes.append(xy(*coords[n]))
        return index[n]

    for way in ways:
        chain = [n for n in way["nodes"] if n in coords]
        arterial = int(way["tags"]["highway"].removesuffix("_link") in ARTERIAL)
        anchor = chain[0] if chain else None
        for i in range(1, len(chain)):
            n, last = chain[i], i == len(chain) - 1
            if last or uses[n] > 1 or bends(anchor, n, chain[i + 1]):
                u, v = node(anchor), node(n)
                if u != v:
                    edges.add((min(u, v), max(u, v), arterial))
                anchor = n

    side = round(2 * HALF_KM * 1000)
    out = DATA / "graph.json"
    out.write_text(json.dumps({
        "name": "stanford + palo alto", "width": side, "height": side, "cells": 256,
        "nodes": nodes, "edges": sorted(edges)}, separators=(",", ":")))
    print(f"{len(nodes):,} nodes, {len(edges):,} edges → {out} ({out.stat().st_size / 1e6:.1f} MB)")


def places():
    found = []
    for label, search in PLACES.items():
        params = urllib.parse.urlencode({"q": search, "format": "json", "limit": 1, "bounded": 1,
                                         "viewbox": f"{west},{north},{east},{south}"})
        request = urllib.request.Request(f"https://nominatim.openstreetmap.org/search?{params}", headers=HEADERS)
        hits = json.load(urllib.request.urlopen(request, timeout=30))
        time.sleep(1.1)  # Nominatim's usage policy: at most one request per second.
        if not hits:
            print(f"  not found: {label} ({search})")
            continue
        print(f"  {label:<26} {hits[0]['display_name'][:70]}")
        found.append([label, *xy(float(hits[0]["lat"]), float(hits[0]["lon"]))])
    (DATA / "places.json").write_text(json.dumps(found))


def terrain():
    def tile(lat, lon):
        n = 2 ** TERRAIN_ZOOM
        y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
        return int((lon + 180) / 360 * n), int(y)

    (x0, y0), (x1, y1) = tile(north, west), tile(south, east)
    folder = DATA / "terrain"
    folder.mkdir(exist_ok=True)
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            path = folder / f"{TERRAIN_ZOOM}-{x}-{y}.png"
            if not path.exists():
                url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{TERRAIN_ZOOM}/{x}/{y}.png"
                path.write_bytes(urllib.request.urlopen(url, timeout=60).read())
    (DATA / "terrain.json").write_text(json.dumps({
        "zoom": TERRAIN_ZOOM, "x0": x0, "y0": y0, "x1": x1, "y1": y1,
        "bounds": [south, west, north, east]}))
    print(f"{(x1 - x0 + 1) * (y1 - y0 + 1)} terrain tiles → {folder}")


if "roads" in STEPS:
    roads()
if "places" in STEPS:
    places()
if "terrain" in STEPS:
    terrain()
