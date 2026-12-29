// Aviso «Añadir a pantalla de inicio» (solo táctil): una vez por dispositivo y nunca si ya está instalada.
// Aquí solo hay decisiones; el aviso lo pinta shell/app.js.

import { t } from '../shared/i18n.js';

export const INSTALL_NOTICE_KEY = 'hortelano:install-notice';
export const INAPP_NOTICE_KEY = 'hortelano:inapp-notice';

// «Barcelona» es Threads; «; wv)» es cualquier app de Android que abre la página dentro de ella.
const IN_APP = /(Instagram|FBAN|FBAV|FB_IAB|Line\/|MicroMessenger|Snapchat|TikTok|musical_ly|BytedanceWebview|WhatsApp|Barcelona|; wv\))/i;

/** ¿Es el navegador integrado de Instagram, Facebook, etc.? (ahí no se puede añadir a la pantalla de inicio ni se guarda bien el progreso) */
export function isInAppBrowser(ua = '') {
  return IN_APP.test(ua);
}

/** 'ios' | 'android' | null (otro sistema, o un navegador integrado que no puede instalar). */
export function installPlatform({ ua = '', platform = '', maxTouchPoints = 0 } = {}) {
  if (IN_APP.test(ua)) return null;
  if (/iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return null;
}

/** ¿Se abrió ya como app instalada? */
export function isInstalled({ standaloneMedia = false, navigatorStandalone = false } = {}) {
  return Boolean(standaloneMedia) || navigatorStandalone === true;
}

/**
 * Qué aviso enseñar: 'inapp' (navegador integrado), 'ios', 'android' o null (nada).
 * Cada aviso se enseña una vez por dispositivo: `dismissed` es el del de pantalla de inicio e
 * `inAppDismissed` el del navegador integrado.
 */
export function installNoticeToShow({ touch, installed, dismissed, platform, inApp = false, inAppDismissed = false }) {
  if (!touch) return null;
  if (inApp) return inAppDismissed ? null : 'inapp';
  if (installed || dismissed) return null;
  return platform === 'ios' || platform === 'android' ? platform : null;
}

// Sin la palabra «instalar» en el texto principal: no es una app que haya que descargar.
export const INSTALL_MAIN = t('shell.instalarPrincipal');

// «Instalar aplicación» solo aparece como nombre del botón que hay que pulsar en algunos navegadores Android.
export const INSTALL_STEPS = {
  ios: t('shell.instalarIos'),
  android: t('shell.instalarAndroid'),
};

// Navegador integrado (Instagram, Facebook…): no hay «Añadir a pantalla de inicio»; se pide abrir en Chrome o Safari.
export const INAPP_MAIN = t('shell.instalarInapp');
