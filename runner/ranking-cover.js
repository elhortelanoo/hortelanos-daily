// Bajo el resultado, en la portada: la frase del final del combate y «Tú contra Horte». Sin respuesta
// no sale nada y la portada queda como siempre. Nada de esto va a la tarjeta de compartir.

import { fetchHorte, loadInstagram, rankingConfigured } from '../shared/ranking-client.js';
import { endPhrase } from '../shared/marcador-texto.js';
import { mineFromDay, renderVersus, versusOf } from '../shared/versus.js';
import { loadHistory } from './history-store.js';
import { dayOf } from './history.js';
import { MODE_DAILY } from './game-mode.js';

const REFRESH_MS = 60_000;
const $ = (id) => document.getElementById(id);

export function createCover({ gameId, attempts, bossName }) {
  const phrase = $('played-phrase');
  const box = $('played-versus');
  const button = $('versus-open');
  const dialog = $('versus-dialog');
  const landscape = window.matchMedia('(pointer: coarse) and (orientation: landscape)');
  let shown = null; // { date, mode, result, practice }
  let horte = null; // { date, data }
  let askedAt = 0;
  let askedDate = null;

  function paintPhrase() {
    const entry = shown.result && !shown.practice
      ? attempts.peek({ gameId, date: shown.date, mode: shown.mode }) : null;
    const text = entry?.done?.day
      ? endPhrase({ won: entry.result.outcome === 'won', boss: bossName(), day: entry.done.day }) : null;
    phrase.textContent = text ?? '';
    phrase.hidden = !text;
  }

  function myDay() {
    try { return mineFromDay(dayOf(loadHistory(), shown.date, shown.mode)); } catch { return null; }
  }

  // Si la caja no cabe en la portada (o en móvil horizontal), un botón que la abre aparte.
  function fit() {
    if (box.hidden) return;
    const card = box.closest('.card');
    const frame = card.getBoundingClientRect();
    if (!frame.height) return; // la portada no se ve: se mide cuando vuelva
    const spills = [...card.children].some((node) => {
      const r = node.getBoundingClientRect();
      return r.height && (r.top < frame.top - 1 || r.bottom > frame.bottom + 1);
    });
    if (landscape.matches || spills) {
      box.hidden = true;
      button.hidden = false;
    }
  }

  function paintVersus() {
    const wanted = shown.result && !shown.practice && shown.mode === MODE_DAILY;
    const vm = wanted && horte?.date === shown.date
      ? versusOf({ mine: myDay(), horte: horte.data, handle: loadInstagram(), today: shown.date }) : null;
    renderVersus(box, vm);
    renderVersus($('versus-dialog-box'), vm);
    button.hidden = true;
    if (!vm && dialog.open) dialog.close();
    if (vm) requestAnimationFrame(fit);
  }

  async function ask() {
    const { date, mode, result, practice } = shown;
    if (!result || practice || mode !== MODE_DAILY) return;
    if (askedDate === date && Date.now() - askedAt < REFRESH_MS) return;
    if ((await rankingConfigured(gameId)) !== true) return;
    askedDate = date;
    askedAt = Date.now();
    const reply = await fetchHorte(gameId, date);
    if (!reply.ok) { askedDate = null; return; } // sin respuesta no cuenta: se volverá a preguntar
    if (shown.date !== date) return;
    horte = { date, data: reply.data };
    paintVersus();
  }

  function render(next = shown) {
    if (!next || !phrase) return;
    shown = next;
    paintPhrase();
    paintVersus();
    void ask();
  }

  button?.addEventListener('click', () => dialog.showModal());
  $('versus-close')?.addEventListener('click', () => dialog.close());
  window.addEventListener('resize', () => { if (shown) paintVersus(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && shown) void ask(); });
  window.addEventListener('online', () => { if (shown) void ask(); });

  return { render };
}
