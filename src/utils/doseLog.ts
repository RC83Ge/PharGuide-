// Journal des prises : calcul du total sur 24 heures glissantes par rapport à la dose maximale.

export interface DoseEntry {
  id: string;
  medKey: string; // Clé de regroupement : "mol:<substance>" ou nom normalisé du médicament
  medName: string;
  doseMg: number;
  takenAt: number; // Horodatage en millisecondes
}

// Substance active unique par marque ou DCI. Une association (ex. "Dafalgan codéiné", "Ixprim")
// n'est volontairement pas reconnue : elle reste suivie sous son propre nom.
const MOLECULES: Record<string, string[]> = {
  'paracétamol': ['paracetamol', 'acetaminophen', 'acetaminophene', 'doliprane', 'dafalgan', 'efferalgan', 'perfalgan', 'panadol', 'dolko', 'paralyoc'],
  'ibuprofène': ['ibuprofene', 'ibuprofen', 'advil', 'nurofen', 'antarene', 'spedifen', 'brufen'],
  'acide acétylsalicylique': ['acide acetylsalicylique', 'aspirine', 'aspirin', 'aspegic', 'kardegic', 'aspro'],
  'tramadol': ['tramadol', 'topalgic', 'contramal', 'monotramal'],
  'phloroglucinol': ['phloroglucinol', 'spasfon'],
  'amoxicilline': ['amoxicilline', 'amoxicillin', 'clamoxyl'],
  'salbutamol': ['salbutamol', 'ventoline'],
  'ésoméprazole': ['esomeprazole', 'inexium'],
  'oméprazole': ['omeprazole', 'mopral'],
  'lopéramide': ['loperamide', 'imodium'],
  'prednisolone': ['prednisolone', 'solupred'],
  'desloratadine': ['desloratadine', 'aerius'],
  'cétirizine': ['cetirizine', 'zyrtec', 'virlix'],
  'alprazolam': ['alprazolam', 'xanax'],
  'bromazépam': ['bromazepam', 'lexomil'],
  'atorvastatine': ['atorvastatine', 'tahor'],
  'lévothyroxine': ['levothyroxine', 'levothyrox', 'euthyrox'],
  'metformine': ['metformine', 'metformin', 'glucophage'],
  'apixaban': ['apixaban', 'eliquis'],
  'rivaroxaban': ['rivaroxaban', 'xarelto'],
  'bisoprolol': ['bisoprolol', 'cardensiel'],
  'amlodipine': ['amlodipine', 'amlor'],
  'trimébutine': ['trimebutine', 'debridat']
};

const MOLECULE_BY_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(MOLECULES).flatMap(([molecule, names]) => names.map(n => [n, molecule]))
);

// Mots qui décrivent le dosage ou la forme et ne changent pas la substance
const FORM_WORDS = new Set([
  'mg', 'g', 'µg', 'mcg', 'ml', 'ui', 'cp', 'cpr', 'comprime', 'comprimes', 'gelule', 'gelules', 'sachet', 'sachets',
  'sirop', 'suppositoire', 'suppositoires', 'effervescent', 'effervescents', 'orodispersible', 'orodispersibles',
  'pellicule', 'pellicules', 'secable', 'buvable', 'solution', 'injectable', 'poudre', 'suspension', 'lp', 'adulte',
  'adultes', 'enfant', 'enfants', 'nourrisson', 'nourrissons', 'gouttes', 'capsule', 'capsules', 'microgranules',
  'gastro', 'resistant', 'resistante', 'flash', 'tab', 'tablet', 'tablets', 'de', 'en', 'pour', 'a'
]);

const normalizeName = (name: string): string =>
  name.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Retire dosage et forme : "Doliprane 1000 mg comprimé" -> "doliprane"
export const coreName = (name: string): string =>
  normalizeName(name)
    .split(/[^a-z0-9µ]+/)
    .filter(t => t && !/^\d/.test(t) && !FORM_WORDS.has(t))
    .join(' ');

export interface DoseGroup {
  key: string;
  molecule: string | null; // Substance affichée quand les marques sont additionnées
}

