/* The Navigation tab: live GPS recording, on-map replay, GPX import/export,
 * and the trace vertical profile. */

export const navigation = {
	intro:
		'Share your position to record a trace, then replay it on the map and in the vertical profile.',
	position: 'Flight',
	aircraft: 'Aircraft',
	trace: 'Trace',
	replay: 'Replay',
	/* The flight framing (the toolbar flight button + the tab's primary
	   action): pilots start, resume or add to a FLIGHT; the trace vocabulary
	   stays on the artifact operations (add to this trace, close, export). */
	start: 'Start flight',
	/* The toolbar pill's short label; start / stopFlight above carry the
	   full wording in the title and aria. */
	fly: 'Fly',
	stop: 'Stop',
	stopFlight: 'Stop the flight',
	stopConfirm: 'Stop the flight?',
	/* What the flight button does with a stopped recording
	   (state/flightAction): the pill reads resume while a tap would resume
	   one stopped in flight, resumeFlight is its full wording and the
	   question's answer, newFlight the other answer. */
	resume: 'Resume',
	resumeFlight: 'Resume flight',
	newFlight: 'New flight',
	/* The Flight page's two choices over a stopped trace: the decision's
	   own action first, the other second (docs/nav-live.md). */
	resumeFlightTip: 'Resume the recording and keep this trace.',
	newFlightTip: 'Start a new recording in place of this trace.',
	appendTrace: 'Add to this trace',
	appendTraceTip: 'Record the next flight at the end of this trace.',
	/* The Flight page's line naming the loaded trace: what it is, then what
	   the flights library holds of it (nav/flightStart.ts,
	   state/navRecording). Times are UTC. */
	traceIs: {
		inFlight: (time: string) => `Recording stopped in flight at ${time}.`,
		slow: (time: string) =>
			`Recording stopped at ${time} at low speed, away from any known aerodrome.`,
		ground: (time: string) => `Recording stopped at ${time}, before any takeoff.`,
		landed: (time: string) => `Landed at ${time}.`,
		imported: (name: string) => `Imported file: ${name}.`,
		importedUnnamed: 'Imported trace.',
		library: (date: string) => `Flight of ${date}, from the flights library.`,
		loaded: 'Loaded trace.',
	},
	traceIn: {
		filed: 'In the flights library.',
		failed: (detail: string) => `Storing it on this device failed: ${detail}`,
		noTakeoff: 'The flights library keeps no trace without a takeoff.',
		noClock: 'The flights library keeps no trace without time stamps.',
		unsaved: 'Not in the flights library.',
	},
	addAgain: 'Add to the flights library again',
	/* The summary card's head when the trace holds several flights (an
	   added leg): the card is the last one's. */
	flightOfFlights: (n: string, of: string) => `Flight ${n} of ${of}`,
	/* The question when the recording stopped in a way only the pilot can
	   read: in flight some time ago, slow away from any known aerodrome, or
	   before any takeoff. The time is the last fix, in UTC. */
	resumeAsk: {
		airborne: (time: string) =>
			`The recording stopped in flight at ${time}. Resume it, or start a new flight?`,
		slow: (time: string) =>
			`The recording stopped at ${time} at low speed, away from any known aerodrome. Resume it, or start a new flight?`,
		ground: (time: string) =>
			`The recording stopped at ${time}, before any takeoff. Resume it, or start a new flight?`,
	},
	/* Asked before a new flight, an opened file or a library load replaces
	   a trace the flights library does not hold, keyed by the reason
	   (nav/flightStart.ts); one the library holds is replaced in silence. */
	discard: {
		noTakeoff: 'Discard the loaded trace? It holds no takeoff, so the flights library does not keep it.',
		noClock: 'Discard the loaded trace? It carries no time stamps, so the flights library cannot keep it.',
		unsaved: 'Discard the loaded flight? It is not in the flights library.',
	},
	discardAction: 'Discard',
	/* The startup line under Start: a finished flight is not redrawn on
	   the map, it is a row in the flights library. */
	lastFlightFiled: (when: string) => `Last flight ${when}, in the flights library.`,
	recording: 'Recording',
	/* The automatic stop after landing (docs/nav-live.md): the countdown on
	   the strip and the tab, its escape, the preference and the post-fire
	   note. */
	autoStopEnable: 'Stop the recording automatically after landing',
	autoStopTip: (min: string) =>
		`After landing, once the aircraft has been stationary for ${min} min, the recording stops by itself and the trace is kept. A countdown shows first, with a button to keep recording. Moving again postpones it, and taking off again cancels it. Nothing arms before a landing, so a wait at the holding point never ends a recording.`,
	autoStopLabel: 'Automatic stop countdown',
	autoStopCountdown: (time: string) => `Recording stops in ${time}`,
	autoStopKeep: 'Keep recording',
	autoStopKeepTip: 'Cancel the automatic stop for this landing. A later takeoff and landing arm it again.',
	autoStopNote: (time: string) => `Recording stopped automatically at ${time}Z.`,
	/* The native background recording (the Android app; docs/android.md):
	   the foreground-service notification handed to the shell at the
	   recording start, the tab's reassurance line, the location disclosure
	   that precedes the first permission prompt, and the
	   battery-optimisation offer. */
	bgNotifTitle: 'Flight recording',
	bgNotifText: 'Recording the GPS trace.',
	bgNote: 'Recording continues with the app in the background or closed. Stop it here or from the notification.',
	/* Its web counterpart: the same question answered the other way, and the
	   answer a pilot cannot see for themselves (the trace simply gains a gap). */
	fgNote:
		'Recording needs this page in the foreground: switching apps or locking the device pauses the fixes until you come back. The screen is kept awake meanwhile.',
	/* The disclosure Google Play asks for before the runtime location prompt:
	   why the application needs the position, what it reads, and what becomes
	   of it. Shown once, on the first flight start. */
	locationDisclosure:
		'Loxodrome reads your precise position to record the flight trace, follow the route and warn you about the airspace ahead. The recording continues with the screen off or the application in the background, and its notification stays up for as long as it runs. Your position is written to the trace on this device and is not transmitted: to show the terrain around the aircraft, the application fetches elevation tiles a few kilometres wide from its server. If you sign in to the optional account, it uploads your recorded flights, traces included, to sync them between your devices.',
	locationAgree: 'Agree',
	/* The battery-optimisation offer sends the pilot to the system settings
	   list: the one-tap exemption dialog needs a permission Play reserves for
	   applications a foreground service cannot serve, which this one is not. */
	bgBatteryAsk:
		'Some phones interrupt the GPS recording when the screen is off or the application is in the background. Open the system battery settings to lift the restriction for Loxodrome?',
	bgBatteryAction: 'Open settings',
	bgBatteryHint: 'Battery optimisation may interrupt background recording.',
	bgBatteryFix: 'Open battery settings',
	aircraftSymbol: 'Aircraft symbol',
	plane: 'Aeroplane',
	helicopter: 'Helicopter',
	glider: 'Glider',
	showTrace: 'Show trace on map',
	follow: 'Follow aircraft',
	followTip:
		'Keeps the aircraft centred on the map. Panning the map pauses it. The on-map button resumes it.',
	recenter: 'Recentre on the aircraft',
	vector: 'Trajectory vector',
	vectorTip: 'Projected position at 2, 3, 5 and 10 min at the current ground speed.',
	groundSpeed: 'Ground speed',
	track: 'Track',
	trackTip: 'Magnetic track over the ground.',
	altitude: 'GPS altitude',
	altitudeTip: (datum: string, sep: string) =>
		`GNSS altitude above mean sea level. The device reports ${datum}, so ${sep}. It is not an altimeter reading and must not be flown as one.`,
	/** What the device is reporting, named in the tooltip. */
	altDatumSource: {
		ellipsoid: 'height above the WGS84 ellipsoid',
		msl: 'an altitude already above mean sea level',
	},
	/** What was done about it, completing the sentence above. */
	altDatumCorrection: {
		applied: (ft: string) => `the geoid separation of ${ft} ft is applied`,
		none: 'no correction is applied',
	},
	/** How the profile caption names the datum in force. */
	altDatumApplied: {
		ellipsoid: 'geoid-corrected from the WGS84 ellipsoid',
		msl: 'as reported by the device',
	},
	profileDatum: (datum: string) =>
		`Altitude: GNSS above mean sea level (${datum}). Not an altimeter reading.`,
	/* The screen form of the same statement. The full sentence wraps to a
	   paragraph in a docked header and swallowed the chart on a phone, so
	   screen keeps the two things that matter (GNSS, referenced to MSL, and
	   not an altimeter reading) on one line, with the provenance on the
	   tooltip; paper prints the sentence in full, where the profile is a
	   record and there is room for it. */
	profileDatumShort: 'GNSS altitude (MSL), not an altimeter reading',
	elapsed: 'Elapsed',
	timeOfDay: 'Time',
	unlock: 'Unlock',
	accuracy: 'Accuracy',
	waitingFix: 'Waiting for a GPS fix',
	/** The in-flight strip over the map (NavStrip). */
	stripLabel: 'In-flight readout',
	stripCollapse: 'Collapse the in-flight readout',
	stripExpand: 'Expand the in-flight readout',
	stripHide: 'Hide the in-flight readout',
	stripShow: 'Show the in-flight readout',
	copyFreq: (unit: string) => `Copy the ${unit} frequency`,
	gpsDegraded: 'Position degraded',
	gpsDegradedTip:
		'The last fix is several seconds old, or its accuracy is poor. Every live value is frozen at that fix.',
	gpsLost: 'Position lost',
	gpsLostTip:
		'No position received for over 15 seconds. The aircraft symbol and every live value are frozen at the last fix, and the trajectory vector is not drawn.',
	play: 'Play',
	pause: 'Pause',
	prevEvent: 'Previous event',
	nextEvent: 'Next event',
	eventJumpTip:
		'Jump between recorded flight events: takeoff, landing, waypoint passages, airspace boundaries.',
	replaySlider: 'Replay position',
	/* The replay strip on the map (components/ReplayStrip.svelte): its
	   close, which folds it into a chip (replayShow) and leaves the trace
	   loaded, the speed button's name (it shows the multiplier alone) and
	   the scrubber's spoken position. */
	replayHide: 'Hide the replay controls',
	replayShow: 'Show the replay controls',
	speedNow: (x: string) => `Playback speed ${x}`,
	replayPosition: (p: { clock: string | null; elapsed: string; total: string }) =>
		`${p.clock ? `${p.clock}, ` : ''}${p.elapsed} of ${p.total}`,
	traceStart: 'Trace start',
	duration: 'Duration',
	distance: 'Distance',
	points: 'Fixes',
	exportIgcNoTime: 'This trace carries no UTC time, which IGC states: it exports as GPX.',
	exportTrace: (format: string): string => `Export ${format}`,
	exportTraceOwn: 'Export the trace',
	igcDatumEllipsoid: 'Height above the WGS84 ellipsoid',
	igcDatumEllipsoidHint: 'What the IGC specification defines, and what approved recorders write.',
	igcDatumMsl: 'Altitude above mean sea level',
	igcDatumMslHint: 'What XCSoar and other software loggers write instead.',
	igcDatumQuestion:
		'This IGC file does not state what its altitudes are measured from. The two readings differ by about 150 ft over France.',
	igcDatumTitle: 'Altitude reference',
	importFailed: 'Could not read that trace file.',
	importTrace: 'Import trace',
	importTraceTip: 'Read a trace back in: GPX, IGC, KML or KMZ.',
	importTraceRecording: 'Stop the flight before importing a trace.',
	closeTrace: 'Close',
	closeTraceTip: 'Close the loaded trace. A flight in the flights library stays there.',
	closeTraceRecording: 'Stop the flight before closing its trace.',
	/* One wording for the surface, the tab button that opens it and the
	   detail panel's back arrow (t.detail.backToTraceProfile). */
	profileTitle: 'Trace vertical profile',
	/* The header hop between the two profile windows (labels reuse
	   t.tabs.route / trace above; this is the switch's aria). */
	profileSwitchAria: 'Route or trace profile',
	noTrace: 'No trace recorded yet.',
	contactMap: 'Highlight the current and next airspace to contact on the map',
	/* Both name the frequency, not a bare "current / next": the band sets them
	   beside the next WAYPOINT, and an unqualified "Next" there is the one label
	   that does not say what it is the next of. */
	contactCurrent: 'Current frequency',
	contactNext: 'Next frequency',
	/** The phone band's transient handover line, where the full label costs
	 *  the width the lead figure needs. */
	contactNextShort: 'Next',
	contactBoundary: 'Next change',
	contactBoundaryTip: 'Distance, time and clock to the next contact change: an airspace boundary, or the field you are landing at.',
	contactNone: 'No unit to contact along this route.',
	contactNoFix: 'Waiting for a position.',
	/* The overflown aerodrome: the strip's one position-resolved cell
	   (state/navOverflight), and the Navigation-tab checkbox gating it. */
	contactOverflight: 'Overflown aerodrome',
	overflightFreq: 'Show the frequency of the aerodrome flown over',
	overflightFreqTip: (nm: string) =>
		`Adds to the in-flight readout the nearest aerodrome with a published frequency within ${nm} NM of the aircraft, resolved from the GPS position rather than from the planned route. The departure and destination of the route being flown are not repeated.`,
	navlog: 'Navigation log',
	navlogTip:
		'Stamps the actual time over each waypoint from takeoff, revises the estimates at the live ground speed, and follows the nav-log radio schedule, all at the position projected onto the planned route.',
	bearing: 'Bearing',
	bearingTip: 'Magnetic bearing from the aircraft to the active waypoint.',
	xtk: 'Cross-track',
	xtkTip: 'Distance off the planned track and the side the aircraft is on. The correction is the other way.',
	xtkLeft: 'L',
	xtkRight: 'R',
	onCourse: 'on course',
	/* The in-flight band's cells (docs/nav-live.md "The in-flight strip"):
	   the heading to steer and the readings a tap cycles to. The abbreviations
	   themselves (MH, BRG, DTK, AGL, MSA, ETE) stay locale-invariant Doc 8400
	   literals in the markup; these are their spelled-out tooltips. */
	headingTip:
		'Magnetic heading to steer to the active waypoint: the bearing from the aircraft, corrected for the forecast wind on this leg at the planned true airspeed.',
	dtkTip: 'Desired track: the planned magnetic course of the leg being flown, as the navigation log prints it.',
	aglTip:
		'Height above the ground under the aircraft, from the terrain model: the GPS altitude less the ground elevation.',
	msaLegTip:
		'Minimum safe altitude of the leg being flown, the navigation log’s MSA column: terrain and obstacles within the corridor, plus the margin.',
	msaLegTipPartial:
		'Minimum safe altitude of the leg being flown, computed without the obstacle data of some countries, which is being read again: it may be higher than shown.',
	navlogEteTip: 'Time to the destination at the live ground speed.',
	destination: 'Destination',
	/** The reading a tap shows next (the ring cue's accessible name). */
	ringNext: 'Show the next reading',
	/* The target cell's position reading (nav/positionRef.ts). */
	positionReading: 'Position',
	positionReadingTip:
		'Where you are, from the nearest reference the charts name: overhead it within 1 NM (OHD), its direction from 1 to 3 NM, then the distance too.',
	/** The next contact's lead, on the cell: "in 8.6 NM · 6 min". */
	contactIn: (lead: string) => `in ${lead}`,
	/** The overflown field's short label, beside its name. */
	contactOverShort: 'Overflown',
	contactHandoverTip:
		'Frequency to set before the next boundary, with the distance and time left to it.',
	freqMore: 'Hold to see every frequency at this unit. Each copies on a tap.',
	/** The plan-only muting, in the width a cell can spare. */
	planOnlyShort: 'plan',
	navlogTakeoff: 'Takeoff',
	navlogTakeoffBeforeTrace: 'before the trace',
	navlogTakeoffBeforeTraceTip:
		'The trace begins in flight: the takeoff happened before its first fix and is not recorded.',
	navlogLanding: 'Landing',
	navlogAirborne: 'Airborne',
	navlogAirborneTip: 'Takeoff to landing: the time in the air.',
	navlogFlightTime: 'Flight time (block)',
	navlogFlightTimeTip:
		'First movement for the purpose of taking off until final rest (ICAO Annex 1, FCL.010). This is the flight time a logbook records. The airborne time is not.',
	blockOff: 'Block off',
	blockOffTip: 'First movement of the outing (GPS-detected).',
	blockOn: 'Block on',
	blockOnTip: 'Final rest at the end of the outing (GPS-detected).',
	landingsCount: 'Landings',
	landingsCountTip:
		'Full stops, stop-and-gos and, once the recording ends, detected touch-and-goes (a sustained slow, low pass over a known aerodrome). GNSS-derived and advisory: a balked landing can count in excess and a field absent from the data counts short, so verify before your logbook.',
	landingsNight: (n: string) => `${n} night`,
	nightTime: 'Night time',
	nightTimeTip:
		'Flight time in aeronautical night: sunset +30 min to sunrise -30 min (15 min at latitudes at or below 30 degrees), civil twilight above 60 degrees.',
	maxAltitude: 'Max altitude',
	maxAltitudeTip:
		'Highest GNSS altitude of the trace, on mean sea level. Not an altimeter reading.',
	exportCsv: 'Export logbook (CSV)',
	exportCsvTip:
		'One row per flight, AMC1 FCL.050 columns (English headers, UTC times, Part-FCL aeroplane format). Pre-filled from the trace. Review and amend before entering it in your logbook.',
	legProgress: 'Progress along the leg being flown',
	navlogNext: 'Next waypoint',
	navlogEta: 'Destination ETA',
	navlogArrived: 'Arrived',
	/* Against the plan, in words: a signed number would need a convention
	   taught in a tooltip, and a tooltip is what a mounted touch device never
	   shows. */
	planEarly: (min: string) => `${min} min early`,
	planLate: (min: string) => `${min} min late`,
	planOnTime: 'on plan',
	planDeltaTip:
		'Time gained or lost against the plan since departure: the arrival the log is holding, against the planned time for the whole route. A late departure is not counted in it.',
	/* "Route", not "leg": a leg is one waypoint to the next everywhere else in
	   the application, and these are whole routes of a plan that lands. */
	flownRoute: 'Route being flown',
	flownRouteTip:
		'A plan of several consecutive routes is flown one at a time. The route is detected from the trace and handed over on arrival. Pin one to fly it whatever the trace says.',
	routeFlying: 'being flown',
	routeFlown: 'flown',
	routeNotFlown: 'not flown',
	routePinned: 'pinned',
	routePin: 'Fly this route whatever the trace says',
	routeRelease: 'Detect the route from the trace again',
	/* One level down: which SEGMENT of that route the projection reads. "Leg"
	   in the label, "segment" in French, the route-tab vocabulary. */
	flownLeg: 'Segment being flown',
	flownLegTip:
		'The log projects the aircraft onto the planned route to say where it is. Where it reads the wrong segment (a turn back to an earlier waypoint, a corridor the route shares with itself), press the segment being flown: the projection re-anchors there from now on, and sequences on by itself again. Times already stamped are kept.',
	legPin: 'Read the log on this segment from now on',
	legRelease: 'Undo this correction',
	legByHand: 'set by hand',
	/* The aerodrome's other frequencies. They rode the frequency button's
	   tooltip, which never appears on touch, and touch is what a pilot mounts;
	   this is the way to reach them there. */
	freqAll: (field: string) => `All frequencies at ${field}`,
	freqShow: 'Show every frequency at this aerodrome',
	freqHide: 'Hide the frequencies',
	freqWas: (freq: string) => `Replaces ${freq}, per a NOTAM in force`,
	contactClosedBy: (p: { unit: string; id: string }) =>
		`${p.unit} closed by NOTAM ${p.id}. The published service below answers instead.`,
	freqFlagged: 'A frequency change could not be matched to a published service',
	planOnly: 'plan, not position',
	planOnlyTip: (nm: string) =>
		`The aircraft is more than ${nm} NM off this route, or is not flying it at all. The units, the countdown and the schedule answer for the nearest point of the plan, not for where the aircraft is.`,
	/* The airspace-alert banner (docs/nav-alerts.md). Statements of fact and
	   of the published requirement, never manoeuvre instructions: the
	   evaluation is advisory, and "entry prohibited" reads as the zone's
	   status whether it lies ahead or the aircraft is already inside. */
	alertInside: (name: string) => `In ${name}`,
	alertAhead: (name: string, min: string) => `${name} in ${min} min`,
	alertAbeam: (name: string, nm: string) => `${name} ${nm} NM abeam`,
	/** The announced form of the two leads that carry a live figure. */
	alertNear: (name: string) => `${name} nearby`,
	alertJustBelow: (name: string) => `Just below ${name}`,
	alertJustAbove: (name: string) => `Just above ${name}`,
	alertClimbingInto: (name: string) => `Climbing into ${name}`,
	alertDescendingInto: (name: string) => `Descending into ${name}`,
	alertDoNotEnter: 'entry prohibited',
	alertCoveredForbidden: (zone: string) => `entry prohibited (${zone})`,
	alertClearance: 'clearance required',
	alertContact: (unit: string, freq: string) => `contact ${unit} ${freq}`,
	alertRadio: 'radio mandatory',
	alertRadioXpdr: 'radio and transponder mandatory',
	alertTransponder: 'transponder mandatory',
	alertCaution: 'caution',
	alertZsm: (h: string) => `avoid or overfly above ${h}`,
	alertPlanned: (unit: string, freq: string) =>
		`planned: call ${unit} ${freq} before entry`,
	alertUntil: (to: string, _dated: boolean) => `active until ${to}`,
	alertFromTo: (from: string, to: string, on: string | null, _dated: boolean) =>
		on ? `active on ${on} from ${from} to ${to}` : `active from ${from} to ${to}`,
	alertMayBeActive: 'may be active',
	alertMayUntil: (to: string, _dated: boolean) => `may be active until ${to}`,
	alertMayFromTo: (from: string, to: string, on: string | null, _dated: boolean) =>
		on ? `may be active on ${on} from ${from} to ${to}` : `may be active from ${from} to ${to}`,
	alertKnownOn: (unit: string) => `activity known on ${unit}`,
	alertKnownByPhone: 'activity known by telephone',
	alertAltUnknown: '(altitude unknown)',
	alertExtentUnknown: '(vertical extent unknown)',
	alertAckTip: 'Acknowledge this alert. A worsening re-alerts.',
	alertAckedTip: 'Acknowledged',
	alertAckLabel: 'Acknowledge',
	alertOpenTip: 'Open in the detail panel',
	/* The terrain and obstacle rows of the same stack
	   (docs/terrain-awareness.md): the lead states the threat's top against
	   the projected path and the seconds to it, the action the clearance the
	   phase of flight requires. Facts, never a manoeuvre: nothing says
	   "pull up". */
	terrainAhead: (height: string, s: string) => `Terrain ahead: ${height} in ${s} s`,
	terrainWarning: (height: string, s: string) => `TERRAIN: ${height} in ${s} s`,
	obstacleAhead: (type: string, height: string, s: string) => `${type} ahead: ${height} in ${s} s`,
	obstacleWarning: (type: string, height: string, s: string) =>
		`OBSTACLE: ${type}, ${height} in ${s} s`,
	terrainAbovePath: (ft: string) => `${ft} ft above the flight path`,
	terrainBelowPath: (ft: string) => `${ft} ft below the flight path`,
	terrainAtPath: 'level with the flight path',
	terrainClearance: (ft: string) => `required clearance ${ft} ft`,
	terrainAnnounceCaution: 'Terrain ahead',
	terrainAnnounceWarning: 'Terrain warning',
	obstacleAnnounceCaution: 'Obstacle ahead',
	obstacleAnnounceWarning: 'Obstacle warning',
	/* The channel chip and the alert panel (the record half of the alert
	   surface). Chip labels put the number LAST so neither language needs
	   agreement ("Alerts: 3, acknowledged: 2"). */
	alertPanelOpenTip: 'Open the alert panel',
	alertChipActive: (n: string) => `Alerts: ${n}`,
	alertChipAcked: (n: string) => `acknowledged: ${n}`,
	alertChipAllAcked: 'All alerts acknowledged',
	alertChipSuspended: 'Alerts suspended',
	alertAckedSection: (n: string) => `Acknowledged (${n})`,
	alertAckedNote: 'Re-alerts if it worsens. Clears 5 min after the condition ends.',
	alertLifecycleNote: 'An alert stays while its condition holds and leaves when it clears.',
	alertPanelEmpty: 'No current alerts.',
	/* The explicit suspension states: the surface must never go silently
	   blank while a recording runs (docs/nav-alerts.md). */
	alertSuspendedLost: 'Alerts suspended: position lost',
	alertSuspendedLostTip:
		'No position for over 15 seconds: a frozen position must not be graded against airspace or terrain. Evaluation resumes with the next fix.',
	alertSuspendedNoFix: 'Alerts waiting for a position',
	alertSuspendedNoFixTip:
		'The recording has no GPS fix yet, so nothing is being graded. Evaluation starts with the first fix.',
	alertAirspacesLoading: 'Loading airspace data',
	alertAirspacesLoadingTip: 'Alerts start evaluating as soon as the dataset has loaded.',
	alertNoAirspaces: 'Airspace data unavailable: no alerts are being evaluated',
	alertNoAirspacesTip:
		'The airspace dataset did not load, so the position is not being graded against any zone. An empty alert band does not mean clear airspace.',
	alertAirspacesPartial: 'Airspace data incomplete: alerts are not evaluated where it is missing',
	alertAirspacesPartialTip:
		'The airspace of some countries, or their supplements (SUP AIP), did not load. It is being read again, and alerts cover it as soon as it lands.',
	alertBriefingPeriod: 'The NOTAM briefing covers another period: the actual activity of zones activated by NOTAM is unknown',
	alertBriefingPosition: 'Position outside the NOTAM briefing: the actual activity of zones activated by NOTAM is unknown',
	alertBriefingRoute:
		'The planned route runs outside the NOTAM briefing: the actual activity of zones activated by NOTAM is unknown',
	alertBriefingRtba: 'The NOTAM briefing predates the RTBA release for the day: RTBA activity is unknown',
	alertBriefingTip:
		'Zones activated by NOTAM are graded as a caution outside the briefing’s reach, rather than passed over in silence. Refresh the briefing in the NOTAMs tab, or let the app fetch it for the planned flight.',
	alertNoBriefing: 'No NOTAM briefing: the actual activity of zones activated by NOTAM is unknown',
	alertNoBriefingTip:
		'Without a briefing the app cannot tell an inactive zone from an unlisted one, so a zone activated by NOTAM is graded as a caution rather than passed over in silence. Over France, while the app holds recent zone NOTAMs of the French FIRs, they add the activations and the temporary zones they hold, and the RTBA zones follow the day’s programme. Load a briefing in the NOTAMs tab to resolve the rest.',
	alertsSection: 'Alerts',
	alertsTip:
		'Grades what lies around and ahead of the aircraft from the GNSS position: forbidden zones, clearance boundaries, equipment zones and hazards, with activation read over the projected path, then the terrain and the obstacles along the next minute of flight.',
	alertsEnable: 'Evaluate airspace, terrain and obstacles around the aircraft',
	alertTierAvoid: 'Prohibited and active restricted areas',
	alertTierClearance: 'Controlled airspace (clearance required)',
	alertTierEquipment: 'Radio and transponder zones (RMZ / TMZ)',
	alertTierCaution: 'Danger and activity areas',
	alertTierTerrain: 'Terrain ahead',
	alertTierTerrainTip:
		'Alerts when the path ahead comes within 100 ft of rising ground, the red of the terrain layer: a caution a minute ahead, a warning half a minute ahead. Under IFR the clearance is the one a terrain awareness system applies by phase of flight: 700 ft en route, 350 ft near an aerodrome, 150 ft on approach, 100 ft after takeoff (500, 300 and 100 ft while descending). Ground that does not rise above the ground under the aircraft alerts only where it stands above the aircraft on its track, and anything standing less than 500 ft above an aerodrome within 2 NM of its runways, which its circuit clears and its chart shows, never alerts.',
	alertTierObstacle: 'Obstacles ahead',
	alertTierObstacleTip:
		'Alerts when a published obstacle on the path ahead stands within the same clearance, outside an aerodrome’s surroundings.',
	alertTerrainInhibit: 'Inhibit terrain and obstacle alerts',
	alertTerrainInhibitTip:
		'For a deliberate low-level segment or an aerodrome the data does not list. Lifted by the next recording or trace.',
	alertTerrainInhibited: 'Terrain and obstacle alerts inhibited',
	alertTerrainUnread: 'Terrain ahead not read yet',
	alertTerrainUnreadTip:
		'Part of the ground along the path ahead has not loaded, or failed to load. Nothing is alerted from what is missing.',
	alertAerodromesMissing: 'Aerodrome data not loaded: ground and obstacles near an aerodrome can alert in the circuit',
	alertAerodromesMissingTip:
		'Anything standing less than 500 ft above an aerodrome within 2 NM of its runways stays quiet, and the app reads the runways in the aerodrome data.',
	alertObstaclesMissing: 'Obstacle data not loaded: obstacles are not evaluated',
	alertObstaclesPartial: 'Obstacle data incomplete: obstacles are not evaluated where it is missing',
	alertTerrainAdvisory:
		'Terrain and obstacle alerts are an aid to situational awareness only, not a certified terrain awareness and warning system (TAWS).',
	alertBuffer: 'Vertical buffer',
	alertBufferTip:
		'Widens each zone’s vertical limits. Level flight within the margin shows a quiet "just below / just above" note with no chime. A climb or descent closing the gap within 2 minutes alerts.',
	alertLookahead: 'Look ahead',
	alertAudio: 'Audio alerts',
	alertAudioTip:
		'Arming plays the warning chime once: the browser unlocks audio on this tap, and you hear what a warning sounds like. Silent during replay.',
	alertAudioCaution: 'Chime for airspace cautions too',
	alertTest: 'Play the warning chime',
	alertAdvisory:
		'Advisory only: the evaluation reads the GNSS position against the published data. It is no substitute for preparation, the chart and lookout.',
	errors: {
		denied:
			'Location access was denied. Allow it in your browser or system settings, then start again.',
		unavailable: 'Position is unavailable on this device.',
		timeout: 'Getting a position is taking longer than usual.',
		insecure: 'Location needs a secure (HTTPS) connection.',
	},
};
