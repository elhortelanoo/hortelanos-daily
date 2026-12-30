// Campamento: fondo vivo de la pantalla de juego. Un solo lienzo de 640x360 píxeles lógicos.
// Es el del diseño aprobado, con dos cambios: es un módulo, y en pausa no queda ningún temporizador
// en marcha (mientras se juega no puede gastar nada).

const DIR = new URL('./campamento/', import.meta.url);
const RIVALES = { dailycintia: 'cintia', dailyred: 'red', dailygold: 'gold', dailysteven: 'steven' };

/** Imagen del entrenador junto a la hoguera; null en un daily que aún no la tiene. */
export function campRival(gameId) {
  return Object.hasOwn(RIVALES, gameId) ? new URL(`rival-${RIVALES[gameId]}.png`, DIR).href : null;
}

/** Rutas de las capas del fondo. */
export const CAMP_LAYERS = Object.fromEntries(['escena', 'frente', 'atlas', 'espada'].map((n) => [n, new URL(`${n}.png`, DIR).href]));

  var ATLAS = {lugia:[0,0,64,6],ho_oh:[0,64,64,4],rayquaza:[0,128,64,1],lunala:[0,192,32,0],cresselia:[128,192,32,1],latias:[0,224,32,2],latios:[128,224,32,2],noctowl:[0,256,32,7],crobat:[128,256,32,3],zubat:[0,288,32,4],altaria:[128,288,32,6],drifloon:[0,320,32,4],dragonite:[128,320,32,2],moltres:[0,352,32,5],hoothoot:[128,352,32,3],charmander:[0,384,32,2],cyndaquil:[128,384,32,2],vulpix:[0,416,32,2],growlithe:[128,416,32,2],torchic:[0,448,32,2],chimchar:[128,448,32,2],litten:[0,480,32,0],fennekin:[128,480,32,1],fuecoco:[0,512,32,1],ponyta:[128,512,32,2],houndour:[0,544,32,2],slugma:[128,544,32,2],flareon:[0,576,32,2],arcanine:[128,576,32,2],salandit:[0,608,32,0],magby:[128,608,32,2],eevee:[0,640,32,2],umbreon:[128,640,32,2],pikachu:[0,672,32,2]};
  // Vuelos: [especies, peso, velocidad, altura mínima, altura máxima]
  var CIELO = [[['lunala'],1,1.5,92,150],[['cresselia'],2,1.4,90,150],[['latias','latios'],2,3.2,80,140],[['lugia'],1,1.7,85,130],[['ho_oh'],1,1.7,85,130],[['rayquaza'],1,2.4,80,120],[['noctowl'],5,1.6,100,165],[['hoothoot'],4,1.3,110,170],[['zubat','zubat','crobat'],5,2.4,100,165],[['altaria'],4,1.4,95,155],[['drifloon','drifloon'],4,.7,100,160],[['dragonite'],2,2.2,85,140],[['moltres'],1,2,85,130]];
  var FUEGO = ['charmander','cyndaquil','vulpix','growlithe','torchic','chimchar','litten','fennekin','fuecoco','ponyta','houndour','slugma','flareon','arcanine','salandit','magby','eevee','umbreon','pikachu'];
  var FX = 151, FY = 341, W = 640, H = 360, PASO = 80;
  function img(src) { return new Promise(function (ok) { if (!src) { ok(null); return; } var i = new Image(); i.onload = function () { ok(i); }; i.onerror = function () { ok(null); }; i.src = src; }); }
  function azar(a, b) { return a + Math.random() * (b - a); }

  export function crearCampamento(cv, op) {
    var g = cv.getContext('2d'), S = {}, foco = op.foco || 30, ritmo = op.ritmo || 6, quieto = false, muerto = false, tic = 0, timer = 0;
    var vista = { s: 1, w: W, h: H, x: 0, y: 0 }, voladores = [], suelo = [], chispas = [], prox = 16, turno = 0, ultimo = { cielo: '', suelo: '' };
    var reduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
    var estrellas = []; for (var i = 0; i < 46; i++) estrellas.push([Math.round(azar(4, 545)), Math.round(azar(3, 178)), azar(0, 6.28), azar(.05, .16)]);
    var FW = 22, FHh = 46, llama = new Float32Array(FW * FHh);
    // Algún rival pasa de 64 de alto (Steven lleva el contorno del pelo): el lienzo tiene que dar para él entero.
    var tinte = document.createElement('canvas'); tinte.width = 64; tinte.height = 72; var tg = tinte.getContext('2d');

    function medir() {
      var cw = cv.parentNode.offsetWidth, ch = cv.parentNode.offsetHeight; if (!cw || !ch) return;
      var s = Math.max(cw / W, ch / H, op.minEscala || 0); vista.s = s; vista.w = Math.min(W, Math.ceil(cw / s)); vista.h = Math.min(H, Math.ceil(ch / s));
      vista.x = Math.max(0, Math.min(W - vista.w, foco)); vista.y = H - vista.h - (op.subir || 0); if (vista.y < 0) vista.y = 0;
      if (cv.width !== vista.w || cv.height !== vista.h) { cv.width = vista.w; cv.height = vista.h; }
      cv.style.width = vista.w * s + 'px'; cv.style.height = vista.h * s + 'px'; g.imageSmoothingEnabled = false;
    }
    function sprite(n, cuadro, x, y, espejo, color, fuerza) {
      var a = ATLAS[n], t = a[2]; if (!S.atlas) return;
      tg.globalCompositeOperation = 'source-over'; tg.clearRect(0, 0, 64, 64); tg.drawImage(S.atlas, a[0] + cuadro * t, a[1], t, t, 0, 0, t, t);
      if (color) { tg.globalCompositeOperation = 'source-atop'; tg.globalAlpha = fuerza; tg.fillStyle = color; tg.fillRect(0, 0, 64, 64); tg.globalAlpha = 1; }
      g.save(); g.translate(Math.round(x), Math.round(y)); if (espejo) g.scale(-1, 1); g.drawImage(tinte, 0, 0, t, t, -t / 2, -t / 2, t, t); g.restore();
    }
    // Bolsa: salen todos antes de repetir ninguno, y se recuerda entre visitas.
    var CLAVE = 'hortelano:campamento:bolsa', bolsas = { cielo: [], suelo: [] };
    try { var g0 = JSON.parse(localStorage.getItem(CLAVE)); if (g0 && Array.isArray(g0.cielo) && Array.isArray(g0.suelo)) bolsas = g0; } catch (e) {}
    function sacar(tipo, todos) {
      var b = bolsas[tipo].filter(function (n) { return todos.indexOf(n) >= 0; });
      if (!b.length) { b = todos.slice(); for (var i = b.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = b[i]; b[i] = b[j]; b[j] = t; } if (b.length > 1 && b[b.length - 1] === ultimo[tipo]) b.unshift(b.pop()); }
      var n = b.pop(); ultimo[tipo] = n; bolsas[tipo] = b; try { localStorage.setItem(CLAVE, JSON.stringify(bolsas)); } catch (e) {}
      return n;
    }
    function vuelo(nombre) {
      var c, izq = Math.random() < .5;
      nombre = sacar('cielo', CIELO.map(function (z) { return z[0][0]; }));
      c = CIELO.filter(function (z) { return z[0][0] === nombre; })[0]; var luna = nombre === 'lunala' || nombre === 'cresselia';
      // las dos de la luna pasan por delante de ella
      var y = luna ? 172 : azar(c[3], c[4]) + (vista.y > 40 ? 18 : 0); if (luna) izq = false;
      c[0].forEach(function (n, j) { voladores.push({ n: n, dir: izq ? 1 : -1, x: izq ? vista.x - 24 - j * 26 : vista.x + (luna ? Math.min(vista.w, 250) : vista.w) + 24 + j * 26, y: y + (j % 2 ? 12 : 0) - j * 4, v: c[2], f: azar(0, 6), amp: c[2] > 2.2 ? 3 : 6 }); });
    }
    function visita() {
      if (suelo.length >= 2) return; var n = sacar('suelo', FUEGO);
      var hueco = suelo.some(function (p) { return p.meta === FX - 28; }) ? FX - 52 : FX - 28;
      suelo.push({ n: n, x: vista.x - 20, y: hueco < FX - 40 ? 349 : 344, meta: hueco, fase: 'ir', t: 0, v: azar(1, 1.5) });
    }
    function pasoLlama() {
      var x, y;
      for (x = 0; x < FW; x++) { var d = Math.abs(x - FW / 2 + .5) / (FW / 2); llama[(FHh - 1) * FW + x] = d < .78 ? azar(.72, 1) * (1 - d * .35) : 0; }
      for (y = 0; y < FHh - 1; y++) { var barrido = Math.round(Math.sin(tic * .35 + y * .28) * .8 * (1 - y / FHh)); for (x = 0; x < FW; x++) {
        var b = (y + 1) * FW, c0 = Math.max(0, Math.min(FW - 1, x + barrido)), l = llama[b + Math.max(0, c0 - 1)], r = llama[b + Math.min(FW - 1, c0 + 1)], borde = Math.abs(x - FW / 2 + .5) / (FW / 2);
        llama[y * FW + x] = Math.max(0, llama[b + c0] * .52 + (l + r) * .24 - azar(0, .03) - borde * .02);
      } }
      if (Math.random() < .35) chispas.push([FX + azar(-5, 5), FY - 26, azar(-.3, .3), azar(-1.4, -.7), Math.round(azar(8, 22))]);
      chispas = chispas.filter(function (c) { c[0] += c[2]; c[1] += c[3]; return --c[4] > 0; });
    }
    function luz(x, y, r, c, a) { var q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, c.replace('A', a)); q.addColorStop(1, c.replace('A', 0)); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); }

    function pintar() {
      if (!S.escena) return;
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.translate(-vista.x, -vista.y);
      g.drawImage(S.escena, 0, 0);
      estrellas.forEach(function (e) { var b = Math.sin(tic * e[3] + e[2]); if (b > .35) { g.globalAlpha = b * .9; g.fillStyle = '#dff1ff'; g.fillRect(e[0], e[1], 1, 1); if (b > .93) { g.globalAlpha = .45; g.fillRect(e[0] - 1, e[1], 3, 1); g.fillRect(e[0], e[1] - 1, 1, 3); } } }); g.globalAlpha = 1;
      voladores.forEach(function (p) { sprite(p.n, 2 + (Math.floor(tic / 3) % 2), p.x, p.y + Math.sin(tic * .09 + p.f) * p.amp, p.dir > 0, '#26348f', .2); });
      if (S.frente) g.drawImage(S.frente, 0, 0);
      var tem = Math.random();
      g.globalCompositeOperation = 'lighter';
      luz(FX, FY - 8, 74 + tem * 5, 'rgba(255,110,30,A)', .34 + tem * .08); luz(262, 300, 62, 'rgba(255,80,150,A)', .12 + Math.sin(tic * .07) * .04);
      g.globalCompositeOperation = 'source-over';
      if (S.rival && op.conRival !== false) {
        var rw = S.rival.width, rh = S.rival.height, rx = FX + 26, ry = 353 - rh;
        g.fillStyle = 'rgba(4,2,16,.5)'; g.fillRect(rx + 14, 350, rw - 24, 3); g.fillRect(rx + 18, 353, rw - 32, 1);
        tg.globalCompositeOperation = 'source-over'; tg.clearRect(0, 0, 64, tinte.height); tg.drawImage(S.rival, 0, 0);
        tg.globalCompositeOperation = 'source-atop'; var q = tg.createLinearGradient(0, 0, 60, 0); q.addColorStop(0, 'rgba(255,130,40,.34)'); q.addColorStop(.5, 'rgba(60,30,110,.12)'); q.addColorStop(1, 'rgba(20,20,90,.42)'); tg.fillStyle = q; tg.fillRect(0, 0, 64, tinte.height);
        g.drawImage(tinte, 0, 0, rw, rh, rx, ry, rw, rh);
      }
      var col = ['#7a1420', '#c8321e', '#f26a1b', '#ffb52e', '#ffe98a'];
      for (var y = 0; y < FHh; y++) for (var x = 0; x < FW; x++) { var h = llama[y * FW + x]; if (h > .16) { g.fillStyle = col[h > .74 ? 4 : h > .56 ? 3 : h > .4 ? 2 : h > .27 ? 1 : 0]; g.fillRect(FX - FW / 2 + x, FY - FHh + y, 1, 1); } }
      chispas.forEach(function (c) { g.fillStyle = c[4] > 8 ? '#ffc04a' : '#d8451f'; g.fillRect(Math.round(c[0]), Math.round(c[1]), 1, 1); });
      suelo.slice().sort(function (a, b) { return a.y - b.y; }).forEach(function (p) {
        var a = ATLAS[p.n], anda = p.fase !== 'estar', c = anda ? 2 + (Math.floor(tic / 2) % 2) : (Math.floor(tic / 7) % 2 ? 2 : 3);
        var bote = anda && Math.floor(tic / 2) % 2 ? 1 : 0; g.fillStyle = 'rgba(4,2,16,.5)'; g.fillRect(Math.round(p.x) - 7, p.y, 14, 2);
        sprite(p.n, c, p.x, p.y - a[2] / 2 + a[3] - bote + 1, p.fase !== 'volver', '#ff7a2a', anda ? .08 : .16);
      });
      if (S.espada) g.drawImage(S.espada, 24, 250); // la espada va por delante de los que pasan
    }
    function avanzar() {
      tic++; pasoLlama();
      voladores = voladores.filter(function (p) { p.x += p.dir * p.v * .62; return p.dir > 0 ? p.x < vista.x + vista.w + 60 : p.x > vista.x - 60; });
      suelo = suelo.filter(function (p) {
        if (p.fase === 'ir') { p.x += p.v; if (p.x >= p.meta) { p.x = p.meta; p.fase = 'estar'; p.t = Math.round(azar(90, 170)); } }
        else if (p.fase === 'estar') { if (--p.t <= 0) p.fase = 'volver'; } else p.x -= p.v; return p.x > vista.x - 26;
      });
      if (--prox <= 0) { if (turno++ % 2) vuelo(); else visita(); prox = Math.round(azar(.8, 1.2) * ritmo * 1000 / PASO); }
    }
    var listo = false;
    function bucle() { avanzar(); pintar(); }
    // El temporizador solo existe mientras el fondo se mueve.
    function revisar() {
      var mover = listo && !muerto && !quieto && !document.hidden && !reduce.matches;
      if (mover && !timer) timer = setInterval(bucle, PASO);
      else if (!mover && timer) { clearInterval(timer); timer = 0; }
    }
    document.addEventListener('visibilitychange', revisar);
    if (reduce.addEventListener) reduce.addEventListener('change', revisar);
    var ro = window.ResizeObserver ? new ResizeObserver(function () { medir(); pintar(); }) : null; if (ro) ro.observe(cv.parentNode);
    Promise.all([img(op.escena), img(op.frente), img(op.atlas), img(op.rival), img(op.espada || '')]).then(function (r) {
      if (muerto) return; S = { escena: r[0], frente: r[1], atlas: r[2], rival: r[3], espada: r[4] }; medir();
      for (var k = 0; k < 40; k++) pasoLlama();
      if (reduce.matches) { voladores.push({ n: 'lunala', dir: -1, x: vista.x + Math.min(vista.w, 250) * .72, y: 150, v: 0, f: 0, amp: 0 }); suelo.push({ n: 'charmander', x: FX - 28, y: 344, fase: 'estar', t: 1 }); }
      listo = true; pintar(); revisar();
    });
    return {
      parar: function () { muerto = true; revisar(); document.removeEventListener('visibilitychange', revisar); if (ro) ro.disconnect(); },
      pausa: function (v) { quieto = v; revisar(); },
      ritmo: function (v) { if (v === ritmo) return; ritmo = v; prox = Math.min(prox, Math.round(v * 1000 / PASO)); },
      rival: function (src) { if (src === op.rival) return; op.rival = src; img(src).then(function (i) { if (op.rival !== src) return; S.rival = i; pintar(); }); },
      encuadre: function (f, m) { foco = f; op.minEscala = m; medir(); if (listo) pintar(); },
      moviendose: function () { return Boolean(timer); }
    };
  }