// Clé de regroupement : toutes les marques d'une même substance active partagent le même total.
// activeIngredient (fourni par la recherche en ligne) n'est utilisé que pour une substance unique.
export function doseGroupFor(name: string, activeIngredient?: string | null): DoseGroup {
  // "Doliprane (Paracétamol)" : le nom avant la parenthèse suffit
  const known = MOLECULE_BY_NAME[coreName(name.split('(')[0])] ?? MOLECULE_BY_NAME[coreName(name)];
  if (known) return { key: `mol:${known}`, molecule: known };

  const ingredient = activeIngredient?.trim();
  if (ingredient && !/[+,;/&]|\s(et|and|avec)\s/i.test(ingredient)) {
    const core = coreName(ingredient);
    const molecule = MOLECULE_BY_NAME[core] ?? (core ? ingredient.toLowerCase() : null);
    if (molecule) return { key: `mol:${MOLECULE_BY_NAME[core] ?? core}`, molecule };
  }

  return { key: normalizeName(name), molecule: null };
}

// Associations connues et leurs substances. Seules les substances qui ont une dose maximale
// de référence (REFERENCE_MAX_MG) sont demandées : la vitamine C ou un antihistaminique ne le sont pas.
// Le paracétamol du Fervex s'ajoute ainsi à celui du Doliprane.
const COMBINATIONS: Record<string, string[]> = {
  'dafalgan codeine': ['paracétamol', 'codéine'],
  'codoliprane': ['paracétamol', 'codéine'],
  'klipal codeine': ['paracétamol', 'codéine'],
  'prontalgine': ['paracétamol', 'codéine', 'caféine'],
  'ixprim': ['tramadol', 'paracétamol'],
  'zaldiar': ['tramadol', 'paracétamol'],
  'lamaline': ['paracétamol', 'opium', 'caféine'],
  'izalgi': ['paracétamol', 'opium'],
  'fervex': ['paracétamol', 'phéniramine', 'acide ascorbique'],
  'efferalgan vitamine c': ['paracétamol', 'acide ascorbique'],
  'doliprane vitamine c': ['paracétamol', 'acide ascorbique'],
  'humex rhume': ['paracétamol', 'pseudoéphédrine', 'chlorphénamine'],
  'dolirhume': ['paracétamol', 'pseudoéphédrine'],
  'actifed rhume': ['paracétamol', 'pseudoéphédrine'],
  'actifed rhume jour et nuit': ['paracétamol', 'pseudoéphédrine', 'diphénhydramine'],
  'rhinadvil': ['ibuprofène', 'pseudoéphédrine'],
  'rhinadvil rhume': ['ibuprofène', 'pseudoéphédrine'],
  'nurofen rhume': ['ibuprofène', 'pseudoéphédrine']
};

// Dose maximale de référence chez l'adulte, utilisée pour les substances d'une association
export const REFERENCE_MAX_MG: Record<string, number> = {
  'paracétamol': 3000,
  'ibuprofène': 1200,
  'tramadol': 400,
  'codéine': 240,
  'pseudoéphédrine': 240
};

export function combinationFor(name: string): string[] | null {
  return COMBINATIONS[coreName(name.split('(')[0])] ?? COMBINATIONS[coreName(name)] ?? null;
}

export interface DoseSlot extends DoseGroup {
  label: string;
  maxMg: number | null;
  fromCombination: boolean; // La dose saisie est celle d'une substance de l'association, pas du médicament
}

const toMolecule = (ingredient: string): string => {
  const core = coreName(ingredient);
  return MOLECULE_BY_NAME[core] ?? (Object.keys(REFERENCE_MAX_MG).find(m => coreName(m) === core) ?? ingredient.trim().toLowerCase());
};

const combinationSlots = (molecules: string[]): DoseSlot[] =>
  [...new Set(molecules)]
    .filter(molecule => REFERENCE_MAX_MG[molecule] !== undefined)
    .map(molecule => ({ key: `mol:${molecule}`, molecule, label: molecule, maxMg: REFERENCE_MAX_MG[molecule], fromCombination: true }));

// Ce qu'on saisit pour une prise : une dose pour un médicament simple, une par substance suivie pour une association.
// activeIngredients (recherche en ligne) liste toutes les substances d'une association absente du tableau.
export function doseSlotsFor(
  name: string,
  activeIngredient: string | null | undefined,
  generalMax: string | null | undefined,
  activeIngredients?: string[] | null
): DoseSlot[] {
  const known = combinationFor(name);
  const fromSearch = (activeIngredients ?? []).filter(i => typeof i === 'string' && i.trim());
  const molecules = known ?? (fromSearch.length > 1 ? fromSearch.map(toMolecule) : null);
  if (molecules) {
    const slots = combinationSlots(molecules);
    if (slots.length > 0) return slots;
  }
  const group = doseGroupFor(name, activeIngredient || (fromSearch.length === 1 ? fromSearch[0] : undefined));
  return [{ ...group, label: group.molecule ?? name, maxMg: parseMaxDailyMg(generalMax), fromCombination: false }];
}

