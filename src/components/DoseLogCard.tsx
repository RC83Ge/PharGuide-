import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, ClipboardList, Clock, Plus, Trash2 } from 'lucide-react';
import { MedicationInfo } from '../types';
import { getDoseLogFromDB, saveDoseLogToDB } from '../services/indexedDbService';
import { DoseEntry, DoseSummary, doseSlotsFor, entryGroupKey, exceedsDailyMaxAlone, formatMg, nextSafeTime, summarizeLast24h } from '../utils/doseLog';

interface DoseLogCardProps {
  med: MedicationInfo;
  className?: string;
}

const formatTime = (ts: number): string => {
  const date = new Date(ts);
  const time = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dayOffset = Math.round((new Date(date).setHours(0, 0, 0, 0) - today.getTime()) / 86400000);
  if (dayOffset === 0) return time;
  if (dayOffset === 1) return `demain ${time}`;
  if (dayOffset === -1) return `hier ${time}`;
  return `${date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} ${time}`;
};

const formatElapsed = (ms: number): string => {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `il y a ${rest ? `${hours} h ${rest.toString().padStart(2, '0')}` : `${hours} h`}`;
};

const LEVEL_STYLES = {
  ok: { bar: 'bg-emerald-500', text: 'text-emerald-800' },
  near: { bar: 'bg-amber-500', text: 'text-amber-800' },
  over: { bar: 'bg-red-600', text: 'text-red-700' },
  unknown: { bar: 'bg-slate-400', text: 'text-slate-700' }
};

const LEVEL_RANK = { unknown: 0, ok: 1, near: 2, over: 3 };

const parseDose = (raw: string | undefined): number => Number((raw ?? '').replace(',', '.'));
const isValidDose = (mg: number) => Number.isFinite(mg) && mg > 0;

export const DoseLogCard: React.FC<DoseLogCardProps> = ({ med, className = '' }) => {
  const slots = useMemo(
    () => doseSlotsFor(med.name, med.activeIngredient, med.maxDailyDosage?.generalMax, med.activeIngredients),
    [med.name, med.activeIngredient, med.maxDailyDosage, med.activeIngredients]
  );
  const isCombination = slots.some(s => s.fromCombination);
  const slotKeys = slots.map(s => s.key).join('|');
  const [log, setLog] = useState<DoseEntry[]>([]);
  const [doseInputs, setDoseInputs] = useState<Record<string, string>>({});
  const [now, setNow] = useState(Date.now());
  // Doses en attente de confirmation (une prise qui dépasse à elle seule le maximum sur 24 h)
  const [pendingConfirm, setPendingConfirm] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getDoseLogFromDB().then(entries => {
      if (cancelled) return;
      setLog(entries);
      // On repropose la dernière dose prise pour chaque substance
      const inputs: Record<string, string> = {};
      for (const slot of slots) {
        const last = entries
          .filter(e => entryGroupKey(e) === slot.key && (!isCombination || e.medName === med.name))
          .sort((a, b) => b.takenAt - a.takenAt)[0];
        inputs[slot.key] = last ? String(last.doseMg) : '';
      }
      setDoseInputs(inputs);
    });
    return () => { cancelled = true; };
  }, [slotKeys, med.name]);

  // Les prises sortent de la fenêtre de 24 h au fil du temps
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const rows = slots.map(slot => {
    const summary: DoseSummary = summarizeLast24h(log, slot.key, slot.maxMg, now);
    const doseMg = parseDose(doseInputs[slot.key]);
    const wouldExceed = isValidDose(doseMg) && slot.maxMg !== null && summary.totalMg + doseMg > slot.maxMg;
    const safeAt = wouldExceed
      ? nextSafeTime(log.filter(e => entryGroupKey(e) === slot.key), doseMg, slot.maxMg!, now)
      : null;
    return { slot, summary, doseMg, wouldExceed, safeAt };
  });

  const entries = rows.flatMap(r => r.summary.entries).sort((a, b) => b.takenAt - a.takenAt);
  const lastTakenAt = entries[0]?.takenAt ?? null;
  const isOver = rows.some(r => r.summary.level === 'over');
  const labelOf = (key: string) => slots.find(s => s.key === key)?.label ?? '';

  const updateLog = (next: DoseEntry[]) => {
    setLog(next);
    saveDoseLogToDB(next);
  };

  const addDose = () => {
    const toLog = rows.filter(r => isValidDose(r.doseMg));
    if (toLog.length === 0 || (isCombination && toLog.length < slots.length)) {
      toast.error(isCombination ? 'Indiquez la dose de chaque substance en mg.' : 'Indiquez la dose prise en mg.');
      return;
    }
    const suspicious = toLog.filter(r => exceedsDailyMaxAlone(r.doseMg, r.slot.maxMg));
    const confirmId = JSON.stringify(toLog.map(r => [r.slot.key, r.doseMg]));
    if (suspicious.length > 0 && pendingConfirm !== confirmId) {
      setPendingConfirm(confirmId);
      return;
    }
    setPendingConfirm(null);

    const takenAt = Date.now();
    const added: DoseEntry[] = toLog.map(r => ({
      id: `${takenAt}-${Math.random().toString(36).slice(2, 8)}`,
      medKey: r.slot.key,
      medName: med.name,
      doseMg: r.doseMg,
      takenAt
    }));
    const next = [...added, ...log];
    updateLog(next);
    setNow(takenAt);

    // On alerte sur la substance la plus proche de son maximum
    const worst = slots
      .map(slot => ({ slot, after: summarizeLast24h(next, slot.key, slot.maxMg, takenAt) }))
      .sort((a, b) => LEVEL_RANK[b.after.level] - LEVEL_RANK[a.after.level])[0];
    const what = isCombination || worst.slot.molecule ? `de ${worst.slot.label} ` : '';
    if (worst.after.level === 'over') {
      toast.error(`Dose maximale ${what}dépassée : ${formatMg(worst.after.totalMg)} sur 24 h (max ${formatMg(worst.slot.maxMg!)}). Demandez conseil à un pharmacien ou appelez le 15 en cas de doute.`, { duration: 10000 });
    } else if (worst.after.level === 'near') {
      toast.warning(`Attention : ${formatMg(worst.after.totalMg)} ${what}pris sur 24 h, proche du maximum de ${formatMg(worst.slot.maxMg!)}.`);
    } else {
      toast.success('Prise enregistrée.');
    }
  };

  const removeDose = (id: string) => updateLog(log.filter(e => e.id !== id));

  return (
    <div className={`p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-3 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-100">
            <ClipboardList className="w-4 h-4" />
          </div>
          <h3 className="text-sm font-bold text-slate-800 whitespace-nowrap">Journal des prises</h3>
        </div>
        {lastTakenAt !== null && (
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
            <Clock className="w-3 h-3" />
            Dernière prise {formatElapsed(now - lastTakenAt)}
          </span>
        )}
      </div>

      {isCombination && (
        <p className="text-[11px] text-slate-500">
          Association : indiquez la dose de chaque substance (voir la boîte). Chacune s'ajoute au total de cette substance, toutes marques confondues. Les autres substances (vitamine C, antihistaminique…) ne sont pas suivies.
        </p>
      )}

      {rows.map(({ slot, summary }) => {
        const styles = LEVEL_STYLES[summary.level];
        return (
          <div key={slot.key} className="space-y-1.5">
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-slate-600">
                {isCombination ? <strong className="font-semibold text-slate-700 capitalize">{slot.label}</strong> : 'Total sur les dernières 24 h'}
                {isCombination && ' sur 24 h'}
              </span>
              <span className={`font-bold whitespace-nowrap ${styles.text}`}>
                {formatMg(summary.totalMg)}{slot.maxMg !== null && ` / ${formatMg(slot.maxMg)}`}
              </span>
            </div>
            {!isCombination && slot.molecule && (
              <p className="text-[11px] text-slate-500">
                Toutes les marques de <strong className="font-semibold text-slate-700">{slot.molecule}</strong> sont additionnées.
              </p>
            )}
            {slot.maxMg !== null ? (
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-label={`${slot.label} sur 24 h`} aria-valuenow={Math.round((summary.ratio ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div className={`h-full ${styles.bar} transition-all`} style={{ width: `${Math.min(100, (summary.ratio ?? 0) * 100)}%` }} />
              </div>
            ) : !isCombination && (
              <p className="text-[11px] text-slate-500">
                Dose maximale non chiffrée en mg pour ce médicament : le total est affiché sans alerte.
              </p>
            )}
          </div>
        );
      })}

      {isOver && (
        <p className="flex items-start gap-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          Dose maximale sur 24 h dépassée. Ne reprenez pas ce médicament et demandez conseil à un pharmacien, ou appelez le 15 en cas de malaise.
        </p>
      )}

      <div className={`flex gap-2 ${isCombination ? 'flex-col' : 'items-end'}`}>
        <div className="flex-1 space-y-1.5">
          {slots.map(slot => (
            <div key={slot.key} className="relative">
              {isCombination && (
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 capitalize pointer-events-none">{slot.label}</span>
              )}
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={doseInputs[slot.key] ?? ''}
                onChange={(e) => {
                  setPendingConfirm(null);
                  setDoseInputs(prev => ({ ...prev, [slot.key]: e.target.value }));
                }}
                placeholder={isCombination ? '' : 'Dose prise'}
                aria-label={isCombination ? `Dose de ${slot.label} en mg` : 'Dose prise en mg'}
                className={`w-full py-2 ${isCombination ? 'pl-28' : 'pl-3'} pr-10 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200`}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">mg</span>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={addDose}
          className="py-2 px-3 rounded-xl justify-center bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all"
        >
          <Plus className="w-3.5 h-3.5" />
          {pendingConfirm ? 'Confirmer la prise' : 'Prise maintenant'}
        </button>
      </div>

      {pendingConfirm && (
        <p role="alert" className="flex items-start gap-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          {rows.filter(r => exceedsDailyMaxAlone(r.doseMg, r.slot.maxMg)).map(r =>
            `Une prise de ${formatMg(r.doseMg)}${isCombination || r.slot.molecule ? ` de ${r.slot.label}` : ''} dépasse à elle seule la dose maximale sur 24 h (${formatMg(r.slot.maxMg!)}).`
          ).join(' ')} Vérifiez la dose saisie, puis touchez « Confirmer la prise » si elle est exacte.
        </p>
      )}

      {rows.filter(r => r.wouldExceed).map(({ slot, safeAt }) => (
        <p key={slot.key} className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
          Cette prise ferait dépasser la dose maximale{isCombination || slot.molecule ? ` de ${slot.label}` : ''} sur 24 h
          {safeAt ? `. Elle sera possible à partir de ${formatTime(safeAt)}.` : '.'}
        </p>
      ))}

      {entries.length > 0 && (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {entries.map(entry => (
            <li key={entry.id} className="flex items-center justify-between gap-2 py-1.5 text-xs">
              <span className="text-slate-600">
                {formatTime(entry.takenAt)}
                {entry.medName.toLowerCase() !== med.name.toLowerCase() && (
                  <span className="ml-1.5 text-slate-500 capitalize">· {entry.medName}</span>
                )}
                {isCombination && entry.medName.toLowerCase() === med.name.toLowerCase() && (
                  <span className="ml-1.5 text-slate-500">· {labelOf(entryGroupKey(entry))}</span>
                )}
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="font-semibold text-slate-800">{formatMg(entry.doseMg)}</span>
                <button
                  type="button"
                  onClick={() => removeDose(entry.id)}
                  className="p-1 text-slate-400 hover:text-red-600"
                  title="Supprimer cette prise"
                  aria-label="Supprimer cette prise"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
