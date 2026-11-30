# Loxodrome

[![CI](https://github.com/0intro/loxodrome/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/0intro/loxodrome/actions/workflows/ci.yml)
[![Deploy](https://github.com/0intro/loxodrome/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/0intro/loxodrome/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A flight-preparation and in-flight navigation application for general
aviation, built on the national AIPs of Europe and the United States. It draws
them as an aeronautical chart, plans the flight down to the fuel, the mass and
balance and the takeoff and landing distances, briefs it, and follows it in
the cockpit. It runs entirely on your device, in the browser or as an Android
application, installs for offline use, and needs no account.

A loxodrome is the course that crosses every meridian at a constant angle.

Deployed as a static site at <https://loxodrome.fr/>.

![Screenshot](images/screenshot.png)

This is a situational-awareness aid, not an official source. The
pilot-in-command stays responsible for the preflight briefing: check the
NOTAMs, the weather and the aircraft figures against the authoritative
sources for your jurisdiction before you fly.

## What it does

**Chart and AIP.** The airspaces, aerodromes, navaids, obstacles, protected
sites and AIP supplements each publisher files, drawn to the ICAO and SIA
chart conventions and dated by the cycle each publisher states, over a
worldwide aerodrome baseline. The official aeronautical charts stack on top,
the French VAC charts can be laid in place on the map, and the Android
application keeps the charts, the Plan IGN base map and the AIP documents for
offline use. An aerodrome opens what its AIP publishes, its runways,
frequencies, fuel, directory entry and charts, with its weather and its
NOTAMs, and shows what those NOTAMs close or change.

**Flight preparation.** Routes and their alternates, typed or drawn on the
map, cruising levels set against the terrain and the transition altitude,
forecast winds leg by leg, the navigation log and the vertical profile with
its clouds, freezing level and NOTAM bands. Then the fuel plan and its
refuelling stops, the mass and balance, and the takeoff and landing distances
judged against the declared distances of each runway end, computed from the
aircraft's flight manual and weighing report. It all prints as a flight
dossier with its weather annex or as A5 kneeboard cards, and a route can be
exported as a Garmin FPL, GPX, KML or PLN file, or handed to SendFPL.

**Briefing.** NOTAMs, pasted or fetched for the map view, the route corridor
or one aerodrome, linked both ways with the aerodromes, airspaces, navaids,
obstacles and AIP supplements they concern, hatching the zones they activate
and marking the frequencies, fuel, runways, declared distances and aerodromes
they change or close. METAR, TAF and SIGMET, winds and temperatures aloft, the
precipitation radar, the Deutscher Wetterdienst's surface pressure charts with
their fronts, and the TEMSI and WINTEM charts. A weather briefing prints on
its own.

**In flight.** The map follows the GPS, the in-flight readout gives the
frequency in force, the heading to steer and the times ahead, the navigation
log stamps the times actually flown, and alerts warn by the action each
airspace requires and of terrain and obstacles ahead, the ground shaded
against the aircraft's altitude. Direct-To reroutes from the present
position. Afterwards the replay on the map, the trace as GPX, IGC or KML, and
the flights library with its logbook export.

Eight tabs hold it, in flight order:

| Tab | What is in it |
|------------|--------------------------------------------------------|
| NOTAMs | Load a briefing, pasted, from a file or fetched for the map view or the route from the service you pick, then read, filter and print it |
| Airports | Search an aerodrome by indicator, name or town, filter the French ones by the fuel they sell, and open its AIP entry, its charts, its weather and its NOTAMs |
| Route | Build the routes, typed or on the map, set their cruising levels and planning options, and load, save, export or send them to SendFPL |
| Aircraft | Pick the aircraft the preparation computes with, edit its data sheet, add or import one of your own, and export it |
| Weather | METAR, TAF and SIGMET, the winds aloft, the precipitation radar, the DWD surface pressure charts, the TEMSI and WINTEM charts, and the printed weather briefing |
| Navigation | Record the flight, set the airspace, terrain and obstacle alerts and the in-flight readout, and import or export the trace and the logbook |
| Layers | The base map, the aeronautical chart layers, every overlay and the publishers behind them, and the offline data |
| Settings | Content languages, live data, position, appearance, the interface, and the restore of the default settings and the reset |

Beside the tabs, the toolbar carries the **viewing conditions**: the period
the map is read at (now plus a look-ahead, the planned flight's own span, or
a typed range) and a level band. The period governs every dated surface at
once: NOTAMs, SUP AIP zones, SIGMETs and the airspace activation hatch, but
never an airspace itself, which carries no date. The level band applies to
all four, airspaces included, and the period also sets the hour the winds
aloft are drawn at. The toolbar also opens the navigation log, the vertical
profile, the flight preparation and the flights library, and its Fly button
starts the flight. Ctrl+K searches aerodromes, navaids, waypoints, NOTAMs and
the application's own actions from anywhere, Ctrl+P prints from the window
in front (the flight dossier when none is open), and the `?` key lists
every shortcut and gesture.

## The map

Airspaces, aerodromes, navaids and obstacles follow the chart conventions of
the French SIA 1:500 000 and ICAO Annex 4, uniformly across publishers rather
than in each publisher's own style. Interiors stay chart-faithful, which
means no resting fill: a zone is read from its boundary, its class-coloured
inside band, its hatch and its activity pictogram.

The **Layers** tab groups the airspaces into seven categories, each with its
own toggle:

| Category | Holds |
|-------------------------------------|----------------------------|
| Controlled (TMA / CTR / CTA / LTA / ATZ) | and TRSA, UTA, delegated ATS, free-route airspace, and the volumes filed by class alone, A to E |
| Restricted / Danger / Prohibited | R, D, P, MOA, W, A, ADIZ, CBA, TFR |
| Aerial activities | paragliding, parachute, balloon, glider, towing |
| Traffic management (TMZ / RMZ) | and the zones demanding both |
| Temporary reserved (TRA) | and TSA |
| Flight info sectors (SIV) | the approach-run sectors and the FIR-level ones |
| FIR / UIR / control centres | including the US ARTCCs, which are FIR-equivalents |

Aerodromes draw as aviation-chart symbols, coloured by status: civil (blue),
military (red) and restricted (grey), with paved, unpaved, joint, seaplane,
heliport and closed variants. Navaids draw their ICAO symbols (VOR, DME, NDB,
TACAN, ILS, RNAV waypoints, VFR reporting points). Aerodromes, navaids and
obstacles carry their own group toggles and per-feature zoom thresholds, so a
low zoom stays readable: navaids appear from zoom 6, ILS from 8, waypoints
from 9, obstacles from 9.

Eighteen official chart layers stack over the map, each its own checkbox, the
check order deciding the draw order where they overlap: seven from the French
SIA (the 1:1 000 000, 1:500 000 and 1:250 000, the Alps gliding chart, the
helicopter routes and the two en-route cruise charts), ENAIRE Spain, Naviair
Denmark and the Faroes, EANS Estonia, Isavia Iceland, Austro Control,
swisstopo, and the FAA sectional, TAC, helicopter and Caribbean charts. Each
says what it covers. Underneath
sit six base maps (OpenStreetMap, OpenTopoMap, Plan IGN, IGN Ortho, Google
Satellite, Bing Aerial).

Over France, a layer lays each aerodrome's VAC chart in place on the map,
placed from the chart's own printed graticule or, where it has none, from its
runway or its helicopter landing pad.

Click any feature for its details. Right-click anywhere (or press and hold on
a touch screen) for everything under the cursor, whatever the layer toggles
say: NOTAMs, METAR stations, aerodromes, navaids, airspaces, obstacles, SUP
AIP zones and SIGMETs, the radar echo and the aerodrome charts laid there,
each row highlighting its feature on hover and opening it on click. The same
menu copies the coordinates, adds, inserts or removes a route waypoint,
activates a leg, flies direct to the point, and opens the altitude profile of
the stack at that point.

The map view lives in the URL, on OpenStreetMap's slippy-map convention:
`#map=<zoom>/<lat>/<lon>[&layer=<id>][&charts=<id,id,...>]`. Any view is a
shareable link, chart stack included.

## Briefing

### Loading NOTAMs

Four ways, all landing on the same parser, so everything downstream behaves
the same:

- **Paste** a briefing into the box on the **NOTAMs** tab.
- **Load a file**, or open one into the application from elsewhere.
- **Fetch for the current map view.**
- **Fetch along the planned route**, within a corridor radius you choose.

The two fetches offer a choice of service, with no account to set up either
way:

| | SOFIA-Briefing (default) | autorouter |
|---------------|------------------------------|--------------------|
| Operator | French DSNA / SIA | autorouter.aero |
| Upstream | the French national AIS PIB | EUROCONTROL EAD |
| Credentials | anonymous | one application credential, held in the proxy |
| Selection | the route corridor as a geometry | aerodromes and FIRs along the track |
| Look-ahead | about 24 hours | 30 days |
| Server-side filtering | flight rules and level band | none |

Both brief the whole planned route, foreign airspace included. Requests go
through a small [proxy Worker](loxodrome-proxy/), because neither upstream sends
CORS headers and SOFIA needs headers a browser will not let a page set.

### What the parser reads

The standard ICAO fields (Q, A, B, C, D, E, F, G). Content ends at the first
blank line that is not followed by another section marker, since real
briefings wrap E) coordinate blocks and F)/G) items in blank lines. Output
from [SOFIA-Briefing](https://sofia-briefing.aviation-civile.gouv.fr/) and
[autorouter](https://www.autorouter.aero/notam) parses cleanly, in English or
French: the extractors are language-invariant, and a test pairs the France
NOTAMs of a bilingual world briefing by identifier to keep them that way.

A NOTAM is plotted from whichever geometry it carries, each in its own
colour:

- **Position** (red marker): DMS coordinates after `PSN`, `CENTRE`, `OBST`
  and the like. A nearby radius (`RADIUS`, `RAYON`, in NM, KM or metres) adds
  an orange circle.
- **Area** (orange polygon): three or more coordinates after `LATERAL
  LIMITS`, `LIMITES LATERALES`, `AREA`, `WI COORD`, `FLW COORDS` and their
  equivalents in other national styles, or a chain that simply closes on
  itself. A multi-area NOTAM becomes one entry per ring.
- **Qualifier line** (blue marker): the Q-line centre, used when nothing else
  matched. Its radius of influence draws on selection rather than always.

The DMS reader is forgiving: seconds optional, the hemisphere letter optional
after the digits, packed or spaced, implicit decimals. Features are drawn
largest first, so a click resolves to the tightest feature under the cursor.

### What a NOTAM is linked to

Ownership is the ICAO rule, not geometry: a NOTAM is filed under one
aerodrome or up to seven FIRs, and its Q-line scope says which. On top of
that, thirteen relationship mechanisms connect a NOTAM to what it concerns,
and each works in both directions: activation by designator, the airspace
named in the text, designator citations, aerodrome and runway references,
frequency changes, AIP supplements, navaids, obstacles, the trigger NOTAM and
the supplement it triggers, and the route corridor. A panel therefore always
lists its counterpart, even when that layer is switched off.

A NOTAM whose Q-code activates a known airspace hatches it for as long as its
validity reaches into the period being viewed. The French RTBA low-level
network and the SIA AIP SUP zones activate the same way, each on its own
published schedule, so one zone of a network can go quiet while its siblings
run on.

Six filter dimensions narrow the briefing: the fetched viewport, the route
corridor, the level band, the flight rules, the obstacles by height and
free text. The checklist NOTAMs stay off the list until the filters show
them. A NOTAM outside the period is not dropped, only demoted to its own
section of the list, where it stays readable and selectable. The whole
briefing prints as an A5 two-up bulletin.

## Route planning

The **Route** tab builds a route by typing identifiers and free coordinates
(`LFPL N48,8200/E2,62000 LFQB`), or from the map's right-click menu (a long
press on a touch screen), which adds a waypoint or inserts one into the leg
under it. Drag a waypoint to move it, or drag a leg to pull a new one out of
it (a long press first on a touch screen): either snaps onto an aerodrome, a
navaid or another waypoint within reach, the landing named above it while it
moves. An edit made on the map raises a chip at its foot that undoes it. Several
routes coexist, each in its own colour, an alternate sharing its trip's
hue.

Each leg gets a cruise altitude. Automatic legs are capped below any Class A
they cross, then snapped to the semicircular cruising-level table on the
leg's magnetic track. A leg you set by hand is never rewritten; it is flagged
instead when it disagrees with the table. Levels above the transition
altitude display and edit as flight levels, the transition altitude itself
coming from the AIP data of the aerodromes and airspaces along the route,
with a manual override. From there:

- **Navigation log**: cruise altitude and minimum safe altitude, magnetic
  course and heading, leg and remaining distance, still-air and
  wind-corrected time, estimated and actual times over, and the frequencies
  of the aerodromes and airspaces each leg crosses. It prints every route
  of the plan, on full A4 pages or as A5 cards side by side, split by
  measurement rather than by estimate.
- **Vertical profile**: distance against altitude, showing the terrain, every
  airspace band the route crosses, the planned altitude with the aircraft's
  own climb and descent gradients, the minimum safe altitude step line,
  corridor obstacles, forecast wind barbs, the freezing level, cloud layers
  and the NOTAM bands with their activation hatch. Pan and zoom by drag,
  wheel, pinch or the range sliders, and print it in landscape.
- **Corridor NOTAMs**: fetch the NOTAMs within a chosen radius of the route,
  and optionally narrow the whole briefing to that corridor.

Forecast winds resolve per leg from the winds-aloft model, under a per-leg
manual override; a level advisor scans the compliant levels for the fastest
one.

Routes save and load as YAML, anchored to identifiers where they exist and to
plain coordinates otherwise, with the planning settings and the flight
preparation alongside them. Terrain elevation comes from the application's own
tile mosaic, built from the public Copernicus and NASA elevation models and
served from the same worker as the chart tiles. A finished route can be handed to
SendFPL, a separate Android application, which uploads it to a Garmin
navigator after the pilot reviews it there.

## Flight preparation

The workbook is four pages over one aircraft and one plan:

- **Overview**: the dossier front sheet. A timeline over the aerodrome chain
  with estimated departure and arrival, ground times and the endurance limit;
  sunrise and sunset at each end point; the aircraft and pilot administrative
  checks.
- **Fuel plan**: taxi, trip, procedure and wind allowance, then the reserve
  as alternate, procedure, discretionary margin and final reserve. The final
  reserve is 45 minutes for night or IFR and 30 minutes only for VFR by day,
  night being derived from the timeline rather than a switch. When one tank
  will not do, it enumerates the stopover subsets and recommends the fewest
  refuels, and marks any stop that publishes no grade the aeroplane takes.
- **Mass and balance**: stations, fuel by tanked grade and density, takeoff,
  landing and zero-fuel points against the CG envelope, with the burn
  hyperbola drawn between them.
- **Performance**: takeoff and landing distances interpolated from the
  aircraft's own flight-manual figures, with surface, slope, wind and margin
  factors, judged against the declared distances published for each runway
  end.

Fifteen club aircraft data sheets ship with the application (Robin DR400
variants, Piper PA28 and PA28R, a Cirrus SR22), and generic sheets for common
club types, each from its manufacturer's flight manual alone (Cessna 152,
172S and 182T, Diamond DA20-A1, DA20-C1 and DA 40 NG, Elixir, Piper
PA-28-161 Cadet and PA-28-181 Archer II, Robin DR400/120, /140B and /160
by manual edition, the DR400/180 and the diesel DR400/155CDI, the 2018
editions covering the DR401, the /160 and /180 with their wing tanks, and
the twin Piper PA-34-200 Seneca, with its accelerate-stop distance and one
engine inoperative climb):
read-only, they are templates a Duplicate turns into your aircraft. The
editor adds your own: general data, stations and envelope, the performance
grid or its fitted coefficients, or the raw YAML. Sheets import and export
as YAML files.

Two pack buttons print the workbook: the four pages, or the full flight
dossier, which adds each trip's navigation log, radio and airspace schedule
and vertical profile, then the weather annex.

## Weather

Live weather is one switch in Settings, on by default, and every surface it
feeds refreshes on a shared minute tick:

- **METAR and TAF** from the NOAA Aviation Weather Center, per aerodrome in
  the panels and as flight-category dots with observed wind barbs on the map.
  A station opens its own panel whether or not it is a known aerodrome.
- **SIGMETs**, international and US, drawn as hazard polygons with the raw
  bulletin as the authority.
- **Winds and temperatures aloft** from the application's own forecast
  service, which ingests Météo-France's AROME and ARPEGE and ECMWF's IFS from
  their open data and chains them, AROME's 2.5 km grid first, to 15 days
  worldwide: station-model barbs on the map, per-leg planning wind in the
  navigation log, cloud layers and the freezing level on the profiles, and an
  isotherm and mean-sea-level isobars over the lattice. Open-Meteo serves the
  models the service does not carry, and stands in whenever it cannot answer.
- **Surface pressure charts** from the Deutscher Wetterdienst, with the fronts
  its forecasters draw: the latest North Atlantic-Europe analysis and the
  forecasts up to four days ahead, under CC BY 4.0.
- **Precipitation radar** from EUMETNET OPERA, under CC BY 4.0: the
  maximum-reflectivity composite of Europe's ground radars on a 1 km grid
  every 5 minutes, or the rain-rate composite on a 2 km grid every 15 minutes,
  looped over the last half hour to two hours, the frame's age always shown.
  It is supplementary situational awareness outside the regulated briefing,
  and the alerts never read it.
- **TEMSI and WINTEM charts**, listed per zone from the Météo-France catalog
  through the SOFIA relay. The links are tokenised and expiring, so they are
  listed fresh and never stored or rehosted.

The weather briefing prints on its own: the METAR and TAF cards, then the
latest DWD analysis, with the DWD forecast near the flight while no TEMSI
covers it yet, then the TEMSI and WINTEM charts relevant to the planned
flight.

## In flight

The navigation mode is the flight mode; there is no separate configuration.
One toolbar button starts the flight, and while it runs the screen stays
awake, the controls grow to a 44 px touch target, the theme follows civil
night at the aircraft's own position, and the route is locked on the map: a
drag that starts on a waypoint or a leg pans the map, and the right-click or
long-press menu's Move waypoint frees one waypoint for one drag (a setting
turns the lock off).

