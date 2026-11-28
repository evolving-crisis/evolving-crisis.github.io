const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.window = {};
globalThis.document = { addEventListener(){} };
if(typeof globalThis.CustomEvent !== 'function'){
  globalThis.CustomEvent = class CustomEvent extends Event{
    constructor(type, options = {}){
      super(type);
      this.detail = options.detail;
    }
  };
}

const {
  TypingEngine, strokeQuality, normalizeStrokeReports, mergeStrokeReports, buildCommunityStrokeInsights
} = require('../app.js');

test('accent variants receive descending partial credit while unrelated strokes miss', () => {
  assert.equal(strokeQuality('è', 'é'), 0.75);
  assert.equal(strokeQuality('è', 'e'), 0.45);
  assert.equal(strokeQuality('è', 'x'), 0);
  assert.equal(strokeQuality('é', 'e\u0301'), 1);
});

test('typing stats preserve exact and weighted correctness separately', () => {
  const engine = new TypingEngine({ text:'è' });
  let detail;
  engine.addEventListener('keystroke', event => { detail = event.detail; });
  engine.typeChar('é');

  assert.equal(detail.quality, 0.75);
  assert.equal(detail.correct, false);
  assert.equal(engine.getStats().correctKeystrokes, 0);
  assert.equal(engine.getStats().weightedCorrectKeystrokes, 0.75);
  assert.equal(engine.getStats().accuracy, 75);
  assert.equal(engine.getStats().errors, 1);
});

test('stroke reports reject invalid versions and merge snapshots without double counting', () => {
  const previous = {
    version:1,
    lessons:{
      lesson:{ characters:{ 'è':{
        firstAt:'2026-01-02T20:00:00-05:00', attempts:5, misses:1, mistakeWeight:0.75
      } } }
    }
  };
  const next = {
    version:1,
    lessons:{
      lesson:{ characters:{ 'è':{
        firstAt:'2026-01-02T22:00:00+03:00', attempts:7, misses:3, mistakeWeight:2.25
      } } }
    }
  };
  const merged = mergeStrokeReports(previous, next);
  const report = merged.lessons.lesson.characters['è'];

  assert.equal(report.firstAt, '2026-01-02T22:00:00+03:00');
  assert.equal(report.attempts, 7);
  assert.equal(report.misses, 3);
  assert.equal(report.mistakeWeight, 2.25);
  assert.equal(normalizeStrokeReports({ version:2, lessons:{} }), null);
});

test('arcade stroke atlas finds earliest reports, weighted common misses, and exact accent collections', () => {
  const insights = buildCommunityStrokeInsights([
    {
      userId:'alice',
      strokeReports:{ version:1, lessons:{ lesson:{ characters:{
        'è':{ firstAt:'2026-01-02T00:00:00Z', attempts:7, misses:3, mistakeWeight:2.5 },
        'é':{ firstAt:'2026-01-03T00:00:00Z', attempts:2, misses:1, mistakeWeight:0.45 }
      } } } }
    },
    {
      userId:'bob',
      strokeReports:{ version:1, lessons:{ lesson:{ characters:{
        'è':{ firstAt:'2026-01-01T00:00:00Z', attempts:5, misses:4, mistakeWeight:4 },
        'é':{ firstAt:'2026-01-04T00:00:00Z', attempts:1, misses:1, mistakeWeight:0.75 },
        'ñ':{ firstAt:'2026-01-05T00:00:00Z', attempts:3, misses:0, mistakeWeight:0 }
      } } } }
    },
    { userId:'quiet-profile' }
  ]);

  const firstAccent = insights.firstReports.find(report => report.lessonId === 'lesson' && report.character === 'è');
  const commonAccentMiss = insights.missLeaders.find(miss => miss.character === 'è');
  const collectedE = insights.accentTrail.find(glyph => glyph.character === 'é');
  const collectedN = insights.accentTrail.find(glyph => glyph.character === 'ñ');

  assert.deepEqual(firstAccent.userIds, ['bob']);
  assert.equal(insights.profileStats.get('bob').firstStrokeClaims, 2);
  assert.equal(commonAccentMiss.misses, 7);
  assert.equal(commonAccentMiss.mistakeWeight, 6.5);
  assert.equal(commonAccentMiss.profileCount, 2);
  assert.equal(collectedE.profileCount, 1);
  assert.equal(collectedN.profileCount, 1);
  assert.equal(insights.discoveredAccentGlyphs, 3);
  assert.equal(insights.reportingProfiles, 2);
});