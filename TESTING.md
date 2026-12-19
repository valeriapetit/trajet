# Testing Trajet

## Automated tests

```
npm install && npx playwright install chromium
npm test
```

They run the app in a headless browser against mocked trip-planner and OpenStreetMap replies
(no network). Every bug fixed gets a test that would have caught it.

## Standing rule: walking directions are compared with Google Maps and Apple Maps

Set by Valéria, 12 December 2026.

**Before each major walking-directions update**, compare Trajet's walking steps with
**Google Maps and Apple Maps on 6 different landmark trips**, to confirm ours isn't more
convoluted. A "major update" is any change to how walking steps are built, merged, named or
worded (`dirLines`, `tidyLines`, `walkSteps` and the helpers around them in `index.html`).

For each trip, write down from all three apps:

- the number of instruction lines;
- each street name, turn direction (left / right / straight) and distance;
- which side of the street the destination is on.

Trajet passes a trip when:

- it has **no more lines** than the simpler of Google or Apple (one extra line is allowed for
  a metro exit or stairs, which they often don't show);
- every turn has the **same direction** (a "left" where they say "right" is a fail);
- every line that turns onto a street **names the street**;
- no line repeats the turn before it ("Turn right onto X" then "Continue onto X");
- it ends at the **same side of the street**.

Every failing trip becomes a regression test in `tests/directions.test.mjs`, rebuilt from the
real route (street order, turn directions, distances), with the date and the app compared.

**Include real-world warnings in the directions**: things a walker meets that a map line
doesn't show, such as stairs, an elevator, a metro exit and which side of the street you
arrive on. Add new kinds of warning as comparisons reveal them.

### Who runs the comparison

Google Maps and Apple Maps can't be reached from the cloud session that writes Trajet's code.
The comparisons are run by a browser helper (another Claude session with a browser, or
Valéria on her phone), who sends back each trip's three step lists.

### Landmark trips

Start with these six, then add the failing trips that come in:

| # | From | To | Why |
|---|------|----|-----|
| 1 | Station Laurier | 5333 Avenue Casgrain | Plateau grid, unnamed stretches, address side. Must read: start at the Laurier exit, "Turn right onto Avenue Henri-Julien", "Turn left onto Rue Maguire", "Turn right onto Avenue Casgrain", on your right |
| 2 | Station Mont-Royal | Parc La Fontaine | Plateau, park paths |
| 3 | Station Lionel-Groulx | Marché Atwater | Saint-Henri, canal crossing |
| 4 | Station McGill | Place des Arts | Downtown, underground city |
| 5 | Station Jean-Talon | Marché Jean-Talon | Little Italy, market alleys |
| 6 | Station Pie-IX | Stade olympique | Hochelaga-Maisonneuve, big plaza |

Next goal (also set 12 December 2026): a borough-by-borough checklist of major streets on the
island, busiest neighbourhoods first (Plateau, Villeray, Rosemont, Saint-Henri,
Hochelaga-Maisonneuve, downtown, Montréal-Nord, Cartierville, Park-Ex), then the less dense
areas around them. At 95% confidence, expand to the North Shore and South Shore.

### Why streets come out unnamed

Many Montreal streets have their sidewalks mapped as separate, unnamed lines in OpenStreetMap
(`sidewalk:both=separate`, `footway=sidewalk`). The trip planner walks along those lines, so the step
has no street name (found by the browser helper on Rue Maguire, 12 December 2026). Trajet fills the name
in from the named street running alongside (Overpass lookup, `fillStreets` in `index.html`).

### Log

| Date | Version | Trip | Result |
|------|---------|------|--------|
| 2026-12-12 | 0.39 | Laurier → 5333 Casgrain | Fail: two unnamed turns (Henri-Julien, Maguire), a repeated Henri-Julien line, last turn should be right onto Casgrain, starts at the Saint-Joseph end of the station. First three fixed in 0.42, the exit in 0.43. |
| 2026-12-12 | 0.41 | Batch 1, 6 Plateau/Villeray trips vs Google (browser helper; Apple web didn't load) | 1 pass (Sherbrooke → Carré Saint-Louis), 5 fail. Bus labelled Fastest when walking is as fast, and "Or just walk it" can't be opened: fixed in 0.44. Missing last turn and unnamed Maguire turn: fixed in 0.42, to recheck. Walk time 17 vs 12 min (Parc La Fontaine), search and bus-icon issues: open. |
| 2026-12-12 | 0.41 | Batch 2, 13 trips so far vs Google (browser helper) | 4 of 13 pass (31%). Ranking (V2, R3, S1, S3, R1) and the walk card vanishing after the first refresh (S3): same cause, fixed in 0.44. First step with no direction (V3), "Leave" vs walk time (R1), crash when typing a new destination over old results (V3): fixed in 0.46. Longer route to a bus stop (R2), garden destination and fenced/paid warning (R3): open. Stairs on S2: to verify on the ground. |
| 2026-12-12 | 0.46/0.47 | Batch 3, 26 trips so far vs Google (browser helper) | 20 of 26 pass (77%). Unnamed turns (P1, P4, D2, D4, N1, X1, X2): OpenStreetMap lookups were sent all at once and the busy ones were dropped; fixed in 0.48 (one at a time, retried). Elevator ♿ lookups never matched live (missing coordinates): fixed in 0.48. Wrong side at arrival (X1, H1), stair stack and RÉSO warning (D2), "0 min" (D3), "1 min walk (0 m)", ALL CAPS stop names (C2), buffer wording (R2): fixed in 0.48. Open: X1 "Stairs" 85 m, C1 stairs up from the platform, R2 router path, search issues, "Too late" vs catchable count. |
| 2026-12-12 | 0.47 | Batches 1 and 3, search | Bus stops with the metro icon, Parc Morgan / Parc Jarry twice, "419 Saint-Roch" (needs "rue"), "Collège Ahuntsic" listing McGill College, "Carré Saint-Louis": fixed in 0.49. Open: Collège de Bois-de-Boulogne (more place results now, to recheck), "10555 avenue de Bois-de-Boulogne", "Stade IGA". |
| 2026-12-12 | 0.49 | Batch 4 (live) | Laurier → Casgrain still "Turn left · 180 m" (Rue Maguire): its sidewalk came as short unnamed pieces, each under the 40 m lookup minimum. Joined first, then named: fixed in 0.51. Wording changed per Valéria: no "continue to [next street]" (and, from 0.59, no ", continue to <place>" on the last line either), turns anchored ("From Rue Maguire, turn right onto Avenue Casgrain"), never a bare "Turn left" ("onto the next street"). Private/paid grounds (Jardin botanique, a private lot and gate near 400 rue Saint-Roch) and the Parc-Extension "Stairs 85 m": next release. |
| 2026-12-12 | 0.51 | Batch 4, part 2 | Private or ticketed grounds (Jardin botanique via a customers-only path and a private service road; a private lot and gate near 400 rue Saint-Roch), Parc-Extension "Stairs 85 m" (really about 8 m of steps): fixed in 0.52, to recheck live. Not yet: snapping a fenced destination to its main entrance (Sherbrooke gate for the Jardin botanique). |
| 2026-12-12 | 0.53 | Batch 5 (browser helper) | Place search picked the wrong place with no town shown: town/borough now under each suggestion, and the one near the other end of the trip first; fixed in 0.54. exo train stations shown with the metro icon: train icon in 0.54. Two "Stairs" lines in a row (Gare Lachine): merged in 0.54. Unnamed turns, straight-line endings, unnamed "Head southeast 500 m": likely fixed by 0.51/0.52, to recheck live. Valéria's idea: official website link for landmark destinations, added in 0.54. |
| 2026-12-12 | 0.54 | Batch 5, follow-up | Valéria said yes to Nominatim for missing street names: when Overpass is busy or finds no street, the stretch's map point goes to Nominatim (one request a second, cached 30 days, Referer names the page). Its street must run the same way as the walk. Added in 0.55 (tested with simulated answers; recheck live). |
| 2026-12-12 | 0.55 | Batch 6 (browser helper) | Street-name fallback picked parallel streets (Drolet instead of Boucher; Pierre-De Coubertin for 1.3 km of Pie-IX and garden paths): a name now has to run along the whole stretch; fixed in 0.56. Jardin botanique still through the paid grounds: cut from the first customers-only path when no street follows, in 0.56 (main-gate snapping next). "Jardin botanique" search listed Rue du Jardin numbers: alias and place-first ranking in 0.56. False private-lot warning at 5333 Casgrain: fixed in 0.56. Open: Angrignon entrance (+300 m vs Google), Laurier start loop, Parc → 419 Saint-Roch "Head west 390 m" and "Stairs 85 m" (need the raw steps from __trajetWalkDebug), transfer-time reports (feature). |
| 2026-12-12 | 0.56 | Batch 6, part 2 | Jardin botanique main gate (4101 Sherbrooke Est) and Carrefour Angrignon entrance: trips to a place picked from the suggestions now end at its OpenStreetMap entrance, with "Entry is ticketed" when paid; in 0.57, to recheck live (depends on the entrances being mapped). Valéria's transfer-time report: one tap under each transfer, in 0.57. |
| 2026-12-12 | 0.57 | Batch 7, rechecks (browser helper) | Fixed: no Drolet, Pie-IX named on the Jardin botanique walk, "Jardin botanique" search, private-lot warning. Entrances and Maguire's name missing, no paid-paths warning: both public Overpass servers were down (upstream error / "runtime error" answers); in 0.58, backup servers, error answers no longer kept as "nothing there", outage answers dropped once, quiet retry. Carrefour Angrignon below 3 bus stops: fixed in 0.58. Parc → 419 Saint-Roch "Stairs 85 m" (8 m of steps plus the paths after): fixed in 0.58; "Head west 390 m" to recheck once names load. |
| 2026-12-12 | 0.59 | Batch 8 (browser helper) | overpass-api.de still down, private.coffee "runtime error", maps.mail.ru answering, yet no entrances: in 0.60, 7 s limit per request, failed servers skipped 5 min, entrance query without the area lookup (entrances on or within 15 m of the outline; for a place mapped as one point, main entrances within 150 m), ?debug=1 lookup log. "Avenue Laurier Est 150 m" (12 m crosswalk + Rivard) and "Rue Drolet 95 m" (Boucher): crosswalks lose the name of the street they cross, and a line keeps a name only if most of it is on that street; 0.60. "Stairs 15 m" (8 m): nothing folds into a stairs line; 0.60. Carrefour Angrignon below OSM bus stops: Photon bus stops are now stops; to recheck. Parc → 419 Saint-Roch turn: needs street names (servers). |
| 2026-12-12 | 0.60 | Feature (Valéria: "Yes, add the switch") | ♿ Step-free switch added in 0.61: step-free walking asked from the router, warnings for stairs (handrail), level changes without an elevator and rough sidewalks. To check live: does Transitous accept the step-free profile (the debug log or the trip choice will show), and are warnings right on Parc → 419 Saint-Roch (8 m of steps, no handrail; sidewalk wheelchair=bad). |
| 2026-12-12 | 0.60 | Batch 8 recheck (browser helper) | Angrignon search fixed. No ?debug=1 log, and Laurier/Angrignon unchanged: not an old script (no service worker; one file), but answers saved on the phone by 0.58–0.60 (path tags without the crosswalk tag, "no entrance" from a server that couldn't run the old area query) were reused, so nothing was looked up. In 0.62: dropped once more, "no entrance" kept 1 day only, debug panel always shown with reused answers and each walk's steps → names. Parc → 419 Saint-Roch raw steps received: no step named Rue Saint-Roch, so the name comes from Trajet's lookup; to trace with the 0.62 debug panel. |
| 2026-12-12 | 0.61 | Step-free live test (browser helper) | Fail: trips identical with Step-free on, no warning, while the planner called directly with pedestrianProfile=WHEELCHAIR avoids the stairs (643 m, 14 min). Trajet's request was refused and the usual trip shown silently. In 0.63: asked with routed transfers first, then without; the status line says "♿ step-free" or "step-free routes unavailable right now, usual routes shown"; ?debug=1 logs each trip-planner request and the refusal reason. Map lookups no longer repeat every refresh while servers fail (1 min pause). |
| 2026-12-13 | 0.63 | Batch 9, metro exit survey from Henri-Bourassa (browser helper) | Step-free PASS (Parc → 419 Saint-Roch avoids the stairs). Fixed in 0.64: 0-min connection suggested first (bus 48), rides arriving after a ≤15 min walk and "too late" options longer than the walk (HB → D'Auteuil), short walk "to Station Laurier" when the station is the destination, "Continue onto" at a change of street (now "go straight onto"), unnamed start + same street as two lines (Lajeunesse), first line now also says the street you walk toward, "Off the train" gets a direction. Open: HB turn-around (walks start at the platform point; exits need Overpass, all servers down): needs a bundled metro exit list (STM GTFS entrances), data requested. |
| 2026-12-13 | 0.64 | Batch 10 (browser helper): Honoré-Beaugrand → 3255 Saint-Émile, Berri-UQAM | Fixed in 0.65: a walk with no street names became one line ("Off the train 410 m"): two unnamed stretches counted as the same street, and a corner crosswalk glued to the stretch before it hid the turn. The last stretch went missing when it was an unmapped straight line (now cut only with private or paid ground before it). Transfers inside one station say "Follow the signs to <line>". A transfer with under half the time you want (Berri 2 → 1, 1 min, want 5) is no longer the top option. ?debug=1 also logs Nominatim street-name lookups. Open: the leg geometry of the HB and Angrignon walks to check the fix live. |
| 2026-12-13 | 0.65 | Batch 11 rechecks (browser helper) | Pass: Berri-UQAM 2 → 1, Côte-Vertu NE, Jean-Talon totals. Fixed in 0.66: HB → 3255 Saint-Émile first turn said right instead of left (first step's own path was a single point, and the turn onto the sidewalk was inside it); street names from Nominatim while the map servers rest (Sherbrooke Est, Jean-Talon "the next street"); Lionel-Groulx cross-platform transfers ("Cross the platform to 1 toward Angrignon", no Tight warning); "…, Montreal" after an address. Open: Angrignon walk still one line (curving unnamed footways, 52° bend). |
| 2026-12-13 | 0.66 | Batch 12 recheck with ?debug=1 (browser helper) | Pass: HB → Saint-Émile turn now left; Jean-Talon → market; ", Montreal" search. Fixed in 0.67: Sherbrooke Est still unnamed (Nominatim answers one short piece of the street; now also asked at a quarter and three quarters of the way; old "no name" answers dropped, now kept 1 day); Lionel-Groulx still not cross-platform ("Station Angrignon" headsign); "Fastest" on a ride that arrives later (now "Safer transfer"); "Station Berri-Uqam"/"Mcgill" and capitals in suggestions. Explained: footway=crossing on the 378 m piece is the router's way ID of the step's first edge (the crosswalk), not a copy. Open: Angrignon winding path (asked for the router's steps); compass word for a 212° street. |
| 2026-12-13 | 0.67 | Batch 13 recheck with ?debug=1 (browser helper) | Pass: HB → 3255 Saint-Émile (Rue Sherbrooke Est named, about 3 s after the route); Georges-Vanier → Angrignon cross-platform. Fixed in 0.68: Angrignon fork at 100 m (router says CONTINUE on unnamed footways) now "Head southwest 100 m / Keep left 350 m"; on a tie in arrival the shorter trip comes first and gets "Fastest"; recent searches saved in capitals shown normally. Checked: a park name from Nominatim is never used as a street (only highway answers count). Open: compass word (Valéria). |
| 2026-12-13 | 0.68 | Valéria's decision on the compass word | In 0.69: no compass word on the first step of a walk ("Head along Rue Jean-Talon Est toward Avenue Henri-Julien"; unnamed: "Head toward …" or "Start walking"; after the metro: "Off the train, head along …"). The first arrow still points the way you set off. |
| 2026-12-13 | 0.69 | Valéria, live test: following a trip | "Picking one takes it away": after Start this trip, only Now/Next showed, and the chosen trip looked like the others further down. In 0.70: all steps open in "On your way" (one tap to fold, kept after reopening the app), the current step highlighted, and the chosen trip outlined and marked "✓ Following this trip". |
| 2026-12-13 | 0.70 | Valéria, live test: trip quicker than expected | In 0.71: "✓ Done · recalculate" on the current step (one tap, no confirm): new route from where you are, now, and following it continues. "I missed it" also keeps following. With location already allowed, at a later stop 3+ min early, it recalculates without a tap (once per 5 min). Privacy text updated. |
| 2026-12-13 | 0.71 | Valéria: anonymous feedback and use counts | In 0.72: one line per trip started and per 👍/👎 at the end of a trip, to the shared add-only Supabase table (app, version, screen, kind, vote; day set by the database). No Referer, no location, route, time, device ID or text; Do Not Track / GPC turns the trip count off. Privacy text, FAQ and README updated (no longer "no analytics"). Pending: the table's anonymous insert permission (set by the Home Sweet Home session). |
| 2026-12-13 | 0.72 | Shared feedback spec (both apps) | In 0.73: 👍 👎 asked once per version and hidden after about 12 s; use ticked once a day per phone; nothing sent and nothing asked under Do Not Track / Global Privacy Control; screens "trip/start", "trip/end". Table checked: every column the app sends takes anonymous inserts. 220 tests pass. |
| 2026-12-13 | 0.73 | Screenshot check of the 👍 👎 question | In 0.74: the short line under the search button said "nothing sent to me", untrue since the anonymous counts (0.72); now "only anonymous counts". 220 tests pass. |
| 2026-12-13 | 0.74 | Valéria: "Make trajet a french option" (TRAJ-24) | In 0.75: Quebec French throughout the app (page, trips, walking directions, following a trip, focus view, tips, reports, privacy), informal "tu" like the crash card; follows the phone, FR/EN switch at the top, remembered. Reports to the tracker stay in English. FAQ and roadmap pages still English. 224 tests pass. |
| 2026-12-13 | 0.75 | Valéria: expert mode in its own tab, top view, open-source maps (TRAJ-41) | In 0.76: "Expert" tab next to "Plan" (also #expert). Pixel map drawn on the phone from OpenStreetMap squares of about 1 km (never the exact spot), your route in its line colours, the vehicle moving by the timetable, labelled as an estimate. Started trip shows with no typing; else pick from your search or "near me" (Transitous, rounded box). Location only after a tap, stops when leaving the tab. English and French. Real STM GPS needs the STM key and a private relay: not yet. 231 tests pass. |
| 2026-12-13 | 0.76 | Valéria: "Make followed route move to the top" | In 0.77: the trip you follow moves to the top of the list (still outlined, "✓ Following this trip", steps open), gliding up; no movement with reduced motion. The fastest trip keeps its outline. Open cards stay open by trip, not by position. 233 tests pass. |
| 2026-12-15 | 0.77 | Valéria: iPhone notifications ("Go except for the $99 expense") | In 0.78: "🔔 Notify me" on a followed trip: leave now, your stop is next, get off here. Asks permission only on that tap. iPhone: works from the home-screen app (iOS 16.4+); in Safari a link says to add Trajet to the home screen first. The sender (Supabase function + a timer every 20 s that only calls it when an alert is due) keeps only the phone's push address and alert times, deleted when sent, when the trip ends, and after 12 h; alert words stay on the phone. Checked live: key, refusal of fake addresses, save, delete. Live Activities need the $99 Apple program: not done. 244 tests pass. |
| 2026-12-15 | 0.78 | Valéria on expert mode: "too stylized… make the line smoother… a pale map around, so I could know where to walk" (TRAJ-41) | In 0.79: the map is drawn sharp at the phone's resolution, in pale paper colours: white streets with clean intersections, light buildings and parks, street names along the streets, station names next to each stop. Your line is a smooth thick line in its colour; walks are dots; the vehicle is a rounded shape pointing the way it goes. Names keep clear of the buttons and the vehicle. Panel in the app's normal font. Next: the vehicle before and after yours. 245 tests pass. |
| 2026-12-15 | 0.79 | Valéria: "the transport before and the transport after should be visible… you just missed one, the next one is coming" (TRAJ-41) | In 0.80: on the same line and direction, the one before yours and the one after. Before you board: "Previous one 8:08 (left 2 min ago) · Next one 8:17 (in 12 min)". On board: "Previous one: 4 min ahead · Next one: 5 min behind", and on the map a faded vehicle where it is, or an arrow at the map's edge pointing to it when it's farther away. From the departures at your stop (asked once per ride), so estimated like yours. 246 tests pass. |
| 2026-12-15 | 0.80 | Valéria: "the retro look is like not necessary… a modern looking map, just slick and smooth" (TRAJ-41) | The map itself went modern in 0.79. In 0.81: the last retro piece, the typewriter font on the "What did you take?" choices, now uses the app's normal font; a test checks that no typewriter font is left anywhere in the Expert tab. 247 tests pass. |
| 2026-12-15 | 0.81 | Valéria: "Show metro station names and train station names as well on the expert mode" (TRAJ-41) | In 0.82: every metro and train station in view (also off your route), from OpenStreetMap with the rest of the map: a blue "M" badge for metro, a grey train badge for train / REM, and the name. Stations on your route keep their ring and are named once; their names now show at every zoom. Zoomed out, a station whose badge or name would cover another is left out, so nothing piles up. $0, no new service. 248 tests pass. |
| 2026-12-18 | 0.82 | Crash reports (TRAJ-47), "When I start a route, it disappears after a while" (TRAJ-46), "the text was misaligned" in Expert (TRAJ-41) | In 0.83: (1) TRAJ-47: opening the app after a followed trip had ended crashed ("APP_VERSION before initialization"), and again at every launch while that trip stayed saved; the version is now set first, and early crash reports show it instead of "?". (2) TRAJ-46: once you'd left, the trip you follow turned "Too late to catch" and, with a later departure of the same route in the list, was replaced by it; it now stays, never "too late", until you arrive. (3) TRAJ-41: at iPhone width with long names, the "What did you take?" choices squeezed into three columns; now badge, then direction with stop · time underneath, lined up. 252 tests pass. |
| 2026-12-19 | 0.83 | Roadmap: fare pages in French; short "Add to home screen" steps | In 0.84: in French, the 🎫 Tarifs link opens each agency's French page (STM, exo, ARTM; checked today). "Add Trajet to your home screen": one line on why, then 3 numbered steps for your own phone only (iPhone or Android; a computer sees both), in English and French, glass cards; when Chrome offers one-tap Install, the button replaces the Android steps; the "Alerts: add Trajet to your home screen first" link opens the steps. 254 tests pass. |
