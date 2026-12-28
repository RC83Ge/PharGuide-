import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY_MS, type DoseEntry, doseGroupFor, doseSlotsFor, entryGroupKey, exceedsDailyMaxAlone, nextSafeTime, parseMaxDailyMg, pruneOldEntries, summarizeLast24h } from './doseLog.ts';
import { LOCAL_MEDICATIONS_DB } from '../data/localMedicationsDb.ts';

test('parseMaxDailyMg lit les doses maximales de la base locale', () => {
  const cases: [string, number | null][] = [
    ['3 000 mg (3 g) par jour - max 4 g sous surveillance', 3000],
    ['6 comprimés par jour (soit 480 mg de phloroglucinol)', 480],
    ["1 200 mg / 24h en automédication (jusqu'à 2 400 mg sur ordonnance)", 1200],
    ["2 g à 3 g par jour chez l'adulte", 3000],
    ['8 à 16 bouffées par 24 heures (selon avis médical)', null],
    ["8 gélules (16 mg) par 24 heures chez l'adulte", 16],
    ["8 sachets ou 16 cuillères à café (80 ml) par 24h chez l'adulte", null],
    ['Variable selon prescription stricte (usuellement 0,5 à 1 mg/kg/jour en cure courte)', null],
    ['0,75 mg à 2 mg par 24 heures (jusqu\'à 4 mg max en milieu psychiatrique)', 2],
    ['1 à 2 sachets (10 g à 20 g) par 24 heures chez l\'adulte', 20000],
    ['2000 mg à 3000 mg par 24 heures chez l\'adulte', 3000],
    ['20 à 40 mg selon indication', 40],
    ['200 µg par jour', 0.2],
    ['', null],
    [undefined as unknown as string, null]
  ];
  for (const [text, expected] of cases) {
    assert.equal(parseMaxDailyMg(text), expected, text);
  }
});

test('parseMaxDailyMg ne plante sur aucune entrée de la base locale', () => {
  for (const med of Object.values(LOCAL_MEDICATIONS_DB)) {
    const mg = parseMaxDailyMg(med.maxDailyDosage?.generalMax);
    assert.ok(mg === null || (Number.isFinite(mg) && mg > 0), med.name);
  }
});

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;
const entry = (doseMg: number, hoursAgo: number, medKey = 'mol:paracétamol'): DoseEntry => ({
  id: `${medKey}-${hoursAgo}`, medKey, medName: medKey, doseMg, takenAt: NOW - hoursAgo * HOUR
});

test('summarizeLast24h ne compte que ce médicament sur 24 h glissantes', () => {
  const log = [entry(1000, 1), entry(1000, 7), entry(1000, 25), entry(400, 2, 'mol:ibuprofène')];
  const s = summarizeLast24h(log, 'mol:paracétamol', 3000, NOW);
  assert.equal(s.totalMg, 2000);
  assert.equal(s.entries.length, 2);
  assert.equal(s.lastTakenAt, NOW - HOUR);
  assert.equal(s.level, 'ok');
});

test('summarizeLast24h signale une dose proche ou dépassée', () => {
  assert.equal(summarizeLast24h([entry(1000, 1), entry(1500, 5)], 'mol:paracétamol', 3000, NOW).level, 'near');
  assert.equal(summarizeLast24h([entry(1000, 1), entry(1000, 5), entry(1000, 9)], 'mol:paracétamol', 3000, NOW).level, 'near');
  assert.equal(summarizeLast24h([entry(2000, 1), entry(1500, 5)], 'mol:paracétamol', 3000, NOW).level, 'over');
  assert.equal(summarizeLast24h([entry(2000, 1)], 'mol:paracétamol', null, NOW).level, 'unknown');
});

test('nextSafeTime donne le moment où la prise suivante reste sous le maximum', () => {
  const log = [entry(1000, 2), entry(1000, 10), entry(1000, 20)];
  assert.equal(nextSafeTime(log, 1000, 3000, NOW), NOW - 20 * HOUR + DAY_MS);
  assert.equal(nextSafeTime([entry(1000, 2)], 1000, 3000, NOW), null);
  assert.equal(nextSafeTime([], 5000, 3000, NOW), null);
});

