import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findLocalMedication, LOCAL_MEDICATIONS_DB, MEDICATION_ALIASES, searchNameFromSuggestion } from './localMedicationsDb.ts';
import { doseGroupFor } from '../utils/doseLog.ts';

test("un alias ne mène jamais à la fiche d'une autre substance", () => {
  for (const [alias, key] of Object.entries(MEDICATION_ALIASES)) {
    const target = LOCAL_MEDICATIONS_DB[key];
    assert.ok(target, `alias « ${alias} » vers une fiche absente`);
    const aliasGroup = doseGroupFor(alias);
    const targetGroup = doseGroupFor(target.name);
    if (aliasGroup.molecule && targetGroup.molecule) {
      assert.equal(aliasGroup.molecule, targetGroup.molecule, `« ${alias} » affiche ${target.name}`);
    }
  }
});

test('les médicaments voisins ne sont pas remplacés par la fiche locale', () => {
  for (const name of ['Zyrtec', 'cétirizine', 'Xarelto', 'rivaroxaban', 'Crestor', 'rosuvastatine', 'Eupantol', 'pantoprazole',
    'Cortancyl', 'Célestène', 'cortisone', 'Bricanyl', 'Perfalgan', 'doli', 'amox', 'Movicol', 'Transipeg', 'alginate']) {
    assert.equal(findLocalMedication(name), null, name);
  }
});

test('les noms exacts restent trouvés hors ligne', () => {
  assert.equal(findLocalMedication('Doliprane 1000 mg')?.name, 'Doliprane (Paracétamol)');
  assert.equal(findLocalMedication('Eliquis')?.name, 'Eliquis (Apixaban)');
  assert.equal(findLocalMedication('apixaban')?.name, 'Eliquis (Apixaban)');
  assert.equal(findLocalMedication('Tahor 80')?.name, 'Tahor (Atorvastatine)');
});

test('une alternative cliquée est recherchée par son nom seul', () => {
  assert.equal(searchNameFromSuggestion('Dafalgan (Paracétamol)'), 'Dafalgan');
  assert.equal(searchNameFromSuggestion('Spasfon (en cas de spasmes abdominaux)'), 'Spasfon');
  assert.equal(searchNameFromSuggestion("Ibuprofène (Advil, Nurofen) en l'absence de contre-indication digestive ou rénale"), 'Ibuprofène');
  assert.equal(searchNameFromSuggestion('Efferalgan'), 'Efferalgan');
  assert.equal(findLocalMedication(searchNameFromSuggestion('Dafalgan (Paracétamol)'))?.name, 'Dafalgan (Paracétamol)');
});