// Une seule prise qui dépasse déjà le maximum sur 24 h est presque toujours une faute de frappe
export const exceedsDailyMaxAlone = (doseMg: number, maxMg: number | null): boolean =>
  maxMg !== null && doseMg > maxMg;

// Les prises enregistrées avant le regroupement par substance gardent leur nom : on les rattache ici
export const entryGroupKey = (entry: DoseEntry): string =>
  entry.medKey.startsWith('mol:') ? entry.medKey : doseGroupFor(entry.medName).key;

export type DoseLevel = 'ok' | 'near' | 'over' | 'unknown';

export interface DoseSummary {
  entries: DoseEntry[]; // Prises des dernières 24 h, la plus récente d'abord
  totalMg: number;
  maxMg: number | null;
  ratio: number | null;
  level: DoseLevel;
  lastTakenAt: number | null;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
export const NEAR_RATIO = 0.8;
// Les prises plus anciennes ne servent plus au calcul et sont oubliées
export const RETENTION_MS = 7 * DAY_MS;

const NUMBER = String.raw`\d+(?:[   ]\d{3})*(?:[.,]\d+)?`;
const UNIT = String.raw`mg|g|µg|μg|mcg`;
// Une quantité ("3 000 mg") ou une fourchette ("20 mg à 40 mg", "2 à 3 g"), hors doses par kilo
const MASS_RE = new RegExp(
  String.raw`(${NUMBER})\s*(?:(${UNIT})\s*)?(?:(?:à|-)\s*(${NUMBER})\s*)?(${UNIT})(?![a-zà-ÿ])(?!\s*\/\s*kg)`,
  'i'
);

const toNumber = (raw: string): number => Number(raw.replace(/[   ]/g, '').replace(',', '.'));

const toMg = (value: number, unit: string): number => {
  const u = unit.toLowerCase();
  if (u === 'g') return value * 1000;
  if (u === 'mg') return value;
  return value / 1000; // µg / mcg
};

// Extrait la dose maximale en mg d'un texte comme "3 000 mg (3 g) par jour".
// Pour une fourchette, on garde la borne haute. Renvoie null si aucune masse n'est lisible
// (bouffées, sachets, dose par kilo...).
export function parseMaxDailyMg(text: string | undefined | null): number | null {
  if (!text) return null;
  const match = text.match(MASS_RE);
  if (!match) return null;
  const [, first, firstUnit, second, unit] = match;
  // "2 à 3 g" : seule la borne haute porte l'unité ; "2000 mg à 3000 mg" : chaque borne a la sienne
  const low = toMg(toNumber(first), firstUnit ?? unit);
  const value = second ? Math.max(low, toMg(toNumber(second), unit)) : low;
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function summarizeLast24h(entries: DoseEntry[], medKey: string, maxMg: number | null, now = Date.now()): DoseSummary {
  const recent = entries
    .filter(e => entryGroupKey(e) === medKey && e.takenAt <= now && now - e.takenAt < DAY_MS)
    .sort((a, b) => b.takenAt - a.takenAt);
  const totalMg = recent.reduce((sum, e) => sum + e.doseMg, 0);
  const ratio = maxMg ? totalMg / maxMg : null;
  const level: DoseLevel = ratio === null ? 'unknown' : ratio > 1 ? 'over' : ratio >= NEAR_RATIO ? 'near' : 'ok';

  return {
    entries: recent,
    totalMg,
    maxMg,
    ratio,
    level,
    lastTakenAt: recent[0]?.takenAt ?? null
  };
}

// Heure à partir de laquelle une nouvelle dose ne fait plus dépasser le maximum sur 24 h
export function nextSafeTime(entries: DoseEntry[], doseMg: number, maxMg: number, now = Date.now()): number | null {
  const recent = entries.filter(e => now - e.takenAt < DAY_MS).sort((a, b) => a.takenAt - b.takenAt);
  let total = recent.reduce((sum, e) => sum + e.doseMg, 0);
  if (total + doseMg <= maxMg) return null;
  for (const e of recent) {
    total -= e.doseMg;
    if (total + doseMg <= maxMg) return e.takenAt + DAY_MS;
  }
  return null; // La dose seule dépasse déjà le maximum
}

export const pruneOldEntries = (entries: DoseEntry[], now = Date.now()): DoseEntry[] =>
  entries.filter(e => now - e.takenAt < RETENTION_MS);

export const formatMg = (mg: number): string =>
  mg >= 1000 ? `${(mg / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} g` : `${mg.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} mg`;
