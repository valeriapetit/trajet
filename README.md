# Trajet (alpha)

**The quickest way by bus, metro and train in Montreal, from where you are.**
Free, ad-free, private, and built only on open-source tools and open data.

👉 **Try it:** https://valeriapetit.github.io/trajet/ (open on your phone, allow location)

> ⚠️ **Alpha prototype.** Things will break and times are estimates — always check the platform.
> Found a bug or have an idea? Use **"Found a bug? Have an idea?"** in the app, or open an [issue](../../issues/new/choose).

## What it does
- Finds the fastest trips from your location to any address (Montreal and greater Montreal first)
- Shows **when to leave the door**: walk to the stop + a boarding buffer (bus 2 min, metro/REM/train 5 min, adjustable)
- Adjustable walking speed (slow / normal / fast)
- Live vehicle times where the transit agency publishes them
- Turn-by-turn walking (left / right, stairs, elevators) and the street you come up on when leaving the metro, from OpenStreetMap
- How long each transfer really takes ("Quick transfer · under 1 min" vs "Long transfer · 5 min · 2 level changes")
- Where to stand on the platform for your exit or transfer: save your own tips, share them to be added for everyone
- "On your way": tap Start this trip to see which part of the trip you should be on now. At the end it asks if you made it: reroute if not, confetti if yes
- A "rush hour · usually busy" hint at typical weekday peak times (a rule of thumb, not live crowding)
- Saved places, kept only on your phone

## Privacy
No accounts, no ads, no tracking, no analytics. Saved places and settings stay in your phone's browser.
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
- Backup address search: [Photon](https://photon.komoot.io) by komoot
- Map & place data: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL

## Run it yourself
It's two static files: `index.html` (the app) and `roadmap.html`. Open it from any https web host (location needs https).

## Bug reports and feature ideas
Reports and "where to stand" tips go to **Jira** once the help desk address is set: put it,
encoded, in `FEEDBACK.jira` in `index.html` (the comment there shows how). They're then sent as
a pre-filled email from the person's own mail app to the Trajet Jira Service Management help desk:
private, no GitHub account needed.
Until that's set, the form opens a pre-filled GitHub issue, and the `Copy issues to Jira` GitHub
Action copies it to Jira (setup notes at the top of [`.github/workflows/jira-sync.yml`](.github/workflows/jira-sync.yml)).

## Versions

The version shows at the bottom of the page (for example "Trajet alpha 0.7") and is added automatically to every bug report, idea and where-to-stand tip. It reads `alpha 0.N`, where N is the number of the GitHub pull request that ships the release: bump `APP_VERSION` in `index.html` in that pull request.

## Tests
```
npm install && npx playwright install chromium
npm test
```
They cover the tip jar (amounts, the Interac e-Transfer button, show/copy of the address)
and the report form.

## License and credit
[MIT](LICENSE) © 2026 Valeria Petit: original idea, design and code.
**Forking?** You must keep the copyright notice, and please read the [fork notice](NOTICE.md):
visible credit, and if your fork takes tips, a share for the original.
