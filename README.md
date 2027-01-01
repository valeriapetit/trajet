# Trajet (alpha)

**The quickest way by bus, metro and train in Montreal, from where you are.**
Free, ad-free, private, and built only on open-source tools and open data.

👉 **Try it:** https://valeriapetit.github.io/trajet/ (open on your phone, allow location)

> ⚠️ **Alpha prototype.** Things will break and times are estimates — always check the platform.
> Found a bug or have an idea? Use **"Found a bug? Have an idea?"** in the app, or open an [issue](../../issues/new/choose).

## What it does
- Finds the fastest trips from your location to any address (Montreal and greater Montreal first)
- In Quebec French or English: follows your phone's language, and one tap on FR / EN at the top switches everything at once (remembered on your phone). Directions use the STM's own words ("direction Montmorency"). The Help & FAQ and roadmap pages are still in English
- Trip alerts (🔔 Notify me on a followed trip): your phone tells you when to leave, when your stop is next and when to get off, even locked. iPhone: iOS 16.4+ with Trajet on the home screen. The sender (supabase/functions/trajet-push) keeps only the phone's push address and alert times with short codes; the words stay on the phone
- Expert view, its own tab: your bus or metro seen from above on a pale street map with street names and every metro and train station nearby, drawn from OpenStreetMap, moving along its line, with the one before and the one after yours. A trip you started shows up there with no typing; otherwise pick a line from your search, or tap "Find buses and metros near me". The vehicle's spot is estimated from the timetable (live-adjusted where available), not GPS. Location only after a tap, only while the tab is open
- Shows **when to leave the door**: walk to the stop + a boarding buffer (bus 2 min, metro/REM/train 5 min, adjustable)
- Adjustable walking speed (slow / normal / fast)
- Live vehicle times where the transit agency publishes them
- Turn-by-turn walking (a drawn arrow for every turn, the first step names the street you start along and the one you walk toward, with no compass word ("Head along Rue Jean-Talon Est toward Avenue Henri-Julien"), left / right, stairs, elevators, a distance on every step) and the street you come up on when leaving the metro, from OpenStreetMap
- How long each transfer really takes ("Quick transfer · under 1 min" vs "Long transfer · 5 min · 2 level changes")
- Where to stand on the platform for your exit or transfer: estimated from the map (where the stairs are along the train), corrected by your own tips, which you can share for everyone
- Reset to start over, and pull down to refresh when Trajet is installed on the home screen
- "On your way": tap Start this trip to see which part of the trip you should be on now. Missed a bus or a stop? "I missed it" plans a new route from where you are At the end it asks if you made it: reroute if not, confetti if yes
- A link on each route to the official fare page of its agency (STM, exo, or the regional ARTM fare schedule)
- No look-alike duplicates: the same route at a later time isn't shown as another option; when there is only one real route, the next departure is shown with a note
- One stop on the way: "+ Add a stop" adds a station to go through, or an errand of 15 min, 30 min or 1 h; the trip is planned in two parts and shown as one, with the stop as a step. The stop is not saved
- Share a route: "↗ Share this route" sends a link (by text, email, any app) that opens the same trip for the other person. Your own location is never in the link
- Focus view: during a trip, a calm full-screen view in the app's own colours with only the current step and how long it lasts; the next step appears in the last 2 minutes
- Walking arrows (KAN-38): each turn is measured on the map (the way you leave one street vs. the way you start the next), so left/right is reliable even when the router gets it wrong; the first arrow points the compass way you set off
- Metro exit names (KAN-26): when a walk leaves a metro station, the phone asks OpenStreetMap (Overpass) for the entrance at that exact point and shows "Exit: <name>". Only that point is sent, never your location; answers are kept on the phone for 30 days
- Walking steps say where to go next (KAN-39): "Turn left onto Rue A, continue to Rue B", and the last step names where the walk ends (the station, your stop or your destination)
- Stair icons read left to right (up climbs to the top right, down goes to the bottom right); ♿ next to stations that have elevators (from OpenStreetMap); the Help & FAQ page has a legend of every icon
- Walking streets without a name: when the trip planner sends a stretch with no street name, the phone asks OpenStreetMap which street it is (only that map point, kept 30 days). If OpenStreetMap's Overpass service is busy or finds nothing, Nominatim (OpenStreetMap's address service) is asked instead, at most one request a second, and a street name is used only if that street runs along the whole stretch (within 20 m at a quarter, half and three quarters of the way), so a corner or a nearby parallel street is never used. Testers can type `__trajetNamed` in the browser console to see which stretches were named, and `copy(JSON.stringify(__trajetWalkDebug()))` to copy the router's walking steps with their path IDs and tags (no map points). The last line says which side of the street you arrive on.
- Nearest metro exit: if the walk out of a metro station passes right by another exit of the same station further along, the directions start from that exit (exits from OpenStreetMap; only the station's map point is sent, kept 30 days).
- Walking ranks fairly: a walk that truly arrives earlier than transit is listed first as Fastest (a tie goes to transit), and "Or just walk it" opens to show its steps.
- Private and ticketed grounds: a walk to a place ends on the public sidewalk, never through a driveway, private lot, customers-only path or a straight line into the block, with a short warning; private paths mid-walk are flagged, and stairs show their real length (path tags from OpenStreetMap, by path ID only).
- Place search shows the town or borough under each suggestion, puts the one near the other end of your trip first when two places share a name, and marks exo train stations with a train icon 🚆.
- Landmark websites: when you go to a museum, park or other landmark, a "Website" link next to Arrive opens its official site (from OpenStreetMap; social-media pages are left out), to check hours and admission prices.
- Entrances: a museum, park or mall picked from the suggestions ends at its main entrance (else the entrance nearest you) from OpenStreetMap, shown next to Arrive with its address, plus "Entry is ticketed" when it is (only the place's map ID is sent; at most 4 seconds, else the place itself is used).
- Transfer time off? One tap under a transfer ("Took longer" / "Took less") sends a report with the two lines, the stops and the time shown, to the same private reports as bugs and ideas.
- OpenStreetMap lookups (street names, exits, elevators, entrances, path tags) fall back to a second and third public Overpass server when the first fails or answers with an error, and try again quietly 30 s later if all fail; a failed answer is never kept as "nothing there". Each request waits at most 7 s, a server that failed is skipped for 5 minutes, and the last one that answered is asked first. Add `?debug=1` to the page address to see, at the bottom of the page, every lookup attempt (and answers reused from the phone), plus each walk's router steps with the name Trajet gives each one.
- ♿ Step-free (next to the walking speed, saved on the phone): asks the trip planner for step-free walking, with routed transfers, then without (if it refuses both, the usual trip is shown and the status line says so), and each walk says what isn't step-free: stairs and whether they have a handrail, level changes without an elevator, rough or uneven sidewalks (OpenStreetMap tags).
- Changing lines inside one station: "Follow the signs to <line> toward <direction>", with stairs and elevators, never a street name. A connection with under half the transfer time you want is listed after a safer one that arrives up to 10 min later.
- Lionel-Groulx: between trains on the same level (toward Côte-Vertu and Angrignon below, toward Montmorency and Honoré-Beaugrand above) the steps say "Cross the platform to…", with no "Tight" warning.
- When a safer ride is listed above one that arrives sooner (a very tight transfer), its tag says "Safer transfer" instead of "Fastest".
- Following a trip ("Start this trip"): "On your way" shows what to do now and next, and all the trip's steps (open, one tap to fold), with the step you're on highlighted. The trip you follow is outlined and marked "✓ Following this trip" in the list.
- Quicker than expected? "✓ Done · recalculate" under the step you're on plans the rest from where you are, and you keep following the new route ("I missed it" too). If location is already allowed and you reach a later stop 3+ min early, Trajet recalculates on its own (at most once every 5 min).
- At the end of a trip, one quiet "How was Trajet on this trip? 👍 👎", asked once per version and gone after about 12 s; 👎 offers the report form. Votes and days of use are counted anonymously (see Privacy).
- Crash reports: if the app breaks, one tap sends a crash report (error, version, device type, last buttons tapped; never places, locations or typed text) to the Jira board through the same Jotform form as bug reports. The same crash is offered once a day per phone
- Tip jar in its own sheet, opened from the "Tip jar" button at the top, with shorter text. The first screen is spaced out, with a "More" arrow inviting people to scroll
- Help & FAQ page (faq.html): every feature explained in plain words, progress, how to report a bug or ask for a feature, privacy and credits
- Follows Apple's design guidelines for touch: every button is at least 44 points tall (easy to hit with a thumb) and reacts the moment you press it
- A "rush hour · usually busy" hint at typical weekday peak times (a rule of thumb, not live crowding)
- Smarter address search: addresses, places and metro / REM stations in one list, no duplicates, only places that STM, exo, REM and the other ARTM networks serve; understands "st-", "boul", postal codes without a space and missing accents
- Saved places and your last few searched places, kept only on your phone

## Privacy
No accounts, no ads, no tracking. Saved places and settings stay in your phone's browser. The only thing sent to the author is an anonymous count (at most one line a day when you start a trip, and one per 👍/👎 at the end of a trip: app, version, screen, vote, day), stored in an add-only Supabase table; "Do Not Track" / Global Privacy Control turns it all off.
Searches go straight from your phone to the open services listed below. See the "Your privacy" section in the app.

## Roadmap
(Also in the app, on its own page: `roadmap.html`.)
1. **Now:** rock-solid for Montreal and greater Montreal
2. Free or very low-cost iPhone app with a lock-screen "time to leave" countdown
3. Other cities in Quebec
4. Metropolitan cities across Canada

## Credits
- Trip planning & live vehicles: [Transitous](https://transitous.org) / [MOTIS](https://github.com/motis-project/motis), using open GTFS feeds from transit agencies ([sources](https://transitous.org/sources/))
- Addresses: [Référentiel québécois des adresses / Adresses Québec](https://www.donneesquebec.ca/recherche/dataset/referentiel-quebecois-des-adresses), © Gouvernement du Québec (MRNF), CC BY 4.0
- Place search: [Photon](https://photon.komoot.io) by komoot
- Map & place data: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL

## Run it yourself
It's two static files: `index.html` (the app) and `roadmap.html`. Open it from any https web host (location needs https).

## Bug reports and feature ideas
The "Found a bug? Have an idea?" box is one text field and a **Send** button: no account, nothing
to open. Reports and "where to stand" tips are posted from the app to a private **Jotform** form
(`REPORTS` in `index.html`, field ids included), which files them in Jira through Jotform's Jira
integration. Every report carries the app version. Spam guard: a hidden bot field, plus at most
one report every 20 seconds and 8 a day per phone.

If `REPORTS.jotform` is emptied, the box falls back to the Jira help desk email (`FEEDBACK.jira`,
encoded) or, failing that, a pre-filled GitHub issue that the `Copy issues to Jira` Action copies
to Jira (setup notes at the top of [`.github/workflows/jira-sync.yml`](.github/workflows/jira-sync.yml)).
If sending fails, the app offers the GitHub link.

## Versions

The version shows at the bottom of the page (for example "Trajet alpha 0.107") and is added automatically to every bug report, idea and where-to-stand tip. It reads `alpha 0.N`, where N is the number of the GitHub pull request that ships the release: bump `APP_VERSION` in `index.html` in that pull request.

## Tests
```
npm install && npx playwright install chromium
npm test
```
They cover the tip jar (amounts, the Interac e-Transfer button, show/copy of the address)
and the report form.

Walking directions have a standing real-world check too: see [TESTING.md](TESTING.md).

## License and credit
[MIT](LICENSE) © 2026 Valeria Petit: original idea, design and code.
**Forking?** You must keep the copyright notice, and please read the [fork notice](NOTICE.md):
visible credit, and if your fork takes tips, a share for the original.
