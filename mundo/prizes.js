// El premio de una partida acabada (sello o medalla). Va en su marca, en la misma escritura que «acabada», y de
// ahí se pasa a localStorage: si no cabe, o el navegador se cierra antes de que llegue al disco, se repone al
// abrir. Reponer no duplica ni mejora nada: un sello nunca baja y una medalla se tiene o no.

import { addMedal, loadMedals, saveMedals } from '../shared/mundo-medallas.js';
import { GOLD, addStamp, loadStamps, saveStamps } from '../shared/mundo-sellos.js';

/** ¿Está ya en localStorage lo que da este premio? */
export function hasPrize(prize, storage = undefined) {
  const stamp = prize.sello ? loadStamps(storage).sellos[prize.champion] : null;
  if (prize.sello && stamp?.sello !== GOLD && stamp?.sello !== prize.sello) return false;
  return !Number.isInteger(prize.medal) || Object.hasOwn(loadMedals(storage).medallas, prize.medal);
}

/** false si no se ha podido guardar. */
export function payPrize(prize, storage = undefined) {
  let saved = true;
  if (prize.sello) saved = saveStamps(addStamp(loadStamps(storage), prize.champion, prize.sello, prize.date), storage);
  if (Number.isInteger(prize.medal)) saved = saveMedals(addMedal(loadMedals(storage), prize.medal, prize.date), storage) && saved;
  return saved;
}

/** Repone los premios apuntados que falten. Devuelve cuántos ha dado y cuántos siguen sin poder guardarse. */
export async function settlePrizes(ledger, storage = undefined) {
  let paid = 0;
  let owed = 0;
  for (const { id, mark } of await ledger.prizes()) {
    if (!hasPrize(mark.prize, storage)) {
      if (!payPrize(mark.prize, storage)) { owed += 1; continue; }
      paid += 1;
    }
    if (!mark.prize.paid) await ledger.write(id, { ...mark, prize: { ...mark.prize, paid: true } });
  }
  return { paid, owed };
}
