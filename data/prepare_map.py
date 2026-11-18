"""Download OSM roads, landmarks, and terrain tiles around Stanford into data/.

Standard library only:  python3 data/prepare_map.py [roads|places|terrain]   (default: all)

A larger extract for the evaluation (roads only, fetched in tiles so Overpass doesn't time out;
--overpass picks a mirror when the main server is busy):
    python3 data/prepare_map.py roads --center 37.55,-122.15 --half-km 30 --out bayarea.json --name "bay area"
or, when Overpass is overloaded, read a downloaded Geofabrik extract instead (needs pyosmium:
pip install osmium; the extract is norcal-latest.osm.pbf from download.geofabrik.de):
    python3 data/prepare_map.py roads --pbf norcal-latest.osm.pbf --center 37.55,-122.15 --half-km 30 --out bayarea.json --name "bay area"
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

def option(name, default):
    if f"--{name}" in sys.argv:
        i = sys.argv.index(f"--{name}")
        value = sys.argv[i + 1]
        del sys.argv[i:i + 2]
        return value
    return default


CENTER = tuple(map(float, option("center", "37.4275,-122.1697").split(",")))  # default: Stanford Main Quad
HALF_KM = float(option("half-km", 15))
OUT = option("out", "graph.json")
NAME = option("name", "stanford + palo alto")
TILE_KM = 10  # Overpass handles a 10 km square of dense city comfortably
PBF = option("pbf", None)
OVERPASS = option("overpass", "https://overpass-api.de/api/interpreter")  # or a public mirror
STEPS = sys.argv[1:] or ["roads", "places", "terrain"]
# ~30 m per pixel at 12. The demo shades relief at 1024 px across the map, so a 60 km map
# only needs zoom 11.
TERRAIN_ZOOM = int(option("terrain-zoom", 12))
# Landmarks and terrain metadata go next to the graph: places.json / terrain.json for the
# default map, places_<name>.json / terrain_<name>.json for --out <name>.json.
STEM = Path(OUT).stem
SUFFIX = "" if OUT == "graph.json" else f"_{STEM}"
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
# The Bay Area map (--out bayarea.json): San Francisco down to San Jose. Hospitals are
# again the sensitive destinations.
# Every place must lie inside the map: the search is bounded to it, so a place just outside
# (Ocean Beach, Pacifica) comes back as some unrelated match inside.
BAYAREA_PLACES = {
    "ferry building": "Ferry Building, San Francisco",
    "fisherman's wharf": "Pier 39, San Francisco",
    "coit tower": "Coit Tower",
    "salesforce tower": "Salesforce Tower",
    "oracle park": "Oracle Park",
    "chase center": "Chase Center, San Francisco",
    "golden gate park": "Golden Gate Park, San Francisco",
    "twin peaks": "Twin Peaks, San Francisco",
    "mission dolores": "Mission Dolores",
    "ucsf parnassus": "505 Parnassus Avenue, San Francisco",
    "sf general hospital": "Zuckerberg San Francisco General Hospital",
    "sfo": "San Francisco International Airport",
    "daly city": "Serramonte Center, Daly City",
    "half moon bay": "Half Moon Bay, California",
    "downtown san mateo": "Central Park, San Mateo",
    "downtown redwood city": "Courthouse Square, Redwood City",
    "stanford": "Main Quad, Stanford",
    "stanford hospital": "Stanford Hospital, 500 Pasteur Drive",
    "downtown palo alto": "Lytton Plaza",
    "meta hq": "1 Hacker Way, Menlo Park",
    "googleplex": "Googleplex",
    "nasa ames": "Ames Research Center",
    "apple park": "Apple Park",
    "levi's stadium": "Levi's Stadium",
    "sjc airport": "San Jose Mineta International Airport",
    "downtown san jose": "Plaza de Cesar Chavez, San Jose",
    "santa clara valley medical": "Santa Clara Valley Medical Center",
    "fremont": "Fremont Central Park, Fremont",
    "hayward": "Hayward City Hall",
    "oakland airport": "Oakland International Airport",
    "oakland coliseum": "Oakland Coliseum",
    "lake merritt": "Lake Merritt, Oakland",
    "jack london square": "Jack London Square",
    "highland hospital": "Highland Hospital, Oakland",
    "alameda": "Alameda City Hall",
    "san leandro": "San Leandro City Hall",
    "crystal springs": "Upper Crystal Springs Reservoir",
}
PLACE_SETS = {"bayarea": BAYAREA_PLACES}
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


def overpass(s, w, n, e):
    query = f"""[out:json][timeout:180];
    way["highway"~"^({ROADS})(_link)?$"]["area"!="yes"]({s},{w},{n},{e});
    (._;>;);
    out;"""
    request = urllib.request.Request(
        OVERPASS,
        data=urllib.parse.urlencode({"data": query}).encode(),
        headers=HEADERS)
    for attempt in range(4):
        try:
            return json.load(urllib.request.urlopen(request, timeout=300))["elements"]
        except Exception as error:  # Overpass rate-limits and times out under load; back off
            print(f"  retrying tile after {error}")
            time.sleep(30 * (attempt + 1))
    raise RuntimeError("Overpass kept failing")


def from_pbf(path):
    """The same elements Overpass would return, read from a local .osm.pbf extract."""
    import re
    import osmium
    wanted = re.compile(f"^({ROADS})(_link)?$")
    elements, coords = [], {}

    class Roads(osmium.SimpleHandler):
        def way(self, w):
            if not wanted.match(w.tags.get("highway", "")) or w.tags.get("area") == "yes":
                return
            points = [(n.ref, n.location.lat, n.location.lon) for n in w.nodes if n.location.valid()]
            if any(south <= lat <= north and west <= lon <= east for _, lat, lon in points):
                # Like Overpass: keep whole ways that touch the box.
                refs = [ref for ref, _, _ in points]
                coords.update((ref, (lat, lon)) for ref, lat, lon in points)
                elements.append({"type": "way", "id": w.id, "nodes": refs,
                                 "tags": {"highway": w.tags["highway"]}})

    print(f"reading {path}…")
    Roads().apply_file(path, locations=True)
    used = {n for way in elements for n in way["nodes"]}
    elements += [{"type": "node", "id": n, "lat": coords[n][0], "lon": coords[n][1]} for n in used]
    return elements


def roads():
    if PBF:
        return build(from_pbf(PBF))
    tiles = max(1, math.ceil(2 * HALF_KM / TILE_KM))
    print(f"querying Overpass for a {2 * HALF_KM:.0f} km square in {tiles * tiles} tile(s)…")
    seen, elements = set(), []
    for i in range(tiles):
        for j in range(tiles):
            s, n = south + (north - south) * i / tiles, south + (north - south) * (i + 1) / tiles
            w, e = west + (east - west) * j / tiles, west + (east - west) * (j + 1) / tiles
            for el in overpass(s, w, n, e):
                key = (el["type"], el["id"])  # ways that cross tile edges come back twice
                if key not in seen:
                    seen.add(key)
                    elements.append(el)
            if tiles > 1:
                print(f"  tile {i * tiles + j + 1}/{tiles * tiles}: {len(elements):,} elements so far")
                time.sleep(2)
    build(elements)


def build(elements):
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
    out = DATA / OUT
    out.write_text(json.dumps({
        "name": NAME, "width": side, "height": side, "cells": 256,
        "nodes": nodes, "edges": sorted(edges)}, separators=(",", ":")))
    print(f"{len(nodes):,} nodes, {len(edges):,} edges → {out} ({out.stat().st_size / 1e6:.1f} MB)")


def places():
    found = []
    for label, search in PLACE_SETS.get(STEM, PLACES).items():
        params = urllib.parse.urlencode({"q": search, "format": "json", "limit": 1, "bounded": 1,
                                         "viewbox": f"{west},{north},{east},{south}"})
        request = urllib.request.Request(f"https://nominatim.openstreetmap.org/search?{params}", headers=HEADERS)
        hits = None
        for attempt in range(3):  # Nominatim times out now and then; retry, then skip the place
            try:
                hits = json.load(urllib.request.urlopen(request, timeout=30))
                break
            except Exception as error:
                print(f"  retrying {label} after {error}")
                time.sleep(5 * (attempt + 1))
        time.sleep(1.1)  # Nominatim's usage policy: at most one request per second.
        if not hits:
            print(f"  not found: {label} ({search})")
            continue
        print(f"  {label:<26} {hits[0]['display_name'][:70]}")
        found.append([label, *xy(float(hits[0]["lat"]), float(hits[0]["lon"]))])
    (DATA / f"places{SUFFIX}.json").write_text(json.dumps(found))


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
    (DATA / f"terrain{SUFFIX}.json").write_text(json.dumps({
        "zoom": TERRAIN_ZOOM, "x0": x0, "y0": y0, "x1": x1, "y1": y1,
        "bounds": [south, west, north, east]}))
    print(f"{(x1 - x0 + 1) * (y1 - y0 + 1)} terrain tiles → {folder}")


if "roads" in STEPS:
    roads()
if "places" in STEPS:
    places()
if "terrain" in STEPS:
    terrain()