- **Recording** the GPS trace, with the in-flight readout over the map: the
  frequency in force and the next waypoint, then the heading to steer, the
  track, the ground speed, the GPS altitude and the arrival time, each cell
  cycling through its alternatives on a tap.
- **The live navigation log** stamps each waypoint's first crossing as its
  actual time over, freezes the rows behind it the way a hand-kept log does,
  and re-estimates only the leg being flown. The radio and airspace schedule
  stamps its own crossings beside the plan.
- **The contact chain** resolves the frequency in force from the departure
  aerodrome, through the controlled, radio-mandatory and information sectors
  the route crosses, to the destination, and optionally the nearest open
  aerodrome overflown.
- **Airspace alerts** grade a zone by the action it requires of the pilot,
  not by its type: avoid, clearance, radio, transponder or caution, read from
  the entry conditions the AIP publishes for each traffic category. They
  evaluate the position and a dead-reckoned lookahead against the airspaces,
  the SUP AIP zones and the NOTAMs with geometry. They are advisory, and
  worded that way: they state the fact and the published requirement, never a
  manoeuvre.
- **Terrain awareness** shades the ground within 1 000 ft of the aircraft's
  GPS altitude in two tiers, and alerts on the terrain and obstacles along the
  path a minute ahead. It is an aid to situational awareness only, not a
  certified terrain awareness and warning system (TAWS).
