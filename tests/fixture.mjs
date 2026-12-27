// A sample Papineau → Berri-UQAM → Lionel-Groulx trip in the router's reply format, shared by the tests.
/* A trip leaving 10 min from "now" (fixed to a Tuesday 8:00 for the rush-hour check). */
export const NOW = new Date('2026-12-15T08:00:00-05:00');
export const at = m => new Date(NOW.getTime() + m * 60000).toISOString();
export const step = (relativeDirection, streetName, distance, fromLevel = 0, toLevel = 0) =>
  ({ relativeDirection, streetName, distance, fromLevel, toLevel, polyline: { points: '', precision: 7, length: 0 }, exit: '', stayOn: false, area: false });
export const PLAN = {
  itineraries: [{
    startTime: at(2), endTime: at(40), duration: 38 * 60, transfers: 1,
    legs: [
      { mode: 'WALK', startTime: at(2), endTime: at(10), duration: 480, distance: 600, from: { name: 'START' }, to: { name: 'Papineau' },
        steps: [step('DEPART', 'Rue Ontario Est', 200), step('CONTINUE', 'Rue Ontario Est', 150), step('LEFT', 'Avenue Papineau', 240), step('STAIRS', '', 10, 0, -1)] },
      { mode: 'SUBWAY', routeShortName: '1', routeColor: '00a650', headsign: 'Angrignon', startTime: at(12), endTime: at(15), duration: 180,
        from: { name: 'Papineau' }, to: { name: 'Berri-UQAM' }, intermediateStops: [{}] },
      { mode: 'WALK', startTime: at(15), endTime: at(20), duration: 300, distance: 280, from: { name: 'Berri-UQAM' }, to: { name: 'Berri-UQAM' },
        steps: [step('DEPART', '', 60, -1, -1), step('STAIRS', '', 20, -1, -2), step('RIGHT', '', 150, -2, -2), step('STAIRS', '', 20, -2, -3)] },
      { mode: 'SUBWAY', routeShortName: '2', routeColor: 'f58025', headsign: 'Côte-Vertu', startTime: at(21), endTime: at(30), duration: 540,
        from: { name: 'Berri-UQAM' }, to: { name: 'Lionel-Groulx' }, intermediateStops: [{}, {}, {}] },
      { mode: 'WALK', startTime: at(30), endTime: at(40), duration: 600, distance: 700, from: { name: 'Lionel-Groulx' }, to: { name: 'END' },
        steps: [step('DEPART', '', 40, -1, -1), step('STAIRS', 'Rue Atwater', 15, -1, 0), step('RIGHT', 'Rue Atwater', 300), step('SLIGHTLY_LEFT', 'Rue Notre-Dame Ouest', 4), step('LEFT', 'Rue Notre-Dame Ouest', 340)] }
    ]
  }]
};


/* TRAJ-41: the same trip with map points, paths (as the router encodes them) and stop times */
/* Google polyline, as the trip planner sends it */
export function enc(pts, precision = 6) {
  const f = 10 ** precision; let out = '', pa = 0, po = 0;
  const one = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lat, lon] of pts) { const a = Math.round(lat * f), o = Math.round(lon * f); out += one(a - pa) + one(o - po); pa = a; po = o; }
  return out;
}
const PL = (pts, precision = 6) => ({ points: enc(pts, precision), precision, length: pts.length });
const P = { START: [45.5270, -73.5490], PAP: [45.5238, -73.5524], BEA: [45.5191, -73.5560], BER: [45.5153, -73.5610],
  S1: [45.5101, -73.5675], S2: [45.5000, -73.5700], S3: [45.4900, -73.5760], LG: [45.4826, -73.5797], END: [45.4806, -73.5770] };
const place = (name, k) => ({ name, lat: P[k][0], lon: P[k][1], stopId: 'stm_' + k });
export function planXp() {
  const p = structuredClone(PLAN), L = p.itineraries[0].legs;
  Object.assign(L[0], { from: place('START', 'START'), to: place('Papineau', 'PAP'), legGeometry: PL([P.START, P.PAP]) });
  Object.assign(L[1], { from: place('Papineau', 'PAP'), to: place('Berri-UQAM', 'BER'), legGeometry: PL([P.PAP, P.BEA, P.BER]),
    tripId: 'T1', intermediateStops: [{ ...place('Beaudry', 'BEA'), arrival: at(13.4), departure: at(13.6) }] });
  Object.assign(L[2], { from: place('Berri-UQAM', 'BER'), to: place('Berri-UQAM', 'BER'), legGeometry: PL([P.BER, P.BER]) });
  Object.assign(L[3], { from: place('Berri-UQAM', 'BER'), to: place('Lionel-Groulx', 'LG'), legGeometry: PL([P.BER, P.S1, P.S2, P.S3, P.LG]),
    tripId: 'T2', intermediateStops: [{ ...place('Place-des-Arts', 'S1'), arrival: at(23), departure: at(23.5) }, { ...place('Peel', 'S2'), arrival: at(25), departure: at(25.5) }, { ...place('Atwater', 'S3'), arrival: at(27.5), departure: at(28) }] });
  Object.assign(L[4], { from: place('Lionel-Groulx', 'LG'), to: place('END', 'END'), legGeometry: PL([P.LG, P.END]) });
  return p;
}

/* Daylight Bauhaus (alpha 0.94): settings live in the "options" sheet, the rest in the "menu" sheet, and results
   have their own screen. These open the right sheet first, the way a person would, then hand back the control. */
const OPENER = { optSheet: '#optBtn', menuSheet: '#menuBtn' };
export async function reveal(page, sel) {
  const id = await page.evaluate(s => { const d = document.querySelector(s)?.closest('dialog.sheet'); return d && !d.open ? d.id : null; }, sel);
  if (id) {
    if (id === 'optSheet' && await page.evaluate(() => document.body.classList.contains('xp'))) await page.locator('#xpBack').click();
    await page.locator(OPENER[id]).click();
  }
  return page.locator(sel);
}
export async function closeSheets(page) {
  for (const id of ['optSheet', 'menuSheet']) if (await page.evaluate(i => document.getElementById(i).open, id)) await page.locator(`#${id} .shx`).click();
}
/* "search again": from the results screen, back to the search, then the arrow */
export async function go(page) {
  await closeSheets(page);
  if (await page.evaluate(() => document.body.classList.contains('res') && !document.getElementById('goBtn').checkVisibility())) await page.locator('#backBtn').click();
  await page.locator('#goBtn').click();
}
