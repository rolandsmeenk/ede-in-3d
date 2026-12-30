# Ede Centrum street activity

## Municipal locations

The [Gemeente Ede WFS layer Ede:levendig-centrum](https://geo.ede.nl/geoserver/Ede/wfs?service=WFS&version=2.0.0&request=GetFeature&outputFormat=application%2Fjson&typeNames=Ede%3Alevendig-centrum) returned ten MultiPoints in RD New (EPSG:28992). The [site list and schedule](../../js/ede-centrum-schedule.js) use the municipal `locatie` identifiers. The point coordinates were projected with the project's pinned [GIS frame](ede-gis-v1.md) and rounded to centimetres. The game makes no runtime WFS requests.

| Site | Location | Use in the scene |
| --- | --- | --- |
| W1 | Markt | Cheese stall, skipped on Mondays and Saturdays for the weekly market and on dates with Marktplein or centre-wide events |
| W2 | Kop Grotestraat | Fruit stall, shifted 1.35 m north to clear a tree |
| W3 | Grotestraat at Oude Kerkplein | Guitarist with listeners facing the tower, leaving the access ramp free. Reserved for the full day of events on the square |
| W4 | Grotestraat by the church | October–January pastry trailer, flowers in other months. Shifted 2.20 m west and 0.62 m north to clear a trunk and Christmas decorations |
| W5 | Grotestraat at Sting | Small juggling act, no sales cart near the exits |
| W6 | Achterdoelen | Cheese stall, shifted 1.94 m west and 0.40 m north to keep the counter and customers away from the tree and through path |
| W7 | Bevrijdingsplein | Flowers when the square has no scheduled event |
| W8 and W9 | Maanderplein | Juggler changes sides of the lamp at 14:00 |
| F1 | Doelenplein | Lunchtime juggling on warm shopping days |

The WFS gives site descriptions and restrictions. It does not report current bookings. W3 and the Maanderplein sites give performance windows of 11:00–16:00 Monday through Thursday and Saturday, 11:00–20:00 Friday and 13:00–16:00 on shopping Sundays. We also use these windows for the smaller acts. Dated previews and Live use the last Sunday of the month as a [shopping Sunday](https://www.edecentrum.nl/winkelen/). Undated Sunday presets show a shopping Sunday. Holidays and local event reservations can suppress activities.

W4's seasonal reservation comes from the WFS. Its opening hours, the choice of goods and performers, the size of the queues and weather thresholds are simulation choices. The two guitar hand positions and the local Web Audio strums share a clock. A shared, camera-local crowd draws the visitors. Terrain, positions and obstacles are independent of the camera's distance.

## Café terraces

[Gemeente Ede's terrace rules](https://lokaleregelgeving.overheid.nl/CVDR625181/1) describe the two squares, including unobstructed approaches, folded parasols after service and the Museumplein central area and closing times. The three seating areas are representative layouts near the mapped businesses. They are separate from the ten WFS points. The municipal layer does not supply surveyed café table positions.

* [30ML](https://30ml.nl/vestigingen/30ml-ede/) opens earlier on weekdays and closes earlier on Sundays.
* [Stadscafé Oscar](https://www.edecentrum.nl/horeca/stadscafe-oscar/) closes Mondays and serves later on Friday and Saturday evenings.
* [Café De Pineut](https://www.edecentrum.nl/horeca/cafe-de-pineut/) supplies the opening pattern for the central Museumplein tables. The outdoor limit is 01:00, extended to 02:00 following Fridays and Saturdays from March through October.

Temperatures below 5 °C, precipitation and strong winds clear the tables. Parasols open in dry daylight from 16 °C with cloud cover below 75%. These are visual approximations. The municipal rules and venue listings provide no live occupancy information.

## Checking the points

From the repository root, compare the following output to the unadjusted `x` and `z` values before reviewing the placement offsets at street level.

```sh
curl -fsSL 'https://geo.ede.nl/geoserver/Ede/wfs?service=WFS&version=2.0.0&request=GetFeature&outputFormat=application%2Fjson&typeNames=Ede%3Alevendig-centrum' |
  uv run --with pyproj==3.8.0 python -B -c '
import gzip, json, sys
sys.path.insert(0, "tools")
from ede_gis import Frame, source_crs
data = json.load(sys.stdin)
assert source_crs(data).to_epsg() == 28992
with gzip.open("assets/ede-map-v1.json.gz") as scene:
    frame = Frame(json.load(scene)["meta"]["lonLatAffine"])
for feature in data["features"]:
    point, = feature["geometry"]["coordinates"]
    print(feature["properties"]["locatie"], *map(lambda n: round(n, 2), frame.rd_to_scene(*point)))
'
```

Run `node --test tests/ede-centrum.test.cjs tests/ede-soundscape.test.cjs` for schedule, rendering and audio checks. In a running scene, inspect `window.__slopwaw.centrum.schedule` for the current site states.
