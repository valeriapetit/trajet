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