test('pruneOldEntries oublie les prises de plus de 7 jours', () => {
  const kept = pruneOldEntries([entry(1000, 1), entry(1000, 24 * 8)], NOW);
  assert.equal(kept.length, 1);
});

test('doseGroupFor additionne les marques d\'une même substance', () => {
  const key = doseGroupFor('Doliprane').key;
  assert.equal(key, 'mol:paracétamol');
  for (const name of ['Efferalgan', 'DAFALGAN 1 g comprimé', 'Doliprane 1000 mg', 'Paracétamol', 'Panadol']) {
    assert.equal(doseGroupFor(name).key, key, name);
  }
  assert.equal(doseGroupFor('Doliprane').molecule, 'paracétamol');
  assert.equal(doseGroupFor('Advil 400 mg').key, doseGroupFor('Nurofen').key);
  assert.notEqual(doseGroupFor('Advil').key, key);
});

test('doseGroupFor laisse les associations et les inconnus à part', () => {
  assert.equal(doseGroupFor('Dafalgan codéiné').key, 'dafalgan codeine');
  assert.equal(doseGroupFor('Ixprim').key, 'ixprim');
  assert.equal(doseGroupFor('Ixprim', 'tramadol + paracétamol').key, 'ixprim');
  assert.equal(doseGroupFor('Inderal').molecule, null);
});

test('doseGroupFor utilise la substance donnée par la recherche en ligne', () => {
  assert.equal(doseGroupFor('Tylenol Extra', 'acetaminophen').key, 'mol:paracétamol');
  assert.equal(doseGroupFor('Inderal', 'propranolol').key, doseGroupFor('Avlocardyl', 'Propranolol').key);
});

test('les prises enregistrées sous un nom de marque comptent dans le total de la substance', () => {
  const NOW2 = 1_800_000_000_000;
  const old: DoseEntry = { id: 'a', medKey: 'efferalgan', medName: 'Efferalgan', doseMg: 1000, takenAt: NOW2 - 3600_000 };
  const fresh: DoseEntry = { id: 'b', medKey: 'mol:paracétamol', medName: 'Doliprane', doseMg: 1000, takenAt: NOW2 - 60_000 };
  assert.equal(entryGroupKey(old), 'mol:paracétamol');
  const s = summarizeLast24h([old, fresh, { ...fresh, id: 'c', medKey: 'mol:ibuprofène', medName: 'Advil' }], 'mol:paracétamol', 3000, NOW2);
  assert.equal(s.totalMg, 2000);
});

test('les fiches de la base locale de paracétamol et d\'ibuprofène partagent leur total', () => {
  const keyOf = (id: string) => doseGroupFor(LOCAL_MEDICATIONS_DB[id].name).key;
  for (const id of ['dafalgan', 'doliprane', 'paracetamol', 'efferalgan']) assert.equal(keyOf(id), 'mol:paracétamol', id);
  for (const id of ['advil', 'nurofen', 'ibuprofene']) assert.equal(keyOf(id), 'mol:ibuprofène', id);
  assert.equal(keyOf('aspirine'), keyOf('kardegic'));
  assert.equal(doseGroupFor(LOCAL_MEDICATIONS_DB['augmentin'].name).molecule, null);
});

test('les associations sont saisies par substance, avec la dose maximale de chaque substance', () => {
  const slots = doseSlotsFor('Dafalgan codéiné 500 mg/30 mg', undefined, '6 comprimés par jour');
  assert.deepEqual(slots.map(s => [s.key, s.maxMg]), [['mol:paracétamol', 3000], ['mol:codéine', 240]]);
  assert.deepEqual(doseSlotsFor('IXPRIM', undefined, undefined).map(s => s.key), ['mol:tramadol', 'mol:paracétamol']);
  assert.deepEqual(doseSlotsFor('Lamaline', undefined, undefined).map(s => [s.key, s.maxMg]), [['mol:paracétamol', 3000]]);
  const single = doseSlotsFor('Doliprane (Paracétamol)', undefined, '3 000 mg (3 g) par jour');
  assert.deepEqual(single.map(s => [s.key, s.maxMg]), [['mol:paracétamol', 3000]]);
});