- **Direct-To** reroutes from the present position as a route of its own,
  appended to the plan and flown from there, the plan itself left as it was.
- **A plan of several routes is flown one route at a time**, the handover
  triggered by arrival rather than landing, so a touch-and-go keeps its
  place.
- **Afterwards**: replay with a playhead from a strip on the map, marked
  with the flight's events, a vertical profile of the recorded
  trace, and export as GPX, IGC or KML. Traces import in those three formats
  and in the KMZ container Google Earth writes. The IGC file declares itself
  a non-approved recorder, so it serves a debriefing and not a badge claim.

Recorded flights collect in the **flights library**, a carnet-shaped table of
dates, aerodromes, block times, landings and night time, derived from the
traces and re-derivable whenever the detectors improve. It is an aid to the
logbook, never one: the columns a pilot must declare are absent, and there is
no currency arithmetic. Its CSV export is shaped to transcribe row by row
into an EASA Part-FCL logbook, leaving those declared columns empty on
purpose. Plans are remembered beside the flights, and a stored plan can be
activated into the workspace.

## Install and offline

The application is an installable PWA. Installed, it starts and runs with no
network: the shell, the datasets, the terrain and the map tiles you have
already seen are cached. Live safety data never is. There are no offline
NOTAMs, no offline METAR, TAF or SIGMET and no offline winds, by design; a
stale briefing is worse than an absent one.

Terrain for a plan can be pinned deliberately: one action downloads every
tile within the corridor of every route, so the minimum safe altitudes,
heights above ground and alert terrain still answer with no network.

A new version and a newly effective AIRAC cycle each raise their own banner
rather than reloading under you.

## The Android app

The same application ships as an Android app, a Capacitor shell around the
same build. It adds what a browser cannot promise:

- **Offline chart packs.** A whole chart layer downloads as one archive and
  is then served locally, resumable and cancellable, from the offline data
  manager the Layers tab opens. So does the Plan IGN base map, IGN's map
  under the Licence Ouverte, over France and its overseas territories down to
  zoom level 13; closer in, it is enlarged offline and loaded from IGN
  online. Browsers hold that storage as reclaimable quota, so the download is
  offered only in the app; a pack already on disk serves its map everywhere.
- **Offline AIP documents.** The French VAC atlas, for the current and the
  next cycle, and the supplements in force, in French and in English, download
  as document packs the same way, and open in the phone's own PDF viewer.
- **A recording that survives.** A foreground service owns the GPS and
  journals every fix, so backgrounding, screen-off and even swiping the app
  away do not lose the flight.
- **Print, share and open-with.** Printing goes through Android's own print
  framework, exports go to the share sheet, and the app appears in "Open
  with" for the files it understands.

