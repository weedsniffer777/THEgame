"""Download swisstopo elevation (swissALTI3D, 2 m) and aerial photos (SWISSIMAGE, 2 m) for a map area.

Tiles are 1 km squares named by their LV95 corner in km (e.g. 2784-1152). Raw files go to
terrain-raw/<area>/ (not committed); re-run to resume, finished files are skipped.

    python3 tools/terrain/fetch_swisstopo.py engadin
"""
import time, json, os, sys, urllib.request, concurrent.futures as cf

# LV95 extents in km: (east_min, east_max, north_min, north_max)
AREAS = {
    'engadin': (2760, 2800, 1138, 1178),    # the Engadin: the long high valley and its lakes (Mission 1)
    'jungfrau': (2615, 2655, 1145, 1185),   # Interlaken between Lakes Thun and Brienz, Lauterbrunnen, the Eiger / Jungfrau wall
    'zermatt': (2605, 2645, 1090, 1130),    # the Matterhorn, Zermatt and Saas valleys, Visp on the Rhone
    'rhone': (2570, 2610, 1100, 1140),      # the wide flat Rhone valley floor (Martigny to Sierre) between high ranges
    'lucerne': (2655, 2695, 1190, 1230),    # Lake Lucerne's arms between Pilatus and Rigi, the city
    'ticino': (2695, 2735, 1095, 1135),     # Locarno, Bellinzona, the top of Lake Maggiore, steep southern valleys
    'jura': (2560, 2600, 1190, 1230),       # Lakes Neuchatel and Biel, farmland, the long low Jura ridges
}

def lv95_to_wgs84(e, n):
    # swisstopo's approximate formulas (good to ~1 m; plenty for a search box)
    y, x = (e - 2600000) / 1e6, (n - 1200000) / 1e6
    lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3
    lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x ** 3
    return lon * 100 / 36, lat * 100 / 36

def search_box(ext, margin=0.05):
    # WGS84 search box covering an LV95 extent with margin (tiles are filtered by id afterwards)
    e0, e1, n0, n1 = ext
    pts = [lv95_to_wgs84(e * 1000, n * 1000) for e in (e0, e1) for n in (n0, n1)]
    return (min(p[0] for p in pts) - margin, min(p[1] for p in pts) - margin, max(p[0] for p in pts) + margin, max(p[1] for p in pts) + margin)

SEARCH = {k: search_box(v) for k, v in AREAS.items()}
STAC = 'https://data.geo.admin.ch/api/stac/v0.9/collections/{}/items?bbox={}&limit=100'
SETS = {
    'ch.swisstopo.swissalti3d': lambda k: k.endswith('_2_2056_5728.tif'),
    'ch.swisstopo.swissimage-dop10': lambda k: k.endswith('_2_2056.tif'),
}

def get_json(url, tries=6):
    for i in range(tries):   # the STAC API sometimes stalls: try again, waiting longer each time
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return json.load(r)
        except Exception as e:
            if i == tries - 1: raise
            print('  retry', i + 1, e); time.sleep(5 * (i + 1))

def list_tiles(coll, bbox, ext):
    e0, e1, n0, n1 = ext
    best = {}  # tile -> (year, url): keep the newest survey of each tile
    url = STAC.format(coll, ','.join(map(str, bbox)))
    while url:
        page = get_json(url)
        for f in page['features']:
            tile = f['id'].rsplit('_', 1)[1]
            year = int(f['id'].rsplit('_', 2)[1])
            e, n = map(int, tile.split('-'))
            if not (e0 <= e < e1 and n0 <= n < n1):
                continue
            for k, a in f['assets'].items():
                if SETS[coll](k) and (tile not in best or year > best[tile][0]):
                    best[tile] = (year, a['href'])
        url = next((l['href'] for l in page['links'] if l['rel'] == 'next'), None)
    return best

def fetch(url, path):
    if os.path.exists(path):
        return 0
    tmp = path + '.part'
    for attempt in range(4):
        try:
            urllib.request.urlretrieve(url, tmp)
            os.replace(tmp, path)
            return os.path.getsize(path)
        except Exception as err:
            if attempt == 3:
                print('failed', url, err, flush=True)
    return 0

def main(area):
    ext, bbox = AREAS[area], SEARCH[area]
    for coll in SETS:
        out = os.path.join('terrain-raw', area, coll.split('.')[-1])
        os.makedirs(out, exist_ok=True)
        tiles = list_tiles(coll, bbox, ext)
        total = (ext[1] - ext[0]) * (ext[3] - ext[2])
        print(f'{coll}: {len(tiles)} of {total} tiles exist', flush=True)
        jobs = {tile: (url, os.path.join(out, tile + '.tif')) for tile, (_, url) in tiles.items()}
        done = size = 0
        with cf.ThreadPoolExecutor(6) as pool:
            for got in pool.map(lambda j: fetch(*j), jobs.values()):
                done += 1; size += got
                if done % 200 == 0:
                    print(f'  {done}/{len(jobs)}  {size / 1e6:.0f} MB', flush=True)
        print(f'  done, {size / 1e6:.0f} MB new', flush=True)

if __name__ == '__main__':
    for a in (sys.argv[1:] or ['engadin']):
        main(a)
