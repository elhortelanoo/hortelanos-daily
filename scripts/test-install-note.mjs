import assert from 'node:assert/strict';
import { installPlatform, isInAppBrowser, isInstalled, installNoticeToShow, INSTALL_MAIN, INSTALL_STEPS, INAPP_MAIN, INAPP_NOTICE_KEY, INSTALL_NOTICE_KEY } from '../shell/install-notice.js';
import { totalBytes, formatMegabytes, needsDownloadNote, measureDownload, downloadedKey } from '../runner/download-size.js';

let ok = 0;
async function test(name, fn) { await fn(); ok += 1; console.log(`  ok  ${name}`); }

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const IOS_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
const IG = `${ANDROID} Instagram 300.0`;
const FB = `${IPHONE} [FBAN/FBIOS;FBAV/400]`;

await test('plataforma: iPhone y Chrome de iPhone son ios; iPad que se hace pasar por Mac también', () => {
  assert.equal(installPlatform({ ua: IPHONE }), 'ios');
  assert.equal(installPlatform({ ua: IOS_CHROME }), 'ios');
  assert.equal(installPlatform({ ua: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 5 }), 'ios');
  assert.equal(installPlatform({ ua: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 0 }), null);
});
await test('plataforma: Android es android; el navegador de Instagram o Facebook no instala', () => {
  assert.equal(installPlatform({ ua: ANDROID }), 'android');
  assert.equal(installPlatform({ ua: IG }), null);
  assert.equal(installPlatform({ ua: FB }), null);
});
await test('plataforma: ni ios ni android → ninguna', () => {
  assert.equal(installPlatform({ ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' }), null);
  assert.equal(installPlatform({}), null);
});
await test('instalada: modo standalone o navigator.standalone', () => {
  assert.equal(isInstalled({ standaloneMedia: true }), true);
  assert.equal(isInstalled({ navigatorStandalone: true }), true);
  assert.equal(isInstalled({}), false);
  assert.equal(isInstalled({ navigatorStandalone: undefined }), false);
});
await test('aviso: sale en táctil iOS/Android, una vez, y nunca si ya está instalada', () => {
  assert.equal(installNoticeToShow({ touch: true, installed: false, dismissed: false, platform: 'ios' }), 'ios');
  assert.equal(installNoticeToShow({ touch: true, installed: false, dismissed: false, platform: 'android' }), 'android');
  assert.equal(installNoticeToShow({ touch: true, installed: true, dismissed: false, platform: 'ios' }), null);
  assert.equal(installNoticeToShow({ touch: true, installed: false, dismissed: true, platform: 'android' }), null);
  assert.equal(installNoticeToShow({ touch: false, installed: false, dismissed: false, platform: 'android' }), null);
  assert.equal(installNoticeToShow({ touch: true, installed: false, dismissed: false, platform: null }), null);
});
await test('textos: el principal no dice «instalar» y es el pedido', () => {
  assert.equal(INSTALL_MAIN, "Añade Hortelano's Daily a tu pantalla de inicio para entrar con un toque.");
  assert.doesNotMatch(INSTALL_MAIN, /instal/i);
});
await test('textos: iPhone usa Compartir; Android el menú; ninguno pide «instalar» como acción', () => {
  assert.equal(INSTALL_STEPS.ios, 'Toca Compartir y luego «Añadir a pantalla de inicio».');
  assert.doesNotMatch(INSTALL_STEPS.ios, /instal/i);
  assert.match(INSTALL_STEPS.android, /^Abre el menú ⋮ y toca «Añadir a pantalla de inicio»/);
  assert.notEqual(INSTALL_STEPS.ios, INSTALL_STEPS.android);
});
await test('textos: «Instalar aplicación» solo aparece en Android y como nombre de botón entre comillas', () => {
  assert.match(INSTALL_STEPS.android, /el botón se llama «Instalar aplicación»/);
  assert.equal((INSTALL_STEPS.android.match(/instal/gi) || []).length, 1);
});

await test('navegador integrado: Instagram y Facebook lo son; Chrome y Safari normales no', () => {
  assert.equal(isInAppBrowser(IG), true);
  assert.equal(isInAppBrowser(FB), true);
  assert.equal(isInAppBrowser(`${IPHONE} musical_ly_38.0 BytedanceWebview/d8a21c6`), true);
  assert.equal(isInAppBrowser(`${ANDROID} WhatsApp/2.25`), true);
  assert.equal(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Version/4.0 Chrome/140 Mobile Safari/537.36'), true);
  assert.equal(isInAppBrowser(ANDROID), false);
  assert.equal(isInAppBrowser(IPHONE), false);
  assert.equal(isInAppBrowser(''), false);
});
await test('navegador integrado: en vez de nada, sale su aviso, una vez por dispositivo y solo en táctil', () => {
  const base = { touch: true, installed: false, dismissed: false, platform: null, inApp: true, inAppDismissed: false };
  assert.equal(installNoticeToShow(base), 'inapp');
  assert.equal(installNoticeToShow({ ...base, inAppDismissed: true }), null);
  assert.equal(installNoticeToShow({ ...base, touch: false }), null);
  // cerrar el de pantalla de inicio no cierra el del navegador integrado, ni al revés
  assert.equal(installNoticeToShow({ ...base, dismissed: true }), 'inapp');
  assert.equal(installNoticeToShow({ touch: true, installed: false, dismissed: false, platform: 'android', inApp: false, inAppDismissed: true }), 'android');
});
await test('navegador integrado: texto pedido y marca propia', () => {
  assert.equal(INAPP_MAIN, 'Para guardar tu progreso, abre esta página en Chrome o Safari');
  assert.notEqual(INAPP_NOTICE_KEY, INSTALL_NOTICE_KEY);
});
await test('peso: suma y formato con coma', () => {
  assert.equal(totalBytes([5469838, 1099441, 62290]), 6631569);
  assert.equal(formatMegabytes(6631569), '6,3 MB');
  assert.equal(formatMegabytes(1048576), '1,0 MB');
});
await test('peso: si falta algún tamaño no se inventa', () => {
  assert.equal(totalBytes([100, NaN]), null);
  assert.equal(totalBytes([100, 0]), null);
  assert.equal(totalBytes([]), null);
});
await test('peso: solo en táctil y solo la primera vez', () => {
  assert.equal(needsDownloadNote({ touch: true, downloaded: null }), true);
  assert.equal(needsDownloadNote({ touch: true, downloaded: 'rom/x.gz' }), false);
  assert.equal(needsDownloadNote({ touch: false, downloaded: null }), false);
  assert.equal(downloadedKey('dailyred'), 'hortelano:dailyred:downloaded');
});
await test('peso: measureDownload suma Content-Length y devuelve null si algo falla', async () => {
  const sizes = { a: 100, b: 250, c: 50 };
  const good = async (url, opts) => { assert.equal(opts.method, 'HEAD'); return { ok: true, headers: { get: () => String(sizes[url]) } }; };
  assert.equal(await measureDownload(['a', 'b', 'c'], good), 400);
  const noLen = async () => ({ ok: true, headers: { get: () => null } });
  assert.equal(await measureDownload(['a'], noLen), null);
  const notOk = async () => ({ ok: false, headers: { get: () => '10' } });
  assert.equal(await measureDownload(['a'], notOk), null);
  const boom = async () => { throw new Error('sin red'); };
  assert.equal(await measureDownload(['a'], boom), null);
});
console.log(`install-note: ${ok} ok, 0 fallos`);