test('le paracétamol d\'une association s\'ajoute au total du Doliprane', () => {
  const T = 1_800_000_000_000;
  const log: DoseEntry[] = [
    { id: '1', medKey: 'mol:paracétamol', medName: 'Doliprane', doseMg: 2000, takenAt: T - 5 * 3600_000 },
    { id: '2', medKey: 'mol:paracétamol', medName: 'Ixprim', doseMg: 650, takenAt: T - 3600_000 },
    { id: '3', medKey: 'mol:tramadol', medName: 'Ixprim', doseMg: 75, takenAt: T - 3600_000 }
  ];
  const s = summarizeLast24h(log, doseGroupFor('Doliprane').key, 3000, T);
  assert.equal(s.totalMg, 2650);
  assert.equal(s.level, 'near');
  assert.equal(summarizeLast24h(log, 'mol:tramadol', 400, T).totalMg, 75);
});

test('la base locale ne remplace jamais une association par la marque simple', async () => {
  const { findLocalMedication } = await import('../data/localMedicationsDb.ts');
  assert.equal(findLocalMedication('Dafalgan codéiné'), null);
  assert.equal(findLocalMedication('Ixprim'), null);
  assert.equal(findLocalMedication('codoliprane'), null);
  assert.match(findLocalMedication('Doliprane 1000 mg comprimé')!.name, /Doliprane/);
  assert.match(findLocalMedication('doliprane 1000mg')!.name, /Doliprane/);
  assert.match(findLocalMedication('paracétamol')!.name, /Paracétamol|Doliprane/);
});

test('les médicaments du rhume comptent leur paracétamol ou leur ibuprofène', () => {
  const keys = (name: string, ingredients?: string[]) => doseSlotsFor(name, undefined, undefined, ingredients).map(s => s.key);
  assert.deepEqual(keys('Fervex adulte'), ['mol:paracétamol']);
  assert.deepEqual(keys('Efferalgan Vitamine C 500 mg/200 mg'), ['mol:paracétamol']);
  assert.deepEqual(keys('Doliprane vitamine C'), ['mol:paracétamol']);
  assert.deepEqual(keys('Humex rhume'), ['mol:paracétamol', 'mol:pseudoéphédrine']);
  assert.deepEqual(keys('Dolirhume'), ['mol:paracétamol', 'mol:pseudoéphédrine']);
  assert.deepEqual(keys('Actifed Rhume jour et nuit'), ['mol:paracétamol', 'mol:pseudoéphédrine']);
  assert.deepEqual(keys('Rhinadvil'), ['mol:ibuprofène', 'mol:pseudoéphédrine']);
  assert.deepEqual(keys('Nurofen rhume'), ['mol:ibuprofène', 'mol:pseudoéphédrine']);
});

test('une association reconnue en ligne compte ses substances suivies', () => {
  const keys = (name: string, ingredients?: string[]) => doseSlotsFor(name, '', undefined, ingredients).map(s => s.key);
  assert.deepEqual(keys('Rhinureflex', ['Ibuprofen', 'pseudoéphédrine']), ['mol:ibuprofène', 'mol:pseudoéphédrine']);
  assert.deepEqual(keys('Tylenol Cold', ['acetaminophen', 'phenylephrine', 'dextromethorphan']), ['mol:paracétamol']);
  // Aucune substance suivie : le médicament reste compté sous son nom
  assert.deepEqual(keys('Gaviscon', ['alginate de sodium', 'bicarbonate de sodium']), ['gaviscon']);
  // Une seule substance listée : pas une association
  assert.deepEqual(keys('Paralgin', ['paracetamol']), ['mol:paracétamol']);
});

test('une prise qui dépasse à elle seule le maximum demande confirmation', () => {
  assert.equal(exceedsDailyMaxAlone(10000, 3000), true);
  assert.equal(exceedsDailyMaxAlone(1000, 3000), false);
  assert.equal(exceedsDailyMaxAlone(3000, 3000), false);
  assert.equal(exceedsDailyMaxAlone(99999999, null), false);
});