The app downloads its aeronautical datasets from loxodrome.fr at the first
start, then asks at each start whether newer ones are published, and offers
each update with what it brings and its size: the Thursday SUP AIP list, a
new AIRAC cycle, the day's raptor zones.

It is built from this repository (`npm run android:apk`). Its Google Play
releases, now in testing, come from the Android release workflow,
`.github/workflows/android-release.yml`.

## Privacy

There is no tracking, no analytics and no advertising, and nothing requires
an account. Routes, aircraft, the flight preparation with the pilot details,
settings and recorded flights live in the browser's own storage on your
device, and the reset in the Settings tab erases them. An optional account,
signed into with a code received by e-mail, syncs flight plans, flights with
their traces, aircraft and pilot details between your devices through the
[account service](account-api/), which keeps Cloudflare's request log, IP
addresses included, for 7 days. The account can be
[deleted](https://loxodrome.fr/account-deletion.html) at any time.

Map tiles and the raster charts come from their own tile servers, as with any
web map. Past those, the NOTAM fetches, METAR, TAF and SIGMET, the
precipitation radar, the weather-chart PDFs for the printed dossier, the
DWD analyses and, when the document archive cannot supply one, a French VAC
plate go through the same small [proxy Worker](loxodrome-proxy/), which
exists because the upstreams send no CORS headers. Forecast winds go to the
[forecast service](loxodrome-nwp/), a route's legs as soon as it has two
waypoints while Live weather is on, and directly to Open-Meteo for a model
the service does not carry, a day more than a week past, or while the service
cannot answer; the DWD forecast charts go directly to www.dwd.de. The proxy
worker holds the one autorouter credential server-side and handles SOFIA's
session cookie itself, so no cookie is ever set on or read from the browser. It
applies a rate limit and a short response cache, and it logs its own failures
without ever recording request bodies, cookies, tokens or client addresses.

The site itself is served by GitHub Pages through Cloudflare's network, and
every loxodrome.fr address asks browsers that implement Network Error Logging
to report failed connections to Cloudflare.

The [privacy policy](https://loxodrome.fr/privacy.html) is the complete
statement, request by request, and applies to the Android app as well.

## Languages

The interface is in English and French, complete in both: the French catalog
is a structural mirror of the English one and the build fails on a missing
key. The language follows the browser until you choose one. Downloaded
bilingual content, the AIP SUP subjects, the SOFIA NOTAM texts and the SIA
free-text remarks, follows the interface language by default and can be
pinned to either.

## Data sources

| Source | Contents |
|--------|----------|
| [SIA AIXM 4.5 (France)](https://www.sia.aviation-civile.gouv.fr/) | airspaces, obstacles, aerodromes and their directory entries, navaids, protected sites |
| [NATS AIXM 5.1 (UK)](https://nats-uk.ead-it.com/cms-nats/opencms/en/Publications/digital-datasets/index.html) | airspaces, obstacles, aerodromes and their directory entries, navaids |
| [ENAIRE AIXM 5.1 (Spain)](https://aip.enaire.es/AIP/DatosDigitales-en.html) | airspaces, obstacles at or above 30 m AGL, aerodromes and their contacts, navaids, chart links |
| [skeyes eAIP (Belgium & Luxembourg)](https://ops.skeyes.be/html/belgocontrol_static/eaip/eAIP_Main/html/index-en-GB.html) | airspaces, significant en-route obstacles, aerodromes and heliports with their directory entries and chart links, navaids, bird areas, AIP supplements |
| [DFS AIXM 5.1.1 (Germany)](https://aip.dfs.de/datasets/) | airspaces, obstacles, aerodromes and their directory entries, navaids, chart links |
| [Austro Control (Austria)](https://www.austrocontrol.at/en/pilots/pre-flight_preparation/aim_products) | airspaces, obstacles, aerodromes, navaids, chart links |
| [LVNL open data (Netherlands)](https://geoportaal.lvnl.nl/) | airspaces, aerodromes, navaids |
| [LFV Digital AIM (Sweden)](https://daim.lfv.se/echarts/dronechart/API/) | airspaces, aerodromes and heliports, navaids and VFR reporting points, en-route obstacles (CC BY 4.0) |
| [Sakaeronavigatsia AIXM 5.1.1 (Georgia)](https://ais.airnav.ge/en/aip-dataset) | airspaces, aerodromes and their directory entries, navaids |
| [FOCA obstacle register (Switzerland)](https://www.bazl.admin.ch/de/digitale-luftfahrthinderniskarte) | obstacles |
| [Fintraffic ANS (Finland)](https://www.ais.fi/eaip/) | airspaces, aerodromes and en-route navaids from the eAIP, obstacles at or above 100 m AGL (the AIP's Area 1 set) |
| [Irish Aviation Authority obstacle registers (Ireland)](https://www.iaa.ie/commercial-aviation/airspace/air-navigation-obstacles) | obstacles at or above 100 m AGL (Area 1), and those below it the IAA deems safety significant |
| [open flightmaps OFMX (Italy)](https://openflightmaps.org/) | airspaces, aerodromes, navaids, protected sites (community-maintained, not the Italian AIP) |
| [ROMATSA AIP Romania](https://www.aisro.ro/) | airspaces (ENR 2.1, 5.1, 5.2 and each aerodrome's AD 2.17), en-route navaids and the significant points of ENR 4.4, aerodromes and heliports (AD 2, AD 3), all read out of the PDF AIP's tables, obstacles at or above 100 m AGL (the Area 1 data set), chart links |
| [Naviair AIM (Denmark, Faroe Islands, Greenland)](https://aim.naviair.dk/) | chart links, the VFR Flight Guide's visual approach charts first |
| eAIP packages (Slovakia, Ireland, Serbia & Montenegro, Kosovo, Iceland) | airspaces (their aerodromes' control zones included), aerodromes with their runways, declared distances and frequencies, en-route navaids (Kosovo publishes none), the significant points of ENR 4.4 and Ireland's visual reporting points, and the ENR 5.4 obstacles of Slovakia, Serbia & Montenegro and Iceland; Iceland's for non-commercial use only, which this application is |
| eAIP packages, eighteen States | links to every aerodrome's AIP page and charts, the visual approach chart first, where each publisher serves them |
| [SIA AIP SUP (France)](https://www.sia.aviation-civile.gouv.fr/) | temporary supplement zones and their activation schedules, parsed from the PDFs |
| [EUROCONTROL pruatlas](https://github.com/euctrl-pru/pruatlas) | FIR / UIR boundaries worldwide |
| [FAA AIS (United States)](https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services) | ARTCC, R/P/D/MOA/W/A, Class A to E, aerodromes, navaids, obstacles at or above 500 ft AGL, chart links |
| [FAA Order JO 7360.1](https://www.faa.gov/regulations_policies/orders_notices/index.cfm/go/document.current/documentNumber/7360.1) | aircraft type designators |
| [OurAirports](https://ourairports.com/) | worldwide aerodrome baseline |
| [NOAA AWC](https://aviationweather.gov/) | METAR and TAF stations, SIGMETs (live) |
| [Météo-France](https://meteo.data.gouv.fr/) AROME 0.025° and ARPEGE 0.1° | winds, temperatures, heights and cloud cover at sixteen pressure levels, and the surface wind, gusts, temperature and pressures, ingested by the forecast service (live, Licence Ouverte 2.0) |
| [ECMWF](https://www.ecmwf.int/en/forecasts/datasets/open-data) IFS 0.25° | the same worldwide to 15 days at eight pressure levels, the cloud cover derived from the relative humidity, ingested by the forecast service (live, CC BY 4.0) |
| [Open-Meteo](https://open-meteo.com/) | the forecast models the service does not carry (UKMO, ICON, GFS and HRRR), and the fallback when it cannot answer (live, CC BY 4.0) |
| [Deutscher Wetterdienst](https://www.dwd.de/) | surface pressure charts with fronts, the analyses and the forecasts (live, CC BY 4.0) |
| [EUMETNET OPERA](https://eumetnet.github.io/openradardata-documentation/) | precipitation radar composites, maximum reflectivity and rain rate (live, CC BY 4.0) |
| [Copernicus DEM](https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model) GLO-30 and GLO-90 | ground elevation, re-tiled by this project (live, cached) |
| [NASADEM](https://www.earthdata.nasa.gov/) | ground elevation where Copernicus is withheld (live, cached) |

The raster charts come from the SIA, ENAIRE and the FAA, plus Naviair, EANS,
Isavia, Austro Control and swisstopo, and are served as tiles. The FAA charts
are public domain and the French ones are under Licence Ouverte; the rest
carry their publishers' own terms.

Every source's terms are read at the publisher's own document before its data
is committed, and the in-app **About** dialog prints what was read, along
with the effective dates and feature counts of everything bundled. That
reading is also why some pipelines exist without shipping: Czechia, Poland,
Hungary, Portugal, Slovenia, Bosnia-Herzegovina, Albania, Estonia, Latvia
and Norway are implemented and tested, and their data is withheld pending
each publisher's consent.

Most publishers release the next AIRAC cycle about a month early. When they
do, the application ships it alongside the current one and switches over at
the effective time, offering a reload if that happens mid-session.

## Development

Node 26 and, for the dataset tools, Go 1.27. The datasets in `public/data/`
are committed, so the application runs without the Go tools.

```sh
npm install
npm run dev        # http://localhost:5173
npm run dev:notam  # the NOTAM Viewer, at http://localhost:5173/notam/
npm run verify     # the full gate: lint, i18n lint, check, test, both builds
npm run build      # svelte-check, then build to dist/
npm run check      # svelte-check (types + Svelte)
npm test           # the Vitest suite
npm run lint       # ESLint + Stylelint
npm run lint:i18n  # the localisation rules
npm run android:apk    # the Android debug build
npm run android:bundle # the full gate, then the release bundle
```

The Go tools under `cmd/` regenerate the datasets. Each writes its rows plus
a `.meta.json` sidecar carrying the publisher's effective date, the row
counts and the bounding box the application gates its on-demand loading on:

| Tool | Reads | Writes |
|------|-------|--------|
| `airports` | OurAirports | `airports.json` |
| `fr` | SIA AIXM 4.5 | `fr-{airspaces,obstacles,airports,navaids,nature,aerodrome-facilities}.json` |
| `uk` | NATS AIXM 5.1 | `uk-{airspaces,obstacles,airports,navaids,aerodrome-facilities}.json` |
| `es` | ENAIRE AIXM 5.1, AIP SUP listing, AIP viewer | `es-{airspaces,obstacles,airports,navaids,aerodrome-facilities,supaip,adcharts}.json` |
| `be` | skeyes eAIP HTML | `be-{airspaces,obstacles,airports,navaids,nature,supaip,aerodrome-facilities}.json` |
| `de` | DFS AIXM 5.1.1 | `de-{airspaces,obstacles,airports,navaids,adcharts,aerodrome-facilities}.json` |
| `at` | Austro Control KML + AIXM 5.1.1 | `at-{airspaces,obstacles,airports,navaids,adcharts}.json` |
| `nl` | LVNL ArcGIS | `nl-{airspaces,airports,navaids}.json` |
| `se` | LFV Digital AIM WFS | `se-{airspaces,airports,navaids,obstacles}.json` |
| `ge` | Sakaeronavigatsia AIXM 5.1.1 | `ge-{airspaces,airports,navaids,aerodrome-facilities}.json` |
| `ch` | FOCA obstacle register (AIXM) | `ch-obstacles.json` |
| `fi` | Fintraffic ANS Area 1 (CSV) | `fi-obstacles.json` (the airspace and navaids are `eaip`'s) |
| `it` | open flightmaps OFMX | `it-{airspaces,airports,navaids,nature}.json` |
| `ro` | ROMATSA PDF AIP | `ro-{adcharts,obstacles,airspaces,navaids,airports,aerodrome-facilities}.json` |
| `dk` | Naviair AIM document tree | `dk-adcharts.json` |
| `eaip` | generated eAIP packages | `{sk,ie,rs,xk,fi,is}-{airspaces,airports}.json`, `{sk,ie,rs,fi,is}-navaids.json`, and every cohort State's `<cc>-adcharts.json`, Sweden's and the Netherlands' included |
| `supaip` | SIA AIP SUP listing + PDFs | `fr-supaip.json` |
| `adcharts`, `ukcharts` | SIA and NATS eAIP | `fr-adcharts.json`, `uk-adcharts.json` |
| `pruatlas` | EUROCONTROL pruatlas | `pruatlas-firs.json` |
| `faa` | FAA AIS | `faa-{airspaces,airports,navaids,obstacles}.json`, `us-adcharts.json` |
| `fuel` | SIA VAC plates + the AD 2.4 entries | `fr-fuel.json` |
| `vacphones` | SIA VAC plates | `fr-vacphones.json` |
| `metar` | NOAA AWC station crawl | `metar-stations.json` |
| `designators` | FAA Order JO 7360.1 (PDF) | `faa-designators.json` |

Two more are one-off maintenance tools: `bbox` splices a bounding box into a
sidecar that predates the field, and `geoid` generates the bundled EGM96
lattice. And `nwp` writes no dataset at all: it is the forecast ingest the
`loxodrome-nwp` service runs in its container, decoding the models' GRIB2
files in pure Go (`internal/grib2` over the CCSDS decoder `internal/aec`, both
checked bit for bit against libaec and GDAL) into the archives the service
reads, and comparing its answers with Open-Meteo's.

What the commands share lives in `internal/`: `aip` (source reading, AIRAC
slot resolution, JSON writing), `aixm5` (the AIXM 5.1 decoder behind eleven
of them), `aixm5build` (the row builders every AIXM publisher shares), `eaip`
(the eAIP HTML reading `be` and `eaip` share), `geodesy`, `firarcs`,
`overlay`, and `aec`, `grib2` and `nwp` for the forecast ingest. Test them with
`go test ./cmd/... ./internal/...`.

Every public dataset refreshes on a schedule through GitHub Actions, and a
refresh redeploys the site. The French AIXM sets need the proprietary SIA
export and are rebuilt by hand, as is the FAA designator list, which follows
its own yearly edition.

### The second application

The repository builds a second application from the same `src/lib`: the **NOTAM
Viewer** (`notam.html` + `src/notam/`), which carries the briefing half and
nothing else. No routes, no navigation, no weather, no aircraft. It is
published inside this site at `/notam/` and reads the same `public/data/`, so
the parser, the datasets and the symbology are never maintained twice. Its own
address, `notam-viewer.net`, is served from that path by the worker in
`notam-viewer-net/`.

### The workers

Four self-contained sub-projects, each with its own README and test suite and
each deployed by hand: `loxodrome-proxy/` (the CORS bridge in front of the NOTAM
and weather services and the VAC plates), `loxodrome-nwp/` (the forecast
service: the ingest that turns each AROME, ARPEGE and IFS run into archives as
its files land, and the API the application reads them through),
`account-api/` (the optional account and sync service) and `notam-viewer-net/`
(the mask described above).

## Limitations

- Coordinate extraction is heuristic: the E) section is not standardised.
  Most French and EASA-country NOTAMs parse cleanly; outliers sometimes do
  not.
- Airspace coverage is the AIPs of France, the UK, Spain, Germany, Austria,
  Belgium and Luxembourg, the Netherlands, Sweden, Finland, Iceland, Georgia,
  Slovakia, Ireland, Serbia and Montenegro and Kosovo, the US Class and
  special-use airspace, Italy through the community open flightmaps data, and
  the FIR and UIR boundaries worldwide. Elsewhere only the FIR ring is drawn.
  Ten more States are implemented and withheld pending consent, and Canada
  publishes no free airspace product at all.
- Obstacle data covers France, the UK, Spain, Germany, Austria, Switzerland,
  Finland, Sweden, Ireland, Iceland, Slovakia, Serbia and Montenegro,
  Romania, Belgium and Luxembourg, and the US, each at the threshold its
  publisher files.
- AIP supplement deep links cover the French SIA and the Belgian eSUP. Other
  AIPs are detected but not linked.
- Country datasets load on demand by area: a country's rows arrive when the
  map, a route or a loaded NOTAM reaches it.
- A NOTAM that defines several polygons at different flight levels draws each
  polygon, but the level filter treats them as one band.
- Offline chart and base-map packs and a recording that survives being
  backgrounded are Android-only. There is no iOS application.
- The interface exists in English and French only.
- This is one person's project, published in the hope it is useful, with no
  warranty and no support commitment.

## License

MIT, &copy; 2026 David du Colombier. See [LICENSE](LICENSE).
