/* Topovo — Ansicht der Laserpunkte (3D)
 *
 * Als Modul nachgeladen (app.js, laserZeigen), erst wenn jemand Laserpunkte
 * ansieht: three.js ist rund 1,2 MB. Bedienung angelehnt an den PW-Viewer
 * (Potree): runde Knöpfe in den Ecken — Einstellungen links oben, Schließen
 * rechts oben, Messen links unten, Vollbild rechts unten — und dieselbe
 * Kantenschattierung (Eye-Dome-Lighting), die die Punkte plastisch macht.
 *
 * Koordinaten: x nach Osten, y nach Norden (m, relativ zur Mitte des
 * Ausschnitts), z die Höhe über dem tiefsten Punkt. Die Höhe über NHN ist
 * z + zMin.
 */
import * as THREE from './vendor/three/three.module.js';
import { OrbitControls } from './vendor/three/OrbitControls.js';

/* Punktklassen der BVV (Beschreibung der Punktklassen, Stand September 2023).
 * Farben nach dem Brauch der Laser-Viewer: Boden braun, Bewuchs grün, Gebäude rot. */
const KLASSEN_BVV = {
  1: ['Unklassifiziert', '#9aa3ad'],
  2: ['Boden', '#b9824d'],
  6: ['Gebäude', '#e2543e'],
  9: ['Gewässer', '#3d86e0'],
  20: ['Objekte, Bewuchs', '#4fb35a'],
  22: ['Brücke / Kellerabgang', '#a274e3'],
  23: ['Boden, abgeleitet', '#d8ad7c'],
  24: ['Boden aus bDOM', '#cbb08f']
};
/* Punktklassen von Geobasis NRW (Nutzerinformation 3D-Messdaten, Bezirksregierung Köln; info.klassen 'nw').
 * 20 sind dort alle letzten Echos ohne Boden — Gebäude, Autos, auch Baumkronen —, 1 die Zwischenechos
 * der Vegetation. Eine eigene Gebäudeklasse gibt es nicht. */
const KLASSEN_NW = {
  1: ['Unklassifiziert, Bewuchs', '#4fb35a'],
  2: ['Boden', '#b9824d'],
  9: ['Gewässer, aufgefüllt', '#3d86e0'],
  17: ['Brücke', '#a274e3'],
  18: ['Rauschen', '#ff453a'],
  20: ['Letztes Echo, nicht Boden', '#d9d4c7'],
  21: ['Gebäude, aufgefüllt', '#e2543e'],
  24: ['Keller', '#8c6d4f'],
  26: ['Boden, aufgefüllt', '#d8ad7c']
};
/* Brandenburg (LGB, info.klassen 'bb'): eine Klassentabelle veröffentlicht die LGB nicht — ausgezählt an
 * 33368_5808 (03.12.2026): 0 nur erste Echos bei Mehrfachechos, im Mittel 12 m über Boden (Kronen),
 * 1 niedrig (0,5–3 m), 2 Boden, 20 letzte Echos über Boden (Dächer, Stämme). Namen deshalb nach dem,
 * was drin ist, nicht nach einer Norm. */
const KLASSEN_BB = {
  0: ['Erstes Echo, Bewuchs', '#4fb35a'],
  1: ['Niedrige Objekte', '#9bc46a'],
  2: ['Boden', '#b9824d'],
  20: ['Letztes Echo, nicht Boden', '#d9d4c7']
};
/* Probe Baden-Württemberg (03.12.2026): keine Laserpunkte, sondern aus DGM1 und DOM1 erzeugt (laserBwProbe in app.js) */
const KLASSEN_BW = {
  2: ['Boden (DGM1)', '#b9824d'],
  20: ['Oberfläche (DOM1)', '#4fb35a']
};
const KLASSEN_JE = { nw: KLASSEN_NW, bb: KLASSEN_BB, bw: KLASSEN_BW };
// Je Ansicht gesetzt (laserAnsicht: info.klassen, info.boden, info.baumKlassen); ohne Angabe die der BVV
let KLASSEN = KLASSEN_BVV;
const klasseName = k => (KLASSEN[k] || [`Klasse ${k}`])[0];
const klasseFarbe = k => (KLASSEN[k] || [0, '#c8c8c8'])[1];
// Dieselben Töne wie die Höhenfarben auf der Karte (HOEHEN_RAMPE in app.js)
const RAMPE = ['#2c3e94', '#2a7dc4', '#33b2b0', '#7ccc6c', '#e6dd55', '#f19a3c', '#c8382f'];

/* Quellenvermerk als Text, die Lizenzkürzel darin als Link auf den Lizenztext
 * (CC BY 4.0, Abschnitt 3(a)(1)(C)). Über Knoten statt innerHTML: datenName
 * kommt im PW-Viewer aus dem Dateinamen. */
const LIZENZ_LINKS = {
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/deed.de',
  'dl-de/zero-2-0': 'https://www.govdata.de/dl-de/zero-2-0',
  'ODbL': 'https://www.openstreetmap.org/copyright',
  'dl-de/by-2-0': 'https://www.govdata.de/dl-de/by-2-0'
};
function lizenzTextSetzen(el, text) {
  el.replaceChildren();
  for (const teil of String(text).split(/(CC BY 4\.0|ODbL|dl-de\/by-2-0|dl-de\/zero-2-0)/)) {
    if (!LIZENZ_LINKS[teil]) { if (teil) el.append(teil); continue; }
    const a = document.createElement('a');
    a.href = LIZENZ_LINKS[teil]; a.target = '_blank'; a.rel = 'noopener'; a.textContent = teil;
    el.append(a);
  }
}

const zahl = (v, s = 2) =>v.toLocaleString('de-DE', { minimumFractionDigits: s, maximumFractionDigits: s });

const PUNKT_VS = `
  attribute vec3 farbe, normale;
  attribute float klasse;
  uniform float groesse, skala, masken[32], bodenMaske[32], licht, ortho, orthoSkala, maxPx, bodenAus;
  uniform vec3 lichtRichtung;
  uniform int boxModus;
  uniform vec3 boxMitte, boxHalb;
  uniform vec2 boxRot;
  uniform sampler2D katTex;
  uniform float katAn, katSeite, katLod, katStark;
  uniform vec3 katFarbe;
  varying vec3 vFarbe;
  varying float vMvZ, vWeltR;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    vMvZ = mv.z;
    // Schummerung wie beim Relief: Licht von Nordwesten, 45° hoch
    float hell = 0.25 + 0.95 * max(dot(normalize(normale), lichtRichtung), 0.0);
    vFarbe = min(farbe * mix(1.0, hell, licht), vec3(1.0));
    /* Kataster (17.11.2026 so gewünscht): die Umringe färben die Punkte darunter, wie das Luftbild.
     * Feinere Mip-Stufe bei dünn stehenden Punkten (katLod), sonst fielen die Linien durch die Lücken. */
    if (katAn > 0.5) {
      vec2 kuv = position.xy / katSeite + 0.5;
      if (all(greaterThanEqual(kuv, vec2(0.0))) && all(lessThanEqual(kuv, vec2(1.0))))
        vFarbe = mix(vFarbe, katFarbe, min(1.0, textureLod(katTex, kuv, katLod).a * katStark));
    }
    // Ausgeblendete Klasse: hinter die ferne Ebene, wird nicht gezeichnet
    if (masken[int(klasse) & 31] < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    // Darstellung „Gelände“: den Boden zeigt die Fläche, seine Punkte fallen weg
    int kl = int(klasse);
    if (bodenAus > 0.5 && bodenMaske[kl & 31] > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    // Limitbox: 1 nur innen zeigen, 2 nur außen
    if (boxModus > 0) {
      vec3 q = position - boxMitte;
      vec3 b = vec3(boxRot.x * q.x + boxRot.y * q.y, -boxRot.y * q.x + boxRot.x * q.y, q.z);
      bool drin = all(lessThanEqual(abs(b), boxHalb));
      if (drin == (boxModus == 2)) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    }
    // Perspektive: kleiner mit der Entfernung; orthografisch: fest je Meter
    // Ganz nah heran nicht zu Scheiben aufblähen: höchstens 24 Bildpunkte (am Handy mal Pixeldichte)
    gl_PointSize = clamp(ortho > 0.5 ? groesse * orthoSkala : groesse * skala / -mv.z, 1.5, maxPx);
    // Halbmesser des Punktes in Metern, für die Kugeln
    vWeltR = 0.5 * gl_PointSize / (ortho > 0.5 ? orthoSkala : skala / -mv.z);
  }`;
const PUNKT_FS = `
  uniform mat4 projectionMatrix;
  varying vec3 vFarbe;
  varying float vMvZ, vWeltR;
  void main() {
    // Runde Punkte
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
  #ifdef KUGELN
    {
      /* „Kugeln“ (wie Potree „High Quality“): jeder Punkt eine Halbkugel zur
       * Kamera hin — zum Rand dunkler und in der Tiefe gewölbt, so schneiden sich
       * Nachbarn und die Fläche wirkt geschlossen. */
      float w = sqrt(1.0 - r2);
      vec4 c = projectionMatrix * vec4(0.0, 0.0, vMvZ + vWeltR * w, 1.0);
      gl_FragDepthEXT = c.z / c.w * 0.5 + 0.5;
      gl_FragColor = vec4(vFarbe * (0.45 + 0.55 * w), 1.0);
      return;
    }
  #endif
    gl_FragColor = vec4(vFarbe, 1.0);
  }`;
/* Geländemodell (Darstellung „Gelände“, 11.11.2026): das Bodenraster aus laser-werk.js
 * (gitterFertig) als Fläche. Eine kleine Kachel aus GEL_P × GEL_P Zellen wird je
 * Stück des Rasters einmal gezeichnet (instanziert), die Höhe holt der Shader aus
 * einer Textur — so braucht auch ein Raster mit 4 Mio. Zellen kaum Speicher für
 * Eckpunkte. Normalen aus den Nachbarzellen (glatt, rechnet die Überhöhung mit).
 * Farbe nach der Färbung der Punkte: grau (aufgefüllt dunkler), Höhe, Luftbild,
 * Klasse (Bodenfarbe), Neigung. Schreibt Tiefe, damit Kantenschattierung und
 * Verdeckung wie bei den Punkten gehen. */
const GEL_P = 64;
const GEL_VS = `
  uniform highp sampler2D H;
  uniform ivec2 n;
  uniform float zelle, ueber, zurueck;
  uniform vec2 ursprung;
  attribute vec2 stueck;
  varying vec3 vNormale;
  varying float vArt, vAus, vZ;
  varying vec2 vXY;
  float nachbar(ivec2 q, float z0) {
    if (q.x < 0 || q.y < 0 || q.x >= n.x || q.y >= n.y) return z0;
    vec2 h = texelFetch(H, q, 0).rg;
    return h.g > 1.5 ? z0 : h.r;
  }
  void main() {
    ivec2 c = min(ivec2(stueck * ${GEL_P}.0 + position.xy), n - 1);
    vec2 h = texelFetch(H, c, 0).rg;
    vAus = h.g > 1.5 ? 1.0 : 0.0;
    vArt = h.g > 1.5 ? 0.0 : h.g;
    float z = h.g > 1.5 ? 0.0 : h.r;
    float dx = nachbar(c - ivec2(1, 0), z) - nachbar(c + ivec2(1, 0), z);
    float dy = nachbar(c - ivec2(0, 1), z) - nachbar(c + ivec2(0, 1), z);
    vNormale = vec3(dx * ueber, dy * ueber, 2.0 * zelle);
    vZ = z;
    vXY = ursprung + (vec2(c) + 0.5) * zelle;
    vec4 mv = modelViewMatrix * vec4(vXY, z, 1.0);
    /* Nur Tiefe (bild(), Auflagen im Gelände): ein Stück vom Auge weg geschoben, 0,5 m und
     * 0,4 % der Entfernung — sonst zerfiele, was auf dem Boden liegt (GPX-Band, Straßen). */
    if (zurueck > 0.5) {
      if (projectionMatrix[3][3] > 0.5) mv.z -= 0.5 - mv.z * 0.004;
      else { float l = length(mv.xyz); mv.xyz *= 1.0 + (0.5 + l * 0.004) / max(l, 0.001); }
    }
    gl_Position = projectionMatrix * mv;
  }`;
const GEL_FS = `
  precision highp float;
  uniform int modus;
  uniform vec3 lichtRichtung, grundFarbe, neig0, neig1, neig2;
  uniform float licht, zLo, zHi, seite;
  uniform sampler2D rampe, bild, katTex;
  uniform float katAn, katSeite;
  uniform vec3 katFarbe;
  uniform int boxModus;
  uniform vec3 boxMitte, boxHalb;
  uniform vec2 boxRot;
  varying vec3 vNormale;
  varying float vArt, vAus, vZ;
  varying vec2 vXY;
  void main() {
    if (vAus > 0.01) discard;
    if (boxModus > 0) {
      vec3 q = vec3(vXY, vZ) - boxMitte;
      vec3 b = vec3(boxRot.x * q.x + boxRot.y * q.y, -boxRot.y * q.x + boxRot.x * q.y, q.z);
      if (all(lessThanEqual(abs(b), boxHalb)) == (boxModus == 2)) discard;
    }
    vec3 nn = normalize(vNormale);
    float hell = 0.25 + 0.95 * max(dot(nn, lichtRichtung), 0.0);
    vec3 f = grundFarbe;
    if (modus == 1) f = texture2D(rampe, vec2(clamp((vZ - zLo) / max(zHi - zLo, 0.01), 0.0, 1.0), 0.5)).rgb;
    else if (modus == 2) f = texture2D(bild, vXY / seite + 0.5).rgb;
    else if (modus == 4) {
      float t = clamp(degrees(acos(clamp(nn.z, 0.0, 1.0))) / 45.0, 0.0, 1.0);
      f = t < 0.5 ? mix(neig0, neig1, t * 2.0) : mix(neig1, neig2, t * 2.0 - 1.0);
    }
    // Aufgefüllt (kein Bodenpunkt in der Nähe: unter Häusern, dichtem Wald) etwas dunkler
    if (modus == 0 || modus == 3) f *= mix(1.0, 0.72, smoothstep(0.3, 0.7, vArt));
    vec3 farbeG = min(f * mix(1.0, hell, licht), vec3(1.0));
    if (katAn > 0.5) farbeG = mix(farbeG, katFarbe, texture2D(katTex, vXY / katSeite + 0.5).a);
    gl_FragColor = vec4(farbeG, 1.0);
  }`;

/* Eye-Dome-Lighting nach Boucheny (2009), wie in Potree: je Bildpunkt die
 * logarithmische Tiefe gegen acht Nachbarn — liegt ein Nachbar näher, wird
 * es dunkler. So treten Kanten hervor, ohne dass die Punkte Normalen brauchen.
 *
 * Gelesen wird mit texelFetch an ganzen Bildpunkten (three.js übersetzt für
 * WebGL2 als GLSL 3.00), nicht über Bildkoordinaten 0…1: Am Handy (Xiaomi
 * 15T Pro, 04.11.2026) lagen bei hoher Stärke Linien fest im Bild, die sich
 * beim Drehen nicht mitbewegten — die Koordinaten waren dort zu ungenau, um
 * bei 2400 Bildpunkten Höhe jeden Nachbarn zu treffen. */
const EDL_FS = `
  precision highp float;
  precision highp int;
  uniform highp sampler2D farbe, tiefe;
  uniform ivec2 groesse;
  uniform float nah, fern, staerke, schwelle, ortho, verdeckung, pr;
  uniform int radius;
  // Lineare Tiefe in m; 0 = kein Punkt
  float tiefeM(ivec2 p) {
    p = clamp(p, ivec2(0), groesse - 1);
    float d = texelFetch(tiefe, p, 0).r;
    if (d >= 1.0) return 0.0;
    // Orthografisch ist die Tiefe schon linear, perspektivisch nicht
    return ortho > 0.5 ? nah + d * (fern - nah) : nah * fern / (fern - d * (fern - nah));
  }
  ivec2 nachbar(int i) {
    return i == 0 ? ivec2(1, 0) : i == 1 ? ivec2(-1, 0) : i == 2 ? ivec2(0, 1) : i == 3 ? ivec2(0, -1)
      : i == 4 ? ivec2(1, 1) : i == 5 ? ivec2(-1, 1) : i == 6 ? ivec2(1, -1) : ivec2(-1, -1);
  }
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    float z = tiefeM(p);
    if (z == 0.0) {
      /* Kleine Löcher zwischen den Punkten füllen: Ist ein leerer Bildpunkt fast
       * ringsum belegt, bekommt er die mittlere Farbe der Nachbarn, leicht
       * abgedunkelt. Sonst schien auf hellem Grund jede Lücke weiß durch. */
      vec3 summe = vec3(0.0);
      int belegt = 0;
      for (int i = 0; i < 8; i++) {
        ivec2 q = clamp(p + nachbar(i), ivec2(0), groesse - 1);
        if (texelFetch(tiefe, q, 0).r < 1.0) { summe += texelFetch(farbe, q, 0).rgb; belegt++; }
      }
      if (belegt < 6) discard;
      gl_FragColor = vec4(summe / float(belegt) * 0.8, 1.0);
      return;
    }
    float l = log2(z), summe = 0.0;
    for (int i = 0; i < 8; i++) {
      float n = tiefeM(p + nachbar(i) * radius);
      // Erst ab schwelle Meter näher dunkelt ein Nachbar ab — Rauschen im Zentimeterbereich bleibt hell
      if (n != 0.0) summe += max(0.0, l - log2(n + schwelle));
    }
    float schatten = exp(-summe / 8.0 * 300.0 * staerke);
    if (verdeckung > 0.5) {
      /* „Verdeckung“ (Screen-Space Ambient Occlusion, vereinfacht): 24
       * Nachbarn auf einer Spirale bis 18 Bildpunkte weit. Liegen sie vor dem
       * Punkt, wird er dunkler — Mulden, Böschungsfüße, Hauswände am Boden.
       * Was viel weiter vorn liegt (Baum über der Straße), zählt nur wenig. */
      float verdeckt = 0.0;
      for (int i = 0; i < 24; i++) {
        float a = float(i) * 2.39996, rr = (1.5 + 16.5 * float(i + 1) / 24.0) * pr;
        float n = tiefeM(p + ivec2(round(vec2(cos(a), sin(a)) * rr)));
        if (n == 0.0) continue;
        float dz = z - n, nahe = z * 0.004 + 0.03;
        if (dz > nahe) verdeckt += clamp((dz - nahe) / (z * 0.02 + 0.2), 0.0, 1.0) * (1.0 - smoothstep(z * 0.04, z * 0.12, dz));
      }
      schatten *= 1.0 - 0.75 * verdeckt / 24.0;
    }
    gl_FragColor = vec4(texelFetch(farbe, p, 0).rgb * schatten, 1.0);
  }`;
const EDL_VS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
/* Gebäude (LoD2): halb durchsichtig über dem fertigen Bild der Punkte. Die
 * Punkte liegen dann schon nur noch als Bild vor — verdeckt wird deshalb von
 * Hand gegen deren Tiefe (dieselbe Kamera, dasselbe Ziel wie EDL_FS). Erst ab
 * 30 cm vor der Fläche verdeckt ein Punkt: Die Dachpunkte liegen auf dem Dach
 * und hätten es sonst zersiebt. */
/* DACHBILD (nur die Flächen der Gebäude, auf Wunsch): Dächer bekommen das
 * Luftbild darunter, senkrecht von oben — Wände bleiben grau. */
const GEB_VS = `
  uniform vec3 lichtRichtung;
  uniform float kante;
  varying float vHell;
  varying vec3 vLokal;
  #ifdef DACHBILD
  attribute float wand;
  uniform float halbSeite;
  varying float vDach;
  varying vec2 vUv;
  #endif
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vLokal = position;
    vHell = kante > 0.5 ? 1.0 : 0.6 + 0.4 * abs(dot(normal, lichtRichtung));
    #ifdef DACHBILD
    vDach = 1.0 - wand;
    vUv = clamp((position.xy + halbSeite) / (2.0 * halbSeite), 0.0, 1.0);
    #endif
  }`;
/* IM_ZIEL (30.11.2026): deckende Gebäude (Dach im Luftbild) gehen mit ins Bild der Punkte, vor
 * EDL_FS — so bekommen sie Kanten und werfen Verdeckung auf den Boden an der Wand. Dort verdeckt
 * die Tiefenprüfung der Grafikkarte; die Tiefe der Punkte zu lesen ginge nicht (Rückkopplung,
 * es ist dasselbe Ziel). */
const GEB_FS = `
  precision highp float;
  #ifndef IM_ZIEL
  uniform highp sampler2D tiefe;
  #endif
  uniform float nah, fern, ortho, deckung;
  uniform vec3 farbe;
  uniform int boxModus;
  uniform vec3 boxMitte, boxHalb;
  uniform vec2 boxRot;
  uniform sampler2D umrissTex;
  uniform float umrissAn, umrissSeite;
  varying float vHell;
  varying vec3 vLokal;
  #ifdef DACHBILD
  uniform sampler2D bild;
  varying float vDach;
  varying vec2 vUv;
  #endif
  float linear(float d) { return ortho > 0.5 ? nah + d * (fern - nah) : nah * fern / (fern - d * (fern - nah)); }
  void main() {
    // Limitbox wie bei den Punkten (laser.js, boxZeichnen)
    if (boxModus > 0) {
      vec3 q = vLokal - boxMitte;
      vec3 b = vec3(boxRot.x * q.x + boxRot.y * q.y, -boxRot.y * q.x + boxRot.x * q.y, q.z);
      if (all(lessThanEqual(abs(b), boxHalb)) == (boxModus == 2)) discard;
    }
    // Am Umriss der Auswahl (Rechteck, Polygon, Kreis) abgeschnitten wie die Punkte (umrissMaske in laser.js)
    /* Außerhalb des Quadrats ebenfalls weg: Die Maske klemmt am Rand (ClampToEdge), und beim Kreis berührt er
     * die Kante — ein langes Gebäude lief dort als Streifen weit über die Scheibe hinaus (19.11.2026, Köln Hbf). */
    if (umrissAn > 0.5) {
      vec2 uvU = vLokal.xy / umrissSeite + 0.5;
      if (any(lessThan(uvU, vec2(0.0))) || any(greaterThan(uvU, vec2(1.0))) || texture2D(umrissTex, uvU).a < 0.5) discard;
    }
    #ifndef IM_ZIEL
    float t = texelFetch(tiefe, ivec2(gl_FragCoord.xy), 0).r;
    if (t < 1.0 && linear(gl_FragCoord.z) > linear(t) + 0.3) discard;
    #endif
    #ifdef DACHBILD
    // Dach deckend in der Farbe des Luftbilds, das Licht nur angedeutet (das Bild hat schon Schatten)
    if (vDach > 0.5) { gl_FragColor = vec4(texture2D(bild, vUv).rgb * mix(1.0, vHell, 0.35), 1.0); return; }
    #endif
    gl_FragColor = vec4(farbe * vHell, deckung);
  }`;
/* Streckenachsen der DB InfraGO: der helle Lapis-Ton (wie im Dunkelmodus der
 * App), Ziel der Suche rot wie ein Kartenpin — Orange trägt schon das Messen. */
const ACHS_FARBE = '#55a5e7';
/* Bäume (18.11.2026): Kronen gedämpft grün, Stämme weiß — auch im Preset „Modell“ */
const BAUM_FARBE = '#8aa77c';      // gedämpftes Salbeigrün (18.11.2026: „etwas zu grün“)
const STAMM_FARBE = '#ecebe7';     // Stämme weiß wie das Modell
/* Für die eigenen Shader (GEB_FS): die Hex-Werte so, wie sie im CSS stehen. new THREE.Color('#…') rechnet
 * ins Lineare um, der Shader gibt das ohne Rückrechnung aus — das Grün wurde fast schwarz. */
const shaderFarbe = hex => { const v = parseInt(hex.slice(1), 16); return new THREE.Color().setRGB((v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255); };
/* Klassen, aus denen Bäume erkannt werden: BVV „Objekte, Bewuchs“, dazu die ASPRS-Vegetation anderer Wolken */
const BAUM_KLASSEN_BVV = [3, 4, 5, 20];
let BAUM_KLASSEN = new Set(BAUM_KLASSEN_BVV);
/* Regen: gewünschte Zeitraffung (Sekunden Regen je Sekunde). Wie viele Schritte
 * je Bild gehen, regelt bild() nach der Bildrate — auf einer Intel-Grafik schaffte
 * „Schnell“ mit festen 140 Schritten nur 3 Bilder je Sekunde. */
const TEMPO_RAFFUNG = { langsam: 30, normal: 150, schnell: 600 };
const ZIEL_FARBE = '#ff453a';
/* Straßen (OpenFreeMap/OSM): Haupt-, Nebenstraßen, Wege — warmes Gelb wie die
 * Straßen auf Karten, abgestuft; Blau trägt die Bahn, Weiß die Höhenlinien. */
const STR_FARBEN = ['#f5d76e', '#e9dfb4', '#cfc6a3'];
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Boden im Sinne der BVV: Boden, Gewässer, abgeleiteter Boden (wie in laser-werk.js); NRW über info.boden
const BODEN_BVV = [2, 9, 23, 24];
let BODEN = new Set(BODEN_BVV);

/** Öffnet die Ansicht über der Karte. d: Ergebnis aus laser-werk.js,
 *  info: { kachel, quelle, seite }. Gibt eine Funktion zum Schließen zurück.
 *
 *  Auch der PW-Viewer zeigt damit seine Drohnenwolken (Kopie unter
 *  pw-viewer/topovo/, geholt mit werkzeug/topovo-holen.sh). Dafür ist alles,
 *  was an Topovo hängt, nur da, wenn info es mitbringt: luftbild, gebaeude,
 *  achsen, kml, exportieren, utm (Standort). Dazu kommen von dort titel,
 *  unterzeile, datenName (vor der Quellenangabe) und in d die Punktfarben rgb
 *  (Uint8, sRGB) — dann gibt es die Färbung „Farbe“ und sie ist die erste. */
export function laserAnsicht(d, info, { beimSchliessen } = {}) {
  KLASSEN = KLASSEN_JE[info.klassen] || KLASSEN_BVV;
  BODEN = new Set(info.boden || BODEN_BVV);
  BAUM_KLASSEN = new Set(info.baumKlassen || BAUM_KLASSEN_BVV);
  const wurzel = document.createElement('div');
  wurzel.className = 'laser-ansicht';
  wurzel.innerHTML = `
    <canvas class="lz-flaeche"></canvas>
    <!-- Ab 1010 px wie Topovo: Symbolspalte und Glasleiste links (laser.js, anordnen) -->
    <nav class="lz-schiene" aria-label="Bereiche">
      <button type="button" data-lz="karte" aria-label="Zurück zur Karte"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg><span>Zurück</span></button>
      <button type="button" data-lz="darstellung"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/></svg><span>Darstellung</span></button>
      <button type="button" data-lz="messen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 16.5 16.5 3.5l4 4-13 13z"/><path d="M7 13l1.8 1.8M10 10l1.8 1.8M13 7l1.8 1.8"/></svg><span>Messen</span></button>
      <button type="button" data-lz="regen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 15.5a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 8.5a3.5 3.5 0 0 1 .5 7"/><path d="M9 18l-1 2.5M13 18l-1 2.5M17 18l-1 2.5"/></svg><span>Regen</span></button>
      <button type="button" data-lz="export"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 16v3.5h14V16"/></svg><span>Export</span></button>
      <button type="button" data-lz="heim" class="lz-schiene-heim"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11.5 12 4.5l8 7"/><path d="M6.5 9.5V19h11V9.5"/></svg><span>Ansicht</span></button>
    </nav>
    <aside class="lz-seite">
      <div class="lz-seite-kopf"><p class="bb-title lz-seite-titel-text"></p><p class="bb-sub lz-seite-unter"></p></div>
      <section data-bereich="darstellung"><h2 class="lz-seite-titel">Darstellung</h2></section>
      <section data-bereich="messen"><h2 class="lz-seite-titel">Messen</h2></section>
      <section data-bereich="regen"><h2 class="lz-seite-titel">Regen</h2>
        <p class="bb-sub lz-regen-vorher">Lässt es auf den Laserboden regnen und zeigt, wo das Wasser hinläuft und stehen bleibt.</p>
        <div class="lz-regen-knoepfe">
          <button type="button" class="lz-regen-los" aria-label="Regen starten" title="Regen starten">
            <svg class="ik-los" viewBox="0 0 24 24" aria-hidden="true"><path class="voll" d="M8 5.5v13l10.5-6.5z"/></svg>
            <svg class="ik-halt" viewBox="0 0 24 24" aria-hidden="true"><path class="voll" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>
          </button>
          <button type="button" class="lz-regen-neu" aria-label="Von vorn" title="Von vorn — Wasser weg, Zeit auf null" disabled>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4v4.5H9"/></svg>
          </button>
          <button type="button" class="lz-regen-ende" aria-label="Beenden" title="Beenden — zurück zur normalen Punktwolke" disabled>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect class="voll" x="6.5" y="6.5" width="11" height="11" rx="1.5"/></svg>
          </button>
        </div>
        <p class="fine lz-regen-stand" hidden></p>
        <div class="lz-regen-werte" hidden></div>
        <div class="lz-regen-kostra-teil">
          <p class="pal-label">Jährlichkeit · KOSTRA-DWD-2020</p>
          <div class="seg seg-paar lz-regen-jahre" role="group" aria-label="Jährlichkeit">
            <button type="button" class="seg-btn" data-jahre="0" title="Regen und Dauer selbst einstellen">Frei</button>
            <button type="button" class="seg-btn" data-jahre="1" disabled>1 a</button>
            <button type="button" class="seg-btn" data-jahre="10" disabled>10 a</button>
            <button type="button" class="seg-btn" data-jahre="30" disabled>30 a</button>
            <button type="button" class="seg-btn" data-jahre="100" disabled>100 a</button>
          </div>
          <p class="fine lz-regen-kostra"></p>
        </div>
        <label class="slider-row">Regen
          <input type="range" class="lz-regen-menge" min="5" max="200" step="5" value="30">
          <span class="slider-val lz-regen-menge-wert"></span>
        </label>
        <label class="slider-row">Dauer
          <input type="range" class="lz-regen-dauer" min="0.25" max="24" step="0.25" value="1">
          <span class="slider-val lz-regen-dauer-wert"></span>
        </label>
        <label class="slider-row">Versickern
          <input type="range" class="lz-regen-sicker" min="0" max="30" step="1" value="5">
          <span class="slider-val lz-regen-sicker-wert"></span>
        </label>
        <label class="slider-row">Überhöhung
          <input type="range" class="lz-regen-hoch" min="1" max="20" step="1" value="1">
          <span class="slider-val lz-regen-hoch-wert"></span>
        </label>
        <p class="pal-label">Tempo</p>
        <div class="seg seg-paar lz-regen-tempo" role="group" aria-label="Tempo">
          <button type="button" class="seg-btn" data-tempo="langsam">Langsam</button>
          <button type="button" class="seg-btn is-on" data-tempo="normal">Normal</button>
          <button type="button" class="seg-btn" data-tempo="schnell">Schnell</button>
        </div>
        <p class="pal-label">Zeigen</p>
        <div class="seg seg-paar" role="group" aria-label="Zeigen">
          <button type="button" class="seg-btn is-on" data-regen-ansicht="punkte">Punkte</button>
          <button type="button" class="seg-btn" data-regen-ansicht="gelaende" title="Das Raster, auf dem das Wasser läuft">Gelände</button>
          <button type="button" class="seg-btn" data-regen-ansicht="luftbild" title="Geländemodell mit dem Luftbild (DOP20) darauf">Luftbild</button>
        </div>
        <p class="pal-label">Gebäude</p>
        <div class="seg seg-paar" role="group" aria-label="Gebäude">
          <button type="button" class="seg-btn is-on" data-regen-geb="1" title="Wasser fließt um Häuser herum">Als Hindernis</button>
          <button type="button" class="seg-btn" data-regen-geb="0" title="Boden unter Häusern aus der Umgebung aufgefüllt">Weglassen</button>
        </div>
        <p class="fine lz-regen-legende" hidden><span><i style="background:#dbd9d1"></i>Boden gemessen</span>
          <span><i style="background:#9e968a"></i>aufgefüllt</span><span class="lz-legende-geb"><i style="background:#cc6b5c"></i><b>Gebäude</b></span></p>
        <p class="fine lz-regen-hinweis">Durchlässe und Rohre unter Dämmen und Wegen kennt die Laserwolke nicht — dort staut sich das Wasser, auch wenn es in Wirklichkeit durchläuft. Gebäude sind Hindernisse, Bewuchs zählt nicht.</p>
      </section>
      <section data-bereich="export"><h2 class="lz-seite-titel">Export</h2>
        <p class="pal-label">Umfang</p>
        <div class="seg seg-paar" role="group" aria-label="Umfang">
          <button type="button" class="seg-btn is-on" data-ex-umfang="ausschnitt">Ausschnitt</button>
          <button type="button" class="seg-btn" data-ex-umfang="kacheln">Ganze Kacheln</button>
        </div>
        <p class="pal-label">Punkte</p>
        <div class="seg seg-paar" role="group" aria-label="Punkte">
          <button type="button" class="seg-btn is-on" data-ex-boden="0">Alle</button>
          <button type="button" class="seg-btn" data-ex-boden="1">Nur Boden</button>
          <button type="button" class="seg-btn" data-ex-boden="2" title="Zwei LAS: Boden und alles andere — in ReCap zwei Scans">Boden + Rest</button>
        </div>
        <p class="pal-label">Farbe</p>
        <div class="seg seg-paar" role="group" aria-label="Farbe">
          <button type="button" class="seg-btn is-on" data-ex-farbe="0">Ohne</button>
          <button type="button" class="seg-btn" data-ex-farbe="1">Luftbild</button>
        </div>
        <p class="pal-label">Koordinaten</p>
        <div class="seg seg-paar" role="group" aria-label="Koordinaten">
          <button type="button" class="seg-btn is-on" data-ex-system="utm">${info.utmName || 'UTM32'}</button>
          <button type="button" class="seg-btn" data-ex-system="dbref">DB_REF</button>
          <button type="button" class="seg-btn" data-ex-system="dhdn" title="DHDN über das BeTA2007-Gitter der AdV — für alte Gauß-Krüger-Pläne">DHDN</button>
        </div>
        <div class="seg seg-paar lz-ex-streifen" role="group" aria-label="Gauß-Krüger-Streifen" hidden>
          <button type="button" class="seg-btn" data-ex-streifen="3">GK3 (9° O)</button>
          <button type="button" class="seg-btn" data-ex-streifen="4">GK4 (12° O)</button>
          <button type="button" class="seg-btn" data-ex-streifen="5">GK5 (15° O)</button>
        </div>
        <p class="pal-label lz-ex-geb-titel">Gebäude</p>
        <button type="button" class="seg-btn lz-klasse lz-ex-geb" aria-pressed="false">
          <span class="lz-feld" style="background:#e4e7ec"></span><span class="lz-name">LoD2 als DXF dazu</span><small>aus</small></button>
        <p class="pal-label">Luftbild</p>
        <button type="button" class="seg-btn lz-klasse lz-ex-bild" aria-pressed="false" title="DOP20 auf den Ausschnitt geschnitten, mit Worldfile und .prj — in Civil mit MAPIINSERT">
          <span class="lz-feld" style="background:#7d8a6a"></span><span class="lz-name">DOP20 als Bild dazu</span><small>aus</small></button>
        <p class="bb-sub lz-ex-umfang"></p>
        <div class="lz-ex-lauf" hidden><div class="laser-lade"><div class="laser-lade-balken"></div></div><p class="bb-note plain lz-ex-stand"></p></div>
        <div class="bb-actions knapp"><button type="button" class="maps lz-ex-los">Herunterladen</button></div>
        <p class="fine lz-ex-hinweis"></p>
        <div class="lz-pdf-teil">
          <p class="pal-label">Ansicht als PDF</p>
          <p class="bb-sub">Das Bild, wie es gerade steht, auf A4 quer — alle KML-Punkte mit Nummer und eine Legende. Etwa als Festpunktübersicht für den Auftraggeber.</p>
          <div class="bb-actions knapp"><button type="button" class="lz-pdf-los" data-ik="laden">PDF erstellen</button></div>
          <div class="prof-pdf lz-pdf-fertig" hidden><span>PDF fertig</span><button type="button" data-lzpdf="ansehen">Ansehen</button><button type="button" data-lzpdf="teilen">Teilen</button><button type="button" data-lzpdf="speichern">Speichern</button></div>
        </div>
      </section>
    </aside>
    <!-- „<“ an der Kante der Leiste wie in Topovo (#leisteGriff): klappt sie zu und wieder auf -->
    <button type="button" class="leiste-griff lz-seite-griff" aria-label="Leiste zuklappen" title="Leiste zuklappen" aria-expanded="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6 8.5 12l6 6"/></svg></button>
    <button type="button" class="lz-knopf lz-einst" aria-label="Darstellung" aria-expanded="false">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/></svg>
    </button>
    <button type="button" class="lz-knopf lz-zu" aria-label="Laseransicht schließen">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
    </button>
    <button type="button" class="lz-knopf lz-messen" aria-label="Messen" aria-expanded="false">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 16.5 16.5 3.5l4 4-13 13z"/><path d="M7 13l1.8 1.8M10 10l1.8 1.8M13 7l1.8 1.8"/></svg>
    </button>
    <button type="button" class="lz-knopf lz-regen-knopf" aria-label="Regen" aria-expanded="false">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 15.5a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 8.5a3.5 3.5 0 0 1 .5 7"/><path d="M9 18l-1 2.5M13 18l-1 2.5M17 18l-1 2.5"/></svg>
    </button>
    <!-- Am Handy wandert der Regen-Abschnitt der Leiste hierher (anordnen) -->
    <div class="lz-regen-tafel" hidden></div>
    <button type="button" class="lz-knopf lz-ort" aria-label="Standort zeigen" aria-pressed="false">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle class="voll" cx="12" cy="12" r="3.4"/><circle cx="12" cy="12" r="7.4" class="ring"/><path d="M12 1.6v3M12 19.4v3M1.6 12h3M19.4 12h3"/></svg>
    </button>
    <!-- Limitbox (12.11.2026, so gewünscht): eigener Knopf rechts über dem Standort, Dialog daneben.
         Erneuter Tipp aufs Symbol oder × beendet die Box — ein „Aus“ gibt es nicht mehr. -->
    <button type="button" class="lz-knopf lz-box-knopf" aria-label="Limitbox" title="Limitbox" aria-expanded="false">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg>
    </button>
    <div class="lz-box-dialog" role="dialog" aria-label="Limitbox" hidden>
      <div class="lz-box-kopf"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg><h2>Limitbox</h2>
        <button type="button" class="bb-close lz-box-zu" aria-label="Limitbox beenden" title="Limitbox beenden">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      <div class="seg seg-paar" role="group" aria-label="Limitbox">
        <button type="button" class="seg-btn is-on" data-box="innen" data-ik="box-innen" title="Nur zeigen, was in der Box liegt">Innen</button>
        <button type="button" class="seg-btn" data-box="aussen" data-ik="box-aussen" title="Ausblenden, was in der Box liegt">Außen</button>
      </div>
      <div class="seg seg-paar lz-box-mehr" role="group" aria-label="Box bearbeiten">
        <button type="button" class="seg-btn is-on" data-box-griffe data-ik="griffe" aria-pressed="true" title="Pfeile ziehen Seiten und Höhe, das Kreuz in der Mitte verschiebt, der Ring oben dreht">Pfeile</button>
        <button type="button" class="seg-btn" data-box-neu data-ik="neu" title="Box neu um die Bildmitte setzen">Neu setzen</button>
      </div>
      <p class="fine lz-box-mass"></p>
      <!-- Die Box als eigenen Ausschnitt laden: dichter, weil die Ausdünnung nur noch für sie gilt -->
      <div class="bb-actions lz-box-laden" hidden>
        <button type="button" data-box-dichter data-ik="laden" title="Nur die Box laden — mit eigener Ausdünnung, also dichter">Dichter laden</button>
        <button type="button" data-box-ganz data-ik="rahmen" hidden title="Wieder den ganzen Ausschnitt laden">Ganzer Ausschnitt</button>
      </div>
    </div>
    <!-- Nordpfeil statt Startansicht (06.12.2026, so gewünscht): Doppelpyramide ohne „N“, als kleines three.js-Bild
         (nordSetzen), dreht und kippt mit der Kamera. Tipp: nach Norden drehen; zeigt er schon nach Norden, die Startansicht.
         Eine Fassung aus CSS-Flächen sah treppig aus und schien von unten durch. -->
    <button type="button" class="lz-knopf lz-heim lz-nord" aria-label="Nach Norden ausrichten" title="Nach Norden ausrichten (nochmal: Startansicht)">
      <canvas class="lz-nord-bild" width="72" height="72"></canvas>
    </button>
    <div class="lz-tafel" hidden>
      <!-- Oben fest die Punktgröße, darunter Abschnitte zum Aufklappen wie im Menü
           der Karte (.sheet-sec) — die Tafel wurde sonst zu lang. -->
      <!-- Presets (18.11.2026, seine drei Einstellungen vom Tablet, fest, dazu „Modell“): ein Tipp stellt Darstellung,
           Färbung, Regler, Effekte, Klassen, Auflagen und Ansicht auf einmal um (STILE). -->
      <p class="pal-label lz-stil-titel">Preset</p>
      <div class="seg seg-drei lz-stil" role="group" aria-label="Preset">
        <button type="button" class="seg-btn" data-stil="realismus" data-ik="foto" title="Gelände im Luftbild, Gebäude LoD2 mit Luftbild-Dächern">Realismus</button>
        <button type="button" class="seg-btn" data-stil="hoehe" data-ik="hoehe" title="Gelände nach Höhe, Höhenlinien, Schatten">Höhe</button>
        <button type="button" class="seg-btn" data-stil="gelaende" data-ik="neigung" title="Geländeanalyse: nur der Boden, nach Neigung gefärbt, mit Höhenlinien">Neigung</button>
        <button type="button" class="seg-btn" data-stil="modell" data-ik="haus" title="Weißes Massenmodell: Gelände, Gebäude und Bäume auf einem Sockel — mit der Auswahl „Kreis“ eine runde Scheibe">Modell</button>
      </div>
      <label class="slider-row lz-oben">Punktgröße
        <input type="range" class="lz-groesse" min="5" max="400" step="5" value="25">
        <span class="slider-val lz-groesse-wert"></span>
      </label>
      <!-- Abschnitte nach dem, was man sieht (19.11.2026 so umgebaut): Gelände, Punkte, Gebäude und
           Bäume, Licht, auf dem Boden, Ansicht. Jedes Preset ist nur eine Stellung dieser Schalter (STILE). -->
      <details class="sheet-sec" data-abschnitt="gelaende" open>
        <summary><svg class="sec-ikon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 19 8.5 9l4 6 3-4 6 8z"/></svg><h2>Gelände</h2></summary>
        <!-- Punkte oder Gelände als Fläche (nur mit Bodenraster, d.gitter) -->
        <div class="lz-darstellung" hidden>
          <p class="pal-label">Boden als</p>
          <div class="seg seg-paar" role="group" aria-label="Boden als">
            <button type="button" class="seg-btn is-on" data-darstellung="punkte" data-ik="punkte">Punkte</button>
            <button type="button" class="seg-btn" data-darstellung="gelaende" data-ik="berg">Fläche</button>
          </div>
        </div>
        <p class="pal-label">Färbung</p>
        <div class="seg seg-paar lz-faerbung" role="group" aria-label="Färbung">
          <button type="button" class="seg-btn" data-faerbung="rgb" data-ik="farbe">Farbe</button>
          <button type="button" class="seg-btn is-on" data-faerbung="klasse" data-ik="klasse">Klasse</button>
          <button type="button" class="seg-btn" data-faerbung="hoehe" data-ik="hoehe">Höhe</button>
          <button type="button" class="seg-btn" data-faerbung="intensitaet" data-ik="intensitaet">Intensität</button>
          <button type="button" class="seg-btn" data-faerbung="normalen" data-ik="normalen">Normalen</button>
          <button type="button" class="seg-btn" data-faerbung="weiss" data-ik="weiss" title="Weiß, die Form macht das Licht — wie ein Architekturmodell">Weiß</button>
          <button type="button" class="seg-btn" data-faerbung="neigung" data-ik="neigung">Neigung</button>
          <button type="button" class="seg-btn" data-faerbung="luftbild" data-ik="foto">Luftbild</button>
        </div>
        <div class="lz-klassen lz-gel-extra">
          <button type="button" class="seg-btn lz-klasse" data-effekt="linien" data-ik="linien" aria-pressed="false"><span class="lz-name">Höhenlinien</span><small></small></button>
          <button type="button" class="seg-btn lz-klasse lz-sockel" data-ik="wuerfel" aria-pressed="false" title="Unterbau um den Umriss der Auswahl — beim Kreis eine runde Scheibe"><span class="lz-name">Sockel</span><small></small></button>
        </div>
      </details>
      <details class="sheet-sec" data-abschnitt="punkte" open>
        <summary><svg class="sec-ikon" viewBox="0 0 24 24" aria-hidden="true"><circle class="voll" cx="6" cy="8" r="1.6"/><circle class="voll" cx="12" cy="6" r="1.6"/><circle class="voll" cx="18" cy="9" r="1.6"/><circle class="voll" cx="8" cy="14" r="1.6"/><circle class="voll" cx="15" cy="15" r="1.6"/><circle class="voll" cx="11" cy="19.5" r="1.6"/></svg><h2>Punkte</h2></summary>
        <div class="lz-klassen">
          <button type="button" class="seg-btn lz-klasse" data-effekt="kugeln" data-ik="kugeln" aria-pressed="false" title="Punkte als kleine Kugeln mit Tiefe statt flacher Scheiben"><span class="lz-name">Kugeln</span></button>
        </div>
        <p class="pal-label lz-klassen-titel">Klassen</p>
        <div class="lz-klassen lz-klassenliste lz-klassen-titel"></div>
      </details>
      <details class="sheet-sec lz-geb-titel" data-abschnitt="gebaeude">
        <summary><svg class="sec-ikon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 20V10l5-4 5 4v10zM13.5 20v-7l3.5-3 3.5 3v7M2.5 20h19"/></svg><h2>Gebäude und Bäume</h2></summary>
        <div class="lz-stapel">
          <button type="button" class="seg-btn lz-klasse lz-geb" aria-pressed="false">
            <span class="lz-feld" style="background:#e4e7ec"></span><span class="lz-name">3D-Gebäudemodell LoD2</span><small></small></button>
          <div class="seg seg-drei lz-geb-dach" role="group" aria-label="Aussehen der Gebäude" hidden>
            <button type="button" class="seg-btn is-on" data-dach="glas" data-ik="haus" title="Grau und halb durchsichtig — die Punkte dahinter bleiben sichtbar">Glas</button>
            <button type="button" class="seg-btn" data-dach="weiss" data-ik="weiss" title="Weiß und deckend wie ein Architekturmodell">Weiß</button>
            <button type="button" class="seg-btn" data-dach="luftbild" data-ik="foto" title="Dachflächen in den Farben des Luftbilds (DOP20), Wände bleiben grau">Luftbild</button>
          </div>
          <button type="button" class="seg-btn lz-klasse lz-baeume" aria-pressed="false" title="Einzelbäume aus den Laserpunkten über dem Boden erkannt">
            <span class="lz-feld" style="background:${BAUM_FARBE}"></span><span class="lz-name">Bäume</span><small>aus</small></button>
        </div>
      </details>
      <details class="sheet-sec" data-abschnitt="licht">
        <summary><svg class="sec-ikon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></svg><h2>Licht</h2></summary>
        <label class="slider-row">Schatten
          <input type="range" class="lz-licht" min="0" max="100" step="5" value="50">
          <span class="slider-val lz-licht-wert"></span>
        </label>
        <label class="slider-row">Kanten
          <input type="range" class="lz-edl" min="0" max="100" step="5" value="40">
          <span class="slider-val lz-edl-wert"></span>
        </label>
        <div class="lz-klassen">
          <button type="button" class="seg-btn lz-klasse" data-effekt="verdeckung" data-ik="verdeckung" aria-pressed="false" title="Dunkelt Ecken und Winkel ab (Umgebungsverdeckung)"><span class="lz-name">Verdeckung</span></button>
        </div>
      </details>
      <details class="sheet-sec lz-aufl-titel" data-abschnitt="boden">
        <summary><svg class="sec-ikon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l9 4.5-9 4.5L3 8zM3 12l9 4.5 9-4.5M3 16l9 4.5 9-4.5"/></svg><h2>Infrastruktur und Kataster</h2></summary>
        <div class="lz-klassen lz-aufl">
          <button type="button" class="seg-btn lz-klasse lz-achsen" aria-pressed="false">
            <span class="lz-feld lz-ik" data-ik="gleis" style="background:${ACHS_FARBE}"></span><span class="lz-name">Strecken&shy;achsen</span><small></small></button>
          <button type="button" class="seg-btn lz-klasse lz-strassen" aria-pressed="false">
            <span class="lz-feld lz-ik" data-ik="strasse" style="background:${STR_FARBEN[0]}"></span><span class="lz-name">Straßen</span><small>aus</small></button>
          <label class="slider-row lz-str-breite" hidden>Breite
            <input type="range" class="lz-str-breite-regler" min="0" max="10" step="0.5" value="0">
            <span class="slider-val lz-str-breite-wert">Linie</span>
          </label>
          <button type="button" class="seg-btn lz-klasse lz-kataster" aria-pressed="false" title="Lange drücken oder Rechtsklick: Farbe">
            <span class="lz-feld lz-ik" data-ik="polygon" style="background:#ffd60a"></span><span class="lz-name">Kataster<svg class="ifg-wahl-zeichen" viewBox="0 0 10 9" aria-hidden="true"><path d="M0 1.5h10M0 4.5h10M0 7.5h10"/></svg></span><small>aus</small></button>
          <div class="lz-wahl lz-kat-wahl" hidden></div>
          <button type="button" class="seg-btn lz-klasse lz-gipfel" aria-pressed="false" hidden>
            <span class="lz-feld lz-ik" data-ik="gipfel" style="background:#ffffff"></span><span class="lz-name">Gipfel</span><small></small></button>
          <button type="button" class="seg-btn lz-klasse lz-kml" aria-pressed="false" hidden title="Lange drücken oder Rechtsklick: Symbol, Farbe, Namen">
            <span class="lz-feld lz-ik" data-ik="pin" style="background:#ffffff"></span><span class="lz-name">KML/GPX<svg class="ifg-wahl-zeichen" viewBox="0 0 10 9" aria-hidden="true"><path d="M0 1.5h10M0 4.5h10M0 7.5h10"/></svg></span><small></small></button>
          <div class="lz-wahl lz-kml-wahl" hidden></div>
          <label class="slider-row lz-str-breite lz-kml-breite" hidden>Breite
            <input type="range" class="lz-kml-breite-regler" min="0" max="10" step="0.5" value="0">
            <span class="slider-val lz-kml-breite-wert">Linie</span>
          </label>
        </div>
      </details>
      <details class="sheet-sec" data-abschnitt="ansicht">
        <summary><svg class="sec-ikon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg><h2>Ansicht</h2></summary>
        <p class="pal-label">Kamera</p>
        <div class="seg seg-paar" role="group" aria-label="Kamera">
          <button type="button" class="seg-btn is-on" data-kamera="perspektive" data-ik="perspektive">Perspektive</button>
          <button type="button" class="seg-btn" data-kamera="ortho" data-ik="ortho">Orthografisch</button>
        </div>
        <p class="pal-label">Hintergrund</p>
        <div class="seg seg-paar" role="group" aria-label="Hintergrund">
          <button type="button" class="seg-btn is-on" data-grund="verlauf" data-ik="verlauf">Verlauf</button>
          <button type="button" class="seg-btn" data-grund="schwarz" data-ik="schwarz">Schwarz</button>
          <button type="button" class="seg-btn" data-grund="weiss" data-ik="weiss">Weiß</button>
        </div>
      </details>
      <details class="sheet-sec" data-abschnitt="ausschnitt">
        <summary><svg class="sec-ikon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 10.8v5.7"/><circle class="voll" cx="12" cy="7.8" r="1.1"/></svg><h2>Ausschnitt</h2></summary>
        <div class="lz-info"></div>
      </details>
    </div>
    <div class="lz-skala" hidden><div class="hoehen-balken"></div><div class="hoehen-werte"><span></span><span></span><span></span></div></div>
    <div class="lz-mess-menue mess-menue" role="menu" aria-label="Messen" hidden>
      <button type="button" role="menuitem" data-mess="distanz">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18 10 8l5 7 5-9"/><circle class="voll" cx="4" cy="18" r="1.8"/><circle class="voll" cx="10" cy="8" r="1.8"/><circle class="voll" cx="15" cy="15" r="1.8"/><circle class="voll" cx="20" cy="6" r="1.8"/></svg>
        <span><b>Distanz</b><small>Linienzug, Länge je Abschnitt</small></span>
      </button>
      <button type="button" role="menuitem" data-mess="flaeche">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 3 9.5 11.5 4 20.5 9 18 18.5z"/><circle class="voll" cx="5" cy="19" r="1.7"/><circle class="voll" cx="3" cy="9.5" r="1.7"/><circle class="voll" cx="11.5" cy="4" r="1.7"/><circle class="voll" cx="20.5" cy="9" r="1.7"/><circle class="voll" cx="18" cy="18.5" r="1.7"/></svg>
        <span><b>Fläche</b><small>Waagerecht, mit Seitenlängen</small></span>
      </button>
      <button type="button" role="menuitem" data-mess="hoehe">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 4v16M14.5 6.5 17 4l2.5 2.5M14.5 17.5 17 20l2.5-2.5"/><path d="M4 20h9" stroke-dasharray="2 2"/><circle class="voll" cx="17" cy="4" r="1.7"/><circle class="voll" cx="5" cy="20" r="1.7"/></svg>
        <span><b>Höhe</b><small>Höhenunterschied zweier Punkte</small></span>
      </button>
      <button type="button" role="menuitem" class="lz-loeschen" disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/></svg>
        <span><b>Messungen löschen</b><small>Alle Linien und Werte weg</small></span>
      </button>
    </div>
    <div class="lz-leiste" hidden>
      <button type="button" class="bb-close lz-mess-ende" aria-label="Messen beenden">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
      <div class="bb-head"><p class="bb-title lz-mess-titel"></p></div>
      <p class="bb-coord mess-zahl lz-mess-wert"></p>
      <p class="bb-note plain lz-mess-hinweis"></p>
      <div class="bb-actions knapp">
        <button type="button" class="lz-zurueck">Zurück</button>
        <button type="button" class="lz-fertig maps">Fertig</button>
      </div>
    </div>
    <div class="lz-marken"></div>
    <!-- Am Handy stehen Start/Pause, Von vorn, Beenden hier unten (anordnen), nicht in der Tafel.
         Nach .lz-marken: davor hängt anordnen die Messleiste ein, und die verdrängt diese Leiste per CSS -->
    <div class="lz-regen-leiste" hidden></div>
    <p class="lz-tipp"></p>
    <p class="lz-fuss"></p>`;
  wurzel.dataset.grund = 'verlauf';
  document.body.appendChild(wurzel);
  const $ = s => wurzel.querySelector(s);
  /* Einstellungen vom letzten Mal (einstStand/einstAnwenden unten). Topovo und
   * PW-Viewer liegen auf demselben Ursprung — je ein eigener Schlüssel. */
  const EINST_SCHLUESSEL = info.bereich ? 'topovo-laser-einst' : 'pwviewer-laser-einst';   // bereich gibt nur Topovo mit
  let gemerkt = {};
  try { gemerkt = JSON.parse(localStorage.getItem(EINST_SCHLUESSEL)) || {}; } catch { gemerkt = {}; }

  /* Was info nicht mitbringt, gibt es nicht (PW-Viewer: kein Luftbild, keine
   * Gebäude, keine Auflagen, kein Export) — die Knöpfe gar nicht erst zeigen. */
  const weg = sel => wurzel.querySelectorAll(sel).forEach(el => { el.hidden = true; });
  if (!d.rgb) weg('[data-faerbung="rgb"]');
  if (!d.iMax) weg('[data-faerbung="intensitaet"]');
  // Drohnenwolken ohne Klassen (alles Klasse 0): Farbe statt einer einzigen Klassenfarbe
  if (d.rgb && d.klassen.length < 2) weg('[data-faerbung="klasse"], .lz-klassen-titel');
  if (!info.luftbild) weg('[data-faerbung="luftbild"]');
  // Ohne LoD2 (Brandenburg) auch nicht im Export anbieten
  if (!info.gebaeude) weg('.lz-geb, .lz-geb-dach, .lz-ex-geb, .lz-ex-geb-titel');
  if (!info.luftbild) weg('[data-dach="luftbild"]');
  if (!info.achsen) weg('.lz-achsen');
  if (!info.strassen) weg('.lz-strassen');
  if (!info.kataster && !info.flurstuecke) weg('.lz-kataster');
  if (!d.klassen.some(([k]) => BAUM_KLASSEN.has(k)) || !d.klassen.some(([k]) => BODEN.has(k))) weg('.lz-baeume');
  if (!info.gebaeude && $('.lz-baeume').hidden) weg('.lz-geb-titel');
  // Überschrift nach dem, was wirklich darunter steht (NRW, BB, BW, Sachsen: keine Bäume; 03.12.2026 bemerkt)
  const gebH2 = $('.lz-geb-titel h2');
  if (gebH2) gebH2.textContent = $('.lz-baeume').hidden ? 'Gebäude' : !info.gebaeude ? 'Bäume' : 'Gebäude und Bäume';
  // Sockel braucht Boden (Drohnenwolken ohne Klassen: keiner)
  if (!d.klassen.some(([k]) => BODEN.has(k))) weg('.lz-sockel');
  if (!info.gebaeude && !info.achsen && !info.kml && !info.strassen && !info.gipfel && !info.kataster && !info.flurstuecke) weg('.lz-aufl-titel');
  if (!info.exportieren) weg('[data-lz="export"], [data-bereich="export"]');
  if (!info.utm) weg('.lz-ort');
  if (!info.kostra) weg('.lz-regen-kostra-teil');
  if (!info.luftbild) weg('[data-regen-ansicht="luftbild"]');
  // Höhenlinien kommen aus den Bodenpunkten — Drohnenwolken (PW-Viewer) haben keine
  if (!d.klassen.some(([k]) => BODEN.has(k))) weg('[data-effekt="linien"], [data-lz="regen"], [data-bereich="regen"], .lz-regen-knopf');
  if (!info.bereich) weg('[data-lz="regen"], [data-bereich="regen"], .lz-regen-knopf');      // regen.js liegt nur bei Topovo
  /* In den Rastern zu zwei Spalten nimmt ein allein stehender letzter Knopf die
   * ganze Breite. Nach den sichtbaren gezählt — :nth-child zählt ausgeblendete
   * mit, dann stand „Neigung“ allein und „Luftbild“ breit darunter. */
  const breitSetzen = () => wurzel.querySelectorAll('.lz-faerbung, .lz-klassen').forEach(g => {
    const da = [...g.children].filter(el => !el.hidden && !el.classList.contains('lz-geb') && !el.classList.contains('lz-geb-dach') && !el.classList.contains('lz-wahl'));
    g.querySelectorAll('.breit').forEach(el => el.classList.remove('breit'));
    if (da.length % 2) da[da.length - 1].classList.add('breit');
  });
  breitSetzen();
  $('.lz-seite-titel-text').textContent = info.titel || 'Laserpunkte';
  if (info.zurueck) $('[data-lz="karte"]').setAttribute('aria-label', info.zurueck);

  /* ---------- Szene ---------- */
  const flaeche = $('.lz-flaeche');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas: flaeche, antialias: false, alpha: true }); }
  catch (e) { console.warn(e); wurzel.remove(); throw new Error('WebGL2'); }     // sonst bliebe ein leeres Vollbild stehen
  /* Die Kantenschattierung braucht WebGL2 (texelFetch, Float-Tiefe). three.js fiele
   * sonst still auf WebGL1 zurück, und die Ansicht bliebe schwarz. */
  if (!renderer.capabilities.isWebGL2) {
    renderer.dispose();
    renderer.forceContextLoss();
    wurzel.remove();
    throw new Error('WebGL2');
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  const szene = new THREE.Scene();
  /* Zwei Kameras wie im PW-Viewer: perspektivisch (Standard) und orthografisch —
   * ohne Fluchtpunkt, maßstäblich wie ein Plan, etwa für eine Böschung von der
   * Seite. `kamera` ist immer die gerade benutzte. */
  const perspektive = new THREE.PerspectiveCamera(55, 1, 0.5, 5000);
  perspektive.up.set(0, 0, 1);
  const orthoKamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
  orthoKamera.up.set(0, 0, 1);
  let kamera = perspektive;

  const n = d.anzahl;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(d.xyz, 3));
  const farben = new Float32Array(n * 3);
  geo.setAttribute('farbe', new THREE.BufferAttribute(farben, 3));
  geo.setAttribute('klasse', new THREE.BufferAttribute(Float32Array.from(d.klasse), 1));
  /* Normalen aus laser-werk.js, als Int8 ×127 — normalized liefert −1…1 im Shader.
   * Der PW-Viewer reicht sie nach (info.normalen, ein Promise): bis dahin alle
   * senkrecht, Schatten und „Normalen“ gesperrt (unten bei den Reglern). */
  let normalenDa = d.normalen;
  if (!normalenDa) {
    normalenDa = new Int8Array(n * 3);
    for (let i = 2; i < n * 3; i += 3) normalenDa[i] = 127;
  }
  geo.setAttribute('normale', new THREE.BufferAttribute(normalenDa, 3, true));
  geo.computeBoundingSphere();
  const masken = new Array(32).fill(1);
  const material = new THREE.ShaderMaterial({
    vertexShader: PUNKT_VS, fragmentShader: PUNKT_FS,
    uniforms: { groesse: { value: 0.25 }, skala: { value: 1 }, masken: { value: masken }, licht: { value: 0.5 },
      // Was Boden ist, sagt das Land (info.boden) — NRW hat die Klasse 26 statt 23 und 24
      bodenMaske: { value: Array.from({ length: 32 }, (_, k) => (BODEN.has(k) ? 1 : 0)) },
      ortho: { value: 0 }, orthoSkala: { value: 1 }, maxPx: { value: 24 }, bodenAus: { value: 0 },
      boxModus: { value: 0 }, boxMitte: { value: new THREE.Vector3() }, boxHalb: { value: new THREE.Vector3(1, 1, 1) }, boxRot: { value: new THREE.Vector2(1, 0) },
      lichtRichtung: { value: new THREE.Vector3(-0.5, 0.5, Math.SQRT1_2) },
      katTex: { value: null }, katAn: { value: 0 }, katSeite: { value: info.seite }, katLod: { value: 0 }, katStark: { value: 1 },
      katFarbe: { value: new THREE.Color(1, 0.84, 0.04) } }
  });
  const wolke = new THREE.Points(geo, material);
  szene.add(wolke);

  // Messlinien und -punkte: in einer eigenen Szene, über allem
  const messSzene = new THREE.Scene();

  // EDL: erst in ein Ziel mit Tiefe, dann über eine Fläche auf den Schirm
  const ziel = new THREE.WebGLRenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1) });
  /* Tiefe als Gleitkommazahl: Am Handy (Xiaomi 15T Pro, 04.11.2026) war die
   * ganzzahlige Tiefe so grob, dass die Kantenschattierung bei hoher Stärke
   * ihre Stufen als Linien über den Boden zog. Dazu der enge Bereich in
   * tiefeAnpassen. */
  ziel.depthTexture.type = THREE.FloatType;
  const edl = new THREE.ShaderMaterial({
    vertexShader: EDL_VS, fragmentShader: EDL_FS, depthTest: false, depthWrite: false, transparent: true,
    uniforms: { farbe: { value: ziel.texture }, tiefe: { value: ziel.depthTexture }, groesse: { value: [1, 1] },
      nah: { value: kamera.near }, fern: { value: kamera.far }, staerke: { value: 0.4 }, radius: { value: 1 }, schwelle: { value: 0.05 }, ortho: { value: 0 },
      verdeckung: { value: 0 }, pr: { value: 1 } }
  });
  const schirm = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), edl);
  const schirmSzene = new THREE.Scene();
  schirmSzene.add(schirm);
  const schirmKamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // Gebäude (LoD2), nach den Punkten über das fertige Bild gezeichnet (GEB_FS)
  const gebSzene = new THREE.Scene();
  /* Umriss der Auswahl (info.umriss, UTM32) lokal und als Maske für Gebäude und Bäume: weiß innen,
   * 2048 px über die Seite des Ausschnitts. Ohne Umriss (Rahmen, Kacheln) bleibt sie aus. */
  const umrissLokal = Array.isArray(info.umriss) && info.umriss.length >= 3
    ? info.umriss.map(([e, nn]) => [e - d.mitte[0], nn - d.mitte[1]]) : null;
  const imUmriss = (x, y) => {
    let drin = false;
    for (let i = 0, j = umrissLokal.length - 1; i < umrissLokal.length; j = i++) {
      const [xa, ya] = umrissLokal[j], [xb, yb] = umrissLokal[i];
      if ((ya > y) !== (yb > y) && x < xa + (y - ya) * (xb - xa) / (yb - ya)) drin = !drin;
    }
    return drin;
  };
  const umrissU = { tex: { value: null }, an: { value: 0 }, seite: { value: info.seite } };
  if (umrissLokal) {
    const W = 2048, c = document.createElement('canvas');
    c.width = c.height = W;
    const g = c.getContext('2d'), k = W / info.seite;
    g.fillStyle = '#fff';
    g.beginPath();
    umrissLokal.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo']((x + info.seite / 2) * k, (info.seite / 2 - y) * k));
    g.closePath();
    g.fill();
    const t = new THREE.CanvasTexture(c);
    // Ohne Mipmaps: verkleinert zerfloss der Rand bei flachem Blick, Gebäudeteile standen meterweit neben der Scheibe
    t.generateMipmaps = false;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    umrissU.tex.value = t;
    umrissU.an.value = 1;
  }
  const gebUniforms = () => ({ tiefe: edl.uniforms.tiefe, nah: edl.uniforms.nah, fern: edl.uniforms.fern,
    ortho: edl.uniforms.ortho, lichtRichtung: material.uniforms.lichtRichtung,
    boxModus: material.uniforms.boxModus, boxMitte: material.uniforms.boxMitte, boxHalb: material.uniforms.boxHalb, boxRot: material.uniforms.boxRot,
    umrissTex: umrissU.tex, umrissAn: umrissU.an, umrissSeite: umrissU.seite });
  const gebFlaecheMat = new THREE.ShaderMaterial({ vertexShader: GEB_VS, fragmentShader: GEB_FS, transparent: true,
    side: THREE.DoubleSide, depthWrite: true,
    uniforms: { ...gebUniforms(), kante: { value: 0 }, deckung: { value: 0.5 }, farbe: { value: new THREE.Color(0.86, 0.88, 0.92) },
      halbSeite: { value: info.seite / 2 }, bild: { value: null } } });
  const gebKanteMat = new THREE.ShaderMaterial({ vertexShader: GEB_VS, fragmentShader: GEB_FS, transparent: true,
    uniforms: { ...gebUniforms(), kante: { value: 1 }, deckung: { value: 0.9 }, farbe: { value: new THREE.Color(1, 1, 1) } } });
  /* Dieselben Gebäude deckend im Bild der Punkte (IM_ZIEL, nur mit Dach im Luftbild): teilt sich die
   * Uniforms mit gebFlaecheMat, ohne den Sampler der Tiefe. */
  const gebZielMat = new THREE.ShaderMaterial({ vertexShader: GEB_VS, fragmentShader: GEB_FS, side: THREE.DoubleSide,
    depthWrite: true, defines: { IM_ZIEL: '', DACHBILD: '' }, uniforms: gebFlaecheMat.uniforms });

  const steuerung = new OrbitControls(kamera, flaeche);
  steuerung.enableDamping = true;
  steuerung.dampingFactor = 0.12;
  steuerung.screenSpacePanning = true;
  steuerung.maxPolarAngle = Math.PI * 0.98;
  /* Schieben: rechte Maustaste, Shift/Strg + linke (kann OrbitControls von
   * Haus aus), zwei Finger, Pfeiltasten. Der Hinweis unten sagt es. */
  steuerung.listenToKeyEvents(window);
  steuerung.keyPanSpeed = 20;

  const halb = info.seite / 2, hoch = d.zMax - d.zMin;
  let ueber = 1;          // Überhöhung (Regen), alle Szenen in z gestreckt
  function heim() {
    /* Im Gebirge ist der Ausschnitt höher als breit (Zugspitze: 900 m auf 200 m),
     * dann zählt die Höhe als Größe und der Blick zielt auf die Mitte */
    const hochS = hoch * ueber, gross = Math.max(halb, hochS * 0.6);
    steuerung.target.set(0, 0, hochS > halb ? hochS / 2 : hochS / 3);
    /* Von Süden, schräg von oben, der ganze Ausschnitt im Bild. Hochkant (Handy)
     * ist das Bild schmaler als hoch: dann weiter weg, sonst fehlen links und rechts. */
    const w = wurzel.clientWidth, h = wurzel.clientHeight;
    const weiter = (w && h ? Math.max(1, 1.1 * h / w) : 1) * gross;
    kamera.position.set(-0.5 * weiter, -2.3 * weiter, steuerung.target.z + 1.7 * weiter);
    if (kamera === orthoKamera) { orthoKamera.zoom = 1; orthoRahmen(); }
    steuerung.update();
  }

  /* Der orthografische Ausschnitt so groß, wie die Perspektive ihn am Zielpunkt
   * zeigte — beim Umschalten springt die Wolke nicht. */
  function orthoRahmen() {
    const w = wurzel.clientWidth, h = wurzel.clientHeight;
    const abstand = orthoKamera.position.distanceTo(steuerung.target);
    const hh = abstand * Math.tan(perspektive.fov * Math.PI / 360);
    orthoKamera.top = hh; orthoKamera.bottom = -hh;
    orthoKamera.left = -hh * w / h; orthoKamera.right = hh * w / h;
    orthoKamera.updateProjectionMatrix();
  }
  function ansichtSetzen(art) {
    const neuK = art === 'ortho' ? orthoKamera : perspektive;
    if (neuK === kamera) return;
    if (neuK === orthoKamera) {
      orthoKamera.position.copy(perspektive.position);
      orthoKamera.quaternion.copy(perspektive.quaternion);
      orthoKamera.zoom = 1;
    } else {
      // Zurück: so weit weg, wie der orthografische Zoom zuletzt zeigte
      const richtung = orthoKamera.position.clone().sub(steuerung.target);
      perspektive.position.copy(steuerung.target).add(richtung.divideScalar(orthoKamera.zoom));
      perspektive.quaternion.copy(orthoKamera.quaternion);
    }
    kamera = neuK;
    steuerung.object = kamera;
    material.uniforms.ortho.value = edl.uniforms.ortho.value = kamera === orthoKamera ? 1 : 0;
    groesseSetzen();
    steuerung.update();
  }
  heim();
  // Aus „Dichter laden“: dieselbe Kamera wie in der vorigen Ansicht (in UTM32/NHN übergeben)
  if (info.kamera) {
    const { pos, ziel: z } = info.kamera;
    kamera.position.set(pos[0] - d.mitte[0], pos[1] - d.mitte[1], pos[2] - d.zMin);
    steuerung.target.set(z[0] - d.mitte[0], z[1] - d.mitte[1], z[2] - d.zMin);
    steuerung.update();
  }

  /* ---------- Färbung ---------- */
  let faerbung = d.rgb ? 'rgb' : 'klasse';
  if (d.rgb) wurzel.querySelectorAll('[data-faerbung]').forEach(b => b.classList.toggle('is-on', b.dataset.faerbung === 'rgb'));
  const tmp = new THREE.Color();
  // Intensität: zwischen dem 2. und 98. Prozent strecken, sonst ist fast alles dunkel
  /* Intensität per Histogrammausgleich: Jeder Wert wird zu seinem Rang unter allen
   * Punkten (0…1). Die Werte ballen sich unten, wenige helle Dächer und Markierungen
   * zogen die lineare Streckung (2.–98. Prozent) nach oben — fast alles war dunkel
   * (so bemängelt, 04.11.2026). Tabelle über alle Werte bis iMax (höchstens 65 536). */
  const iRang = new Float32Array((d.iMax || 0) + 1);
  {
    const zaehl = new Uint32Array(iRang.length);
    for (let i = 0; i < n; i++) zaehl[d.staerke[i]]++;
    let summe = 0;
    for (let w = 0; w < zaehl.length; w++) { iRang[w] = (summe + zaehl[w] / 2) / (n || 1); summe += zaehl[w]; }
  }
  const zSort = Float32Array.from({ length: Math.min(n, 200000) }, (_, i) => d.xyz[3 * Math.floor(i * n / Math.min(n, 200000)) + 2]).sort();
  const zLo = zSort[Math.floor(zSort.length * 0.01)] || 0, zHi = zSort[Math.floor(zSort.length * 0.99)] || hoch;
  const rampe = RAMPE.map(f => new THREE.Color(f));
  const NEIG = [new THREE.Color(0.35, 0.68, 0.38), new THREE.Color(0.95, 0.85, 0.3), new THREE.Color(0.86, 0.2, 0.15)];
  const klassenFarben = new Map(d.klassen.map(([k]) => [k, new THREE.Color(klasseFarbe(k))]));

  /* ---------- Geländemodell (Darstellung „Gelände“) ----------
   * Siehe GEL_VS. Nur, wenn der Worker ein Bodenraster mitgeschickt hat (Topovo, nicht der PW-Viewer). */
  const G = d.gitter || null;
  let gelaende = null, darstellung = 'punkte';
  if (G) {
    const N = G.nx * G.ny, hd = new Float32Array(N * 2);
    for (let c = 0; c < N; c++) { hd[2 * c] = G.art[c] === 2 ? 0 : G.z[c]; hd[2 * c + 1] = G.art[c]; }
    const hTex = new THREE.DataTexture(hd, G.nx, G.ny, THREE.RGFormat, THREE.FloatType);
    hTex.needsUpdate = true;
    // Eine Kachel aus GEL_P × GEL_P Zellen, je Stück des Rasters einmal gezeichnet
    const P = GEL_P, ecken = new Float32Array((P + 1) * (P + 1) * 3), idx = new Uint16Array(P * P * 6);
    for (let y = 0, k = 0; y <= P; y++) for (let x = 0; x <= P; x++, k += 3) { ecken[k] = x; ecken[k + 1] = y; }
    for (let y = 0, k = 0; y < P; y++) for (let x = 0; x < P; x++, k += 6) {
      const a = y * (P + 1) + x;
      idx.set([a, a + 1, a + P + 2, a, a + P + 2, a + P + 1], k);
    }
    const sx = Math.ceil((G.nx - 1) / P), sy = Math.ceil((G.ny - 1) / P), st = new Float32Array(sx * sy * 2);
    for (let y = 0, k = 0; y < sy; y++) for (let x = 0; x < sx; x++, k += 2) { st[k] = x; st[k + 1] = y; }
    const gg = new THREE.InstancedBufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(ecken, 3));
    gg.setIndex(new THREE.BufferAttribute(idx, 1));
    gg.setAttribute('stueck', new THREE.InstancedBufferAttribute(st, 2));
    gg.instanceCount = sx * sy;
    const rd = new Uint8Array(RAMPE.length * 4);
    RAMPE.forEach((f, i) => { const c = new THREE.Color(f); rd.set([c.r * 255, c.g * 255, c.b * 255, 255], i * 4); });
    const rampeTex = new THREE.DataTexture(rd, RAMPE.length, 1);
    rampeTex.magFilter = rampeTex.minFilter = THREE.LinearFilter;
    rampeTex.needsUpdate = true;
    const gm = new THREE.ShaderMaterial({
      vertexShader: GEL_VS, fragmentShader: GEL_FS,
      uniforms: { H: { value: hTex }, n: { value: [G.nx, G.ny] }, zelle: { value: G.zelle }, ueber: { value: 1 }, zurueck: { value: 0 },
        ursprung: { value: new THREE.Vector2(G.x0, G.y0) }, modus: { value: 0 }, lichtRichtung: material.uniforms.lichtRichtung,
        licht: material.uniforms.licht, grundFarbe: { value: new THREE.Color(0.82, 0.82, 0.82) },
        neig0: { value: NEIG[0] }, neig1: { value: NEIG[1] }, neig2: { value: NEIG[2] },
        zLo: { value: zLo }, zHi: { value: zHi }, seite: { value: info.seite }, rampe: { value: rampeTex }, bild: { value: null },
        boxModus: material.uniforms.boxModus, boxMitte: material.uniforms.boxMitte, boxHalb: material.uniforms.boxHalb, boxRot: material.uniforms.boxRot,
        katTex: material.uniforms.katTex, katAn: material.uniforms.katAn, katSeite: material.uniforms.katSeite, katFarbe: material.uniforms.katFarbe }
    });
    gelaende = new THREE.Mesh(gg, gm);
    gelaende.frustumCulled = false;
    gelaende.visible = false;
    szene.add(gelaende);
  }
  /** Höhe des Rasters an (x, y), bilinear zwischen den Zellmitten; NaN außerhalb. */
  function gelaendeHoehe(x, y) {
    const fx = (x - G.x0) / G.zelle - 0.5, fy = (y - G.y0) / G.zelle - 0.5;
    if (fx < -0.5 || fy < -0.5 || fx > G.nx - 0.5 || fy > G.ny - 0.5) return NaN;
    const x0 = Math.max(0, Math.min(G.nx - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(G.ny - 2, Math.floor(fy)));
    const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0)), c = y0 * G.nx + x0;
    if (G.art[c] === 2 || G.art[c + 1] === 2 || G.art[c + G.nx] === 2 || G.art[c + G.nx + 1] === 2) return NaN;
    return (G.z[c] * (1 - tx) + G.z[c + 1] * tx) * (1 - ty) + (G.z[c + G.nx] * (1 - tx) + G.z[c + G.nx + 1] * tx) * ty;
  }
  /** Farbe der Fläche nach der Färbung der Punkte. */
  let gelBildTex = null;
  function gelFaerben() {
    if (!gelaende) return;
    const u = gelaende.material.uniforms;
    if (faerbung === 'luftbild' && luftbildFlaeche) {
      if (!gelBildTex || gelBildTex.image !== luftbildFlaeche) {
        if (gelBildTex) gelBildTex.dispose();
        gelBildTex = new THREE.CanvasTexture(luftbildFlaeche);
        gelBildTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      }
      u.bild.value = gelBildTex;
      u.modus.value = 2;
    } else if (faerbung === 'hoehe') u.modus.value = 1;
    else if (faerbung === 'klasse') { u.modus.value = 3; u.grundFarbe.value.copy(klassenFarben.get(2) || new THREE.Color(klasseFarbe(2))); }
    else if (faerbung === 'neigung') u.modus.value = 4;
    else { u.modus.value = 0; const w = faerbung === 'weiss' ? 0.94 : 0.82; u.grundFarbe.value.setRGB(w, w, w); }
    neu = true;
  }

  function faerben() {
    for (let i = 0; i < n; i++) {
      let c;
      if (faerbung === 'luftbild' || faerbung === 'rgb') {
        // Unverändert durchgereicht: Bild und Punktfarben sind schon sRGB, die Shader rechnen nicht um
        const q = faerbung === 'rgb' ? d.rgb : luftbild;
        farben[3 * i] = q[3 * i] / 255; farben[3 * i + 1] = q[3 * i + 1] / 255; farben[3 * i + 2] = q[3 * i + 2] / 255;
        continue;
      }
      if (faerbung === 'klasse') c = klassenFarben.get(d.klasse[i]);
      else if (faerbung === 'hoehe') {
        const t = Math.min(1, Math.max(0, (d.xyz[3 * i + 2] - zLo) / (zHi - zLo || 1))) * (rampe.length - 1);
        const j = Math.min(rampe.length - 2, Math.floor(t));
        c = tmp.copy(rampe[j]).lerp(rampe[j + 1], t - j);
      } else if (faerbung === 'neigung') {
        // Neigung der Normalen: 0° grün, 20° gelb, 45° und steiler rot
        const a = geo.attributes.normale.array, nx = a[3 * i], ny = a[3 * i + 1], nz = a[3 * i + 2];
        const grad = Math.acos(Math.min(1, Math.abs(nz) / (Math.hypot(nx, ny, nz) || 1))) * 180 / Math.PI;
        const t = Math.min(1, grad / 45);
        c = t < 0.5 ? tmp.copy(NEIG[0]).lerp(NEIG[1], t * 2) : tmp.copy(NEIG[1]).lerp(NEIG[2], t * 2 - 1);
      } else if (faerbung === 'weiss') {
        c = tmp.setRGB(0.94, 0.94, 0.94);
      } else if (faerbung === 'normalen') {
        /* Grau, das Licht macht die Form — wie das Schräglicht der BVV. Die
         * Richtung als Farbe (CloudCompare) war fast überall lila: Fast alles
         * zeigt nach oben, und Böschungen gingen darin unter. */
        c = tmp.setRGB(0.82, 0.82, 0.82);
      } else {
        // Etwas Grundhelligkeit, damit die dunkelsten Punkte nicht im Hintergrund verschwinden
        const g = 0.08 + 0.92 * iRang[d.staerke[i]];
        c = tmp.setRGB(g, g, g);
      }
      farben[3 * i] = c.r; farben[3 * i + 1] = c.g; farben[3 * i + 2] = c.b;
    }
    geo.attributes.farbe.needsUpdate = true;
    gelFaerben();
    const skala = $('.lz-skala');
    skala.hidden = faerbung !== 'hoehe';
    if (!skala.hidden) {
      const w = skala.querySelectorAll('span');
      w[0].textContent = zahl(zLo + d.zMin, 1);
      w[1].textContent = zahl((zLo + zHi) / 2 + d.zMin, 1);
      w[2].textContent = zahl(zHi + d.zMin, 1) + ' m';
    }
    neu = true;
  }

  /* ---------- Klassen ein/aus ---------- */
  // Als Knöpfe wie die Auflagen in Topovo: gefüllt = an, das Farbfeld davor wie bei den Parzellen
  const klassenListe = $('.lz-klassenliste');
  if (klassenListe) klassenListe.innerHTML = d.klassen.map(([k, anzahl]) => `
    <button type="button" class="seg-btn is-on lz-klasse" data-klasse="${k}" aria-pressed="true">
      <span class="lz-feld" style="background:${klasseFarbe(k)}"></span><span class="lz-name">${klasseName(k)}</span>
      <small>${anzahl.toLocaleString('de-DE')}</small></button>`).join('');
  breitSetzen();
  wurzel.querySelectorAll('[data-klasse]').forEach(b => b.addEventListener('click', () => {
    const an = !b.classList.contains('is-on');
    b.classList.toggle('is-on', an);
    b.setAttribute('aria-pressed', String(an));
    masken[Number(b.dataset.klasse) & 31] = an ? 1 : 0;
    neu = true;
  }));
  // Rauschen (NRW Klasse 18: Vögel, Wolken, Dampf) gleich aus — die Punkte hängen sonst hoch über der Wolke
  // Nicht per click(): der Handler setzt `neu`, das hier noch nicht deklariert ist (gezeichnet wird ohnehin erst später)
  if (KLASSEN === KLASSEN_NW) {
    const b = $('[data-klasse="18"]');
    if (b) { b.classList.remove('is-on'); b.setAttribute('aria-pressed', 'false'); masken[18] = 0; }
  }

  /* Kurzer Hinweis über der Fußzeile, wo beim Öffnen die Bedienung steht */
  let hinweisUhr = 0;
  function hinweis(text) {
    const t = $('.lz-tipp');
    t.textContent = text;
    t.classList.remove('weg');
    clearTimeout(hinweisUhr);
    hinweisUhr = setTimeout(() => t.classList.add('weg'), 5000);
  }
  /* Pflichtangabe oben. Am Handy (unter 1010 px) nur kurz in einer Zeile — die
   * ganze stand dort in drei Zeilen zwischen den Knöpfen (zu laut, 07.11.2026);
   * ein Tipp auf die Zeile klappt die ganze auf und wieder zu. */
  const fuss = $('.lz-fuss');
  const quellenNeu = () => {
    const was = [info.datenName || 'Laserdaten', luftbild && 'Luftbild', geb && 'Gebäude LoD2',
      baeume && baeume.amtlich && baeume.gruppe.visible && 'Bäume', kataster && kataster.gruppe.visible && (kataster.vektor ? 'Flurstücke' : 'Parzellarkarte')].filter(Boolean);
    const mitAchsen = achsen && achsen.anzahl, mitStr = strassen && strassen.gruppe.visible;
    const mitGipfel = (gipfelAufl && gipfelAufl.gruppe.visible) || zielIstGipfel;
    const osm = [mitStr && 'Straßen', mitGipfel && 'Gipfel'].filter(Boolean);
    // Wie viele Punkte zu sehen sind, immer unter der Quellenangabe (11.11.2026, so gewünscht)
    const punkte = document.createElement('span');
    punkte.className = 'lz-fuss-punkte';
    punkte.textContent = `${d.anzahl.toLocaleString('de-DE')} Punkte${d.schritt > 1 ? ` · jeder ${d.schritt}.` : ''}`;
    const lang = document.createElement('span');
    lang.className = 'lz-fuss-lang';
    lizenzTextSetzen(lang, `${was.join(', ').replace(/, ([^,]*)$/, ' und $1')}: ${info.quelle}` +
      (mitAchsen ? ' · Streckenachsen: DB InfraGO (CC BY 4.0), bearbeitet' : '') +
      (osm.length ? ` · ${osm.join(', ')}: OpenFreeMap, © OpenStreetMap (ODbL)` : ''));
    if (!info.quelleKurz) { fuss.replaceChildren(lang, punkte); return; }
    const kurz = document.createElement('span');
    kurz.className = 'lz-fuss-kurz';
    lizenzTextSetzen(kurz, (!mitAchsen ? info.quelleKurz : info.quelleKurz.includes('© BVV')
      ? info.quelleKurz.replace('© BVV', '© BVV, DB InfraGO') : `${info.quelleKurz} · © DB InfraGO (CC BY 4.0)`) +
      // Kurz, damit es am Handy in eine Zeile passt (mit „OpenStreetMap“ stand das ⓘ allein in einer zweiten);
      // die ganze Angabe kommt per Tipp. Das ⓘ hängt fest am letzten Wort.
      (osm.length ? ' · © OSM (ODbL)' : '') + '\u00a0ⓘ');
    fuss.replaceChildren(kurz, lang, punkte);
    fuss.classList.add('mit-kurz');
  };
  fuss.addEventListener('click', ev => { if (!ev.target.closest('a')) fuss.classList.toggle('offen'); });

  /* ---------- Färbung nach Luftbild ----------
   * Die Kacheln der BVV haben keine Farbe (Punktformat 1). Das DOP20 der BVV
   * im Ausschnitt geholt (app.js, laserLuftbildUrl), jeder Punkt bekommt den
   * Bildpunkt unter sich. Das DOP ist kein True-Ortho: Hauswände bekommen die
   * Farbe von Dach oder Straße, der Boden unter Bäumen die der Krone. Höchstens
   * 3000 Bildpunkte je Seite (bei 1 km also 33 cm), in Stücken zu 1500. */
  let luftbild = null, luftbildLaeuft = null;
  // Am Rechner bleibt das Luftbild als Bild stehen — als Textur fürs Geländemodell (Regen)
  let luftbildFlaeche = null;
  async function luftbildHolen() {
    const res = Math.max(0.2, info.seite / 3000), px = Math.round(info.seite / res);
    const e0 = d.mitte[0] - halb, n1 = d.mitte[1] + halb, STUECK = 1500;
    const lw = document.createElement('canvas');
    lw.width = lw.height = px;
    const g = lw.getContext('2d', { willReadFrequently: true });
    const teile = [];
    for (let y = 0; y < px; y += STUECK) for (let x = 0; x < px; x += STUECK) {
      const w = Math.min(STUECK, px - x), h = Math.min(STUECK, px - y);
      const url = info.luftbild(e0 + x * res, n1 - (y + h) * res, e0 + (x + w) * res, n1 - y * res, w, h);
      teile.push(fetch(url).then(r => {
        if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) throw new Error(`Luftbild: HTTP ${r.status}`);
        return r.blob();
      }).then(createImageBitmap).then(b => { g.drawImage(b, x, y, w, h); b.close(); }));
    }
    await Promise.all(teile);
    const pix = g.getImageData(0, 0, px, px).data;
    /* Fürs Geländemodell (Regen) behalten: am Rechner ganz, am Handy auf höchstens
     * 1536 px verkleinert (9 statt bis 36 MB) — das große Bild gleich frei */
    if (desktop.matches || px <= 1536) luftbildFlaeche = lw;
    else {
      const klein = document.createElement('canvas');
      klein.width = klein.height = 1536;
      klein.getContext('2d').drawImage(lw, 0, 0, 1536, 1536);
      lw.width = lw.height = 0;
      luftbildFlaeche = klein;
    }
    const rgb = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) {
      const sp = Math.min(px - 1, Math.max(0, Math.floor((d.xyz[3 * i] + halb) / res)));
      const ze = Math.min(px - 1, Math.max(0, Math.floor((halb - d.xyz[3 * i + 1]) / res)));
      const k = (ze * px + sp) * 4;
      rgb[3 * i] = pix[k]; rgb[3 * i + 1] = pix[k + 1]; rgb[3 * i + 2] = pix[k + 2];
    }
    return rgb;
  }
  function luftbildLaden(knopf) {
    if (!luftbildLaeuft) luftbildLaeuft = (async () => {
      knopf.textContent = 'Luftbild …';
      try {
        luftbild = await luftbildHolen();
        quellenNeu();
        return true;
      } catch (err) {
        console.warn(err);
        hinweis('Das Luftbild ließ sich nicht laden.');
        return false;
      } finally {
        knopf.textContent = 'Luftbild';
        luftbildLaeuft = null;
      }
    })();
    return luftbildLaeuft;
  }

  /* ---------- Standort ----------
   * Lage aus dem GNSS des Geräts, die Höhe aber vom Laserboden darunter: der
   * Median der Bodenpunkte (BODEN) im Umkreis von 1 m. So schwankt der Punkt
   * nicht mit der GNSS-Höhe. Ohne Boden dort (im Haus, unter dichtem Bewuchs)
   * wird interpoliert: eine ausgeglichene Ebene durch die Bodenpunkte rundum,
   * erst wenn sie auf mindestens drei Seiten liegen — der Median im weiteren
   * Umkreis lag am Hang zu hoch oder zu tief, wenn nur eine Seite Punkte hatte.
   * Die Bodenpunkte in einem Raster zu 1 m, beim ersten Gebrauch gebaut. */
  let bodenGitter = null;
  function bodenGitterBauen() {
    const b = Math.ceil(info.seite) + 2, zelle = new Int32Array(n).fill(-1), start = new Int32Array(b * b + 1);
    for (let i = 0; i < n; i++) {
      if (!BODEN.has(d.klasse[i])) continue;
      const cx = Math.min(b - 1, Math.max(0, Math.floor(d.xyz[3 * i] + halb) + 1));
      const cy = Math.min(b - 1, Math.max(0, Math.floor(d.xyz[3 * i + 1] + halb) + 1));
      zelle[i] = cy * b + cx;
      start[zelle[i] + 1]++;
    }
    for (let k = 0; k < b * b; k++) start[k + 1] += start[k];
    const idx = new Int32Array(start[b * b]), voll = start.slice(0, b * b);
    for (let i = 0; i < n; i++) if (zelle[i] >= 0) idx[voll[zelle[i]]++] = i;
    return { b, start, idx };
  }
  /** { z, interpoliert } oder null, wenn im Umkreis von 32 m kein Boden reicht. */
  function bodenHoehe(x, y) {
    if (!bodenGitter) bodenGitter = bodenGitterBauen();
    const { b, start, idx } = bodenGitter;
    for (const r of [1, 2, 4, 8, 16, 32]) {
      const z = [], px = [], py = [];
      const x0 = Math.max(0, Math.floor(x - r + halb) + 1), x1 = Math.min(b - 1, Math.floor(x + r + halb) + 1);
      const y0 = Math.max(0, Math.floor(y - r + halb) + 1), y1 = Math.min(b - 1, Math.floor(y + r + halb) + 1);
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const k = cy * b + cx;
        for (let j = start[k]; j < start[k + 1]; j++) {
          const i = idx[j], dx = d.xyz[3 * i] - x, dy = d.xyz[3 * i + 1] - y;
          if (dx * dx + dy * dy <= r * r) { z.push(d.xyz[3 * i + 2]); px.push(dx); py.push(dy); }
        }
      }
      if (r === 1) {
        if (z.length >= 3) { z.sort((a, b) => a - b); return { z: z[z.length >> 1], interpoliert: false }; }
        continue;
      }
      const ebene = ebeneDurch(px, py, z);
      if (ebene != null) return { z: ebene, interpoliert: true };
    }
    return null;
  }
  /* Wo überhaupt Punkte liegen: Raster zu 10 m über alle Klassen. Der Ausschnitt ist ein
   * Quadrat, die geladenen Kacheln oft nicht (9 Kacheln, die kein 3 × 3 bilden, Polygon) —
   * Gebäude, Gipfel und KML-Punkte sollen nicht neben der Wolke in der Luft stehen (12.11.2026). */
  let belegt = null;
  const BELEGT_ZELLE = 10;
  function imGebiet(x, y) {
    if (Math.abs(x) > halb || Math.abs(y) > halb) return false;
    const b = Math.ceil(info.seite / BELEGT_ZELLE) + 1;
    if (!belegt) {
      belegt = new Uint8Array(b * b);
      for (let i = 0; i < n; i++) {
        const cx = Math.floor((d.xyz[3 * i] + halb) / BELEGT_ZELLE), cy = Math.floor((d.xyz[3 * i + 1] + halb) / BELEGT_ZELLE);
        if (cx >= 0 && cy >= 0 && cx < b && cy < b) belegt[cy * b + cx] = 1;
      }
    }
    const cx = Math.floor((x + halb) / BELEGT_ZELLE), cy = Math.floor((y + halb) / BELEGT_ZELLE);
    // Die Zelle selbst oder eine Nachbarin: Wasser und dunkle Dächer haben mal keine Punkte
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const qx = cx + dx, qy = cy + dy;
      if (qx >= 0 && qy >= 0 && qx < b && qy < b && belegt[qy * b + qx]) return true;
    }
    return false;
  }
  /** Höhe der ausgeglichenen Ebene z = a + b·x + c·y an der Stelle (0, 0) —
   *  nur, wenn Punkte in mindestens drei der vier Viertel rundum liegen.
   *  Begrenzt auf die Spanne der Punkte: Eine Ebene schießt sonst übers Ziel. */
  function ebeneDurch(px, py, z) {
    const m = z.length;
    if (m < 8) return null;
    const viertel = new Set();
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < m; i++) {
      const xi = px[i], yi = py[i], zi = z[i];
      viertel.add((xi >= 0 ? 1 : 0) + (yi >= 0 ? 2 : 0));
      sx += xi; sy += yi; sxx += xi * xi; syy += yi * yi; sxy += xi * yi; sz += zi; sxz += xi * zi; syz += yi * zi;
      lo = Math.min(lo, zi); hi = Math.max(hi, zi);
    }
    if (viertel.size < 3) return null;
    // Normalgleichungen nach Cramer, gelöst nur nach a
    const det = m * (sxx * syy - sxy * sxy) - sx * (sx * syy - sxy * sy) + sy * (sx * sxy - sxx * sy);
    if (Math.abs(det) < 1e-9 * m * m * m) return null;
    const a = (sz * (sxx * syy - sxy * sxy) - sx * (sxz * syy - sxy * syz) + sy * (sxz * sxy - sxx * syz)) / det;
    return Math.min(hi, Math.max(lo, a));
  }

  /* ---------- Höhenlinien ----------
   * Aus den Bodenpunkten (BODEN): je Zelle (1 m, über 400 m Seite 2 m) das
   * Mittel, Lücken (Häuser, dichter Wald) aus den Nachbarn gefüllt, dann leicht
   * geglättet und per Marching Squares zu Linien. Gezeichnet nach dem Bild der
   * Punkte, verdeckt von Hand gegen deren Tiefe wie die Gebäude (GEB_FS, 0,3 m
   * Spielraum) — sonst lägen sie halb unter den Bodenpunkten. Fünfte Linie kräftiger. */
  const linienSzene = new THREE.Scene();
  const linienMat = new THREE.ShaderMaterial({ vertexShader: GEB_VS, fragmentShader: GEB_FS, transparent: true, depthTest: false,
    uniforms: { ...gebUniforms(), kante: { value: 1 }, deckung: { value: 0.35 }, farbe: { value: new THREE.Color(1, 1, 1) } } });
  const linienHauptMat = new THREE.ShaderMaterial({ vertexShader: GEB_VS, fragmentShader: GEB_FS, transparent: true, depthTest: false,
    uniforms: { ...gebUniforms(), kante: { value: 1 }, deckung: { value: 0.75 }, farbe: { value: new THREE.Color(1, 1, 1) } } });
  let linienAbst = 0, linienGebaut = false;
  // Beschriftung (12.11.2026, so gewünscht): Höhe an den kräftigen Linien, verteilt übers Bild
  const linienAufl = { gruppe: linienSzene, schilder: [] };
  function hoehenlinienText() { return `${zahl(linienAbst || 1, linienAbst < 1 ? 1 : 0)} m`; }
  function hoehenlinienZeigen(an) {
    if (an && !linienGebaut) { linienGebaut = true; hoehenlinienBauen(); }
    linienSzene.visible = an;
    if (!an) for (const sch of linienAufl.schilder) sch.el.hidden = true;
  }
  function hoehenlinienBauen() {
    const res = info.seite > 400 ? 2 : 1, m = Math.ceil(info.seite / res) + 1;
    const summe = new Float64Array(m * m), zahlN = new Uint32Array(m * m);
    for (let i = 0; i < n; i++) {
      if (!BODEN.has(d.klasse[i])) continue;
      const cx = Math.round((d.xyz[3 * i] + halb) / res), cy = Math.round((d.xyz[3 * i + 1] + halb) / res);
      if (cx < 0 || cy < 0 || cx >= m || cy >= m) continue;
      summe[cy * m + cx] += d.xyz[3 * i + 2]; zahlN[cy * m + cx]++;
    }
    let z = new Float32Array(m * m).fill(NaN);
    for (let k = 0; k < m * m; k++) if (zahlN[k]) z[k] = summe[k] / zahlN[k];
    // Lücken: höchstens 12 Runden aus den belegten Nachbarn (reicht für rund 25 m breite Häuser/Wälder)
    for (let runde = 0; runde < 12; runde++) {
      const neuZ = z.slice();
      let offen = 0;
      for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
        if (!Number.isNaN(z[y * m + x])) continue;
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= m || yy >= m) continue;
          const v = z[yy * m + xx];
          if (!Number.isNaN(v)) { s += v; c++; }
        }
        if (c >= 3) neuZ[y * m + x] = s / c; else offen++;
      }
      z = neuZ;
      if (!offen) break;
    }
    // Zweimal 3 × 3 glätten: Rauschen der Punkte würde sonst jede Linie zittern lassen
    for (let runde = 0; runde < 2; runde++) {
      const neuZ = z.slice();
      for (let y = 1; y < m - 1; y++) for (let x = 1; x < m - 1; x++) {
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const v = z[(y + dy) * m + x + dx];
          if (!Number.isNaN(v)) { s += v; c++; }
        }
        if (!Number.isNaN(z[y * m + x])) neuZ[y * m + x] = s / c;
      }
      z = neuZ;
    }
    // Abstand nach der Spanne des Bodens: rund 20…60 Linien im Ausschnitt
    let lo = Infinity, hi = -Infinity;
    for (const v of z) if (!Number.isNaN(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (lo === Infinity) return;
    const spanne = hi - lo;
    linienAbst = spanne < 8 ? 0.25 : spanne < 15 ? 0.5 : spanne < 40 ? 1 : spanne < 100 ? 2 : spanne < 250 ? 5 : 10;
    const fein = [], haupt = [];
    const ab = d.zMin, x0 = -halb, y0 = -halb;
    const punkt = (xa, ya, za, xb, yb, zb, h, ziel) => {
      const t = (h - za) / (zb - za);
      ziel.push(x0 + (xa + (xb - xa) * t) * res, y0 + (ya + (yb - ya) * t) * res, h + 0.05);
    };
    for (let y = 0; y < m - 1; y++) for (let x = 0; x < m - 1; x++) {
      const a = z[y * m + x], b = z[y * m + x + 1], c = z[(y + 1) * m + x + 1], e = z[(y + 1) * m + x];
      if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c) || Number.isNaN(e)) continue;
      const zmin = Math.min(a, b, c, e), zmax = Math.max(a, b, c, e);
      for (let k = Math.ceil((zmin + ab) / linienAbst); k <= Math.floor((zmax + ab) / linienAbst); k++) {
        const h = k * linienAbst - ab;
        const ziel = ((k % 5) + 5) % 5 === 0 ? haupt : fein;
        // Kanten des Quadrats, auf denen die Linie liegt (Ecke genau auf h zählt oben)
        const p = [];
        const kante = (za, zb, xa, ya, xb, yb) => { if ((za < h) !== (zb < h)) p.push([xa, ya, za, xb, yb, zb]); };
        kante(a, b, x, y, x + 1, y); kante(b, c, x + 1, y, x + 1, y + 1); kante(c, e, x + 1, y + 1, x, y + 1); kante(e, a, x, y + 1, x, y);
        // Zwei oder vier Schnitte; bei vier (Sattel) nach dem Mittelwert paaren
        // Liegt die Mitte auf der Seite von a und c, trennen die Linien b und e ab (oben–rechts, unten–links), sonst a und c
        if (p.length === 4 && ((a + b + c + e) / 4 < h) !== (a < h)) p.push(p.shift());
        for (let j = 0; j + 1 < p.length; j += 2) { punkt(...p[j], h, ziel); punkt(...p[j + 1], h, ziel); }
      }
    }
    /* Je Feld eines Rasters von rund 1/7 der Seite höchstens ein Schild, an der kräftigen Linie,
     * die der Feldmitte am nächsten kommt — so verteilen sie sich, ohne sich zu stapeln. */
    const feld = info.seite / 7, beste = new Map();
    for (let j = 0; j + 5 < haupt.length; j += 6) {
      const x = (haupt[j] + haupt[j + 3]) / 2, y = (haupt[j + 1] + haupt[j + 4]) / 2;
      const fx = Math.floor((x + halb) / feld), fy = Math.floor((y + halb) / feld);
      const abst = Math.hypot(x + halb - (fx + 0.5) * feld, y + halb - (fy + 0.5) * feld);
      const k = fy * 100 + fx, b = beste.get(k);
      if (!b || abst < b.abst) beste.set(k, { abst, x, y, z: haupt[j + 2] });
    }
    /* Ausdünnen: dieselbe Höhe erst wieder nach rund einem Drittel der Seite, irgendeine andere
     * nicht näher als ein Zehntel — sonst stand „440“ siebenmal in einer Reihe. */
    const hauptAbst = linienAbst * 5, stellen = Number.isInteger(hauptAbst) ? 0 : Number.isInteger(hauptAbst * 10) ? 1 : 2;
    const gesetzt = [];
    for (const b of [...beste.values()].sort((a, c) => a.abst - c.abst)) {
      const nn = Math.round((b.z - 0.05 + ab) / hauptAbst) * hauptAbst;
      if (gesetzt.some(g => { const w = Math.hypot(g.x - b.x, g.y - b.y); return w < info.seite / 10 || (g.nn === nn && w < info.seite / 3); })) continue;
      gesetzt.push({ x: b.x, y: b.y, nn });
      linienAufl.schilder.push(schild(new THREE.Vector3(b.x, b.y, b.z), zahl(nn, stellen), 'hl', 'mitte'));
    }
    for (const [liste, mat] of [[fein, linienMat], [haupt, linienHauptMat]]) {
      if (!liste.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(liste, 3));
      linienSzene.add(new THREE.LineSegments(g, mat));
    }
  }

  // Blau wie der Standort auf der Karte (.me-dot), mit weißem Rand; immer obenauf
  const ortGruppe = new THREE.Group();
  ortGruppe.visible = false;
  const ortRandMat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false });
  const ortMat = new THREE.MeshBasicMaterial({ color: 0x2f81f7, depthTest: false });
  const ortRand = new THREE.Mesh(kugelGeoOrt(), ortRandMat), ortKern = new THREE.Mesh(ortRand.geometry, ortMat);
  ortRand.renderOrder = 10; ortKern.renderOrder = 11;
  const ortFlaecheGeo = new THREE.CircleGeometry(1, 64);
  const ortFlaecheMat = new THREE.MeshBasicMaterial({ color: 0x2f81f7, transparent: true, opacity: 0.25, depthTest: false, side: THREE.DoubleSide });
  const ortKreis = new THREE.Mesh(ortFlaecheGeo, ortFlaecheMat);
  const ortRingMat = new THREE.LineBasicMaterial({ color: 0x2f81f7, transparent: true, opacity: 0.8, depthTest: false });
  const ortRing = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
    Array.from({ length: 64 }, (_, k) => new THREE.Vector3(Math.cos(k / 32 * Math.PI), Math.sin(k / 32 * Math.PI), 0))), ortRingMat);
  ortGruppe.add(ortKreis, ortRing, ortRand, ortKern);
  function kugelGeoOrt() { return new THREE.SphereGeometry(1, 16, 12); }
  messSzene.add(ortGruppe);
  let ortWatch = null, ortStelle = null, ortErst = false, ortDraussen = null, ortSchild = null;
  function ortKnopf(an, busy) {
    const k = $('.lz-ort');
    k.classList.toggle('is-on', an);
    k.classList.toggle('busy', busy);
    k.setAttribute('aria-pressed', String(an));
  }
  function ortAus() {
    if (ortWatch != null) navigator.geolocation.clearWatch(ortWatch);
    ortWatch = null; ortStelle = null; ortDraussen = null;
    ortGruppe.visible = false;
    if (ortSchild) { ortSchild.el.remove(); ortSchild = null; }
    ortKnopf(false, false);
    neu = true;
  }
  /* Blick auf den Standort: Drehpunkt dorthin, die Kamera um dasselbe Stück
   * mit — gleitend in 0,4 s (fahrtSchritt in bild), damit man sieht, wohin es geht. */
  let fahrt = null;
  function aufOrt() {
    fahrt = { dv: welt(ortStelle).sub(steuerung.target), t0: performance.now(), weg: 0 };
    neu = true;
  }
  function fahrtSchritt() {
    if (!fahrt) return;
    const t = Math.min(1, (performance.now() - fahrt.t0) / 400), e = 1 - (1 - t) ** 3;
    const schritt = fahrt.dv.clone().multiplyScalar(e - fahrt.weg);
    fahrt.weg = e;
    steuerung.target.add(schritt);
    kamera.position.add(schritt);
    if (t >= 1) fahrt = null;
    neu = true;
  }
  /* Nachziehen wie auf der Karte: nur wenn der Standort in den Rand (15 %) der
   * freien Fläche oder aus dem Bild läuft — und nicht, solange jemand die Ansicht
   * bewegt oder in den 4 s danach, sonst kämpfte es gegen jedes Drehen. */
  let bedient = false, bedientUhr = 0;
  steuerung.addEventListener('start', () => { bedient = true; clearTimeout(bedientUhr); fahrt = null; });
  steuerung.addEventListener('end', () => { clearTimeout(bedientUhr); bedientUhr = setTimeout(() => { bedient = false; }, 4000); });
  const ortV = new THREE.Vector3();
  function ortAusDemBild() {
    ortV.copy(welt(ortStelle)).project(kamera);
    if (ortV.z > 1) return true;            // hinter der Kamera
    const w = wurzel.clientWidth, h = wurzel.clientHeight, links = freiLinks();
    const x = (ortV.x + 1) / 2 * w, y = (1 - ortV.y) / 2 * h;
    const rx = (w - links) * 0.15, ry = h * 0.15;
    return x < links + rx || x > w - rx || y < ry || y > h - ry;
  }
  function ortNeu(pos) {
    const { latitude: lat, longitude: lon, accuracy } = pos.coords;
    const [e, nn] = info.utm(lat, lon);
    const x = e - d.mitte[0], y = nn - d.mitte[1];
    ortKnopf(true, false);
    if (Math.abs(x) > halb || Math.abs(y) > halb) {
      const weg = Math.round(Math.hypot(Math.max(0, Math.abs(x) - halb), Math.max(0, Math.abs(y) - halb)));
      if (ortDraussen !== true) hinweis(`Der Standort liegt ${weg.toLocaleString('de-DE')} m außerhalb des Ausschnitts.`);
      ortDraussen = true;
      ortStelle = null;
      ortGruppe.visible = false;
      if (ortSchild) ortSchild.el.hidden = true;
      neu = true;
      return;
    }
    ortDraussen = false;
    const boden = bodenHoehe(x, y);
    const z = boden ? boden.z : zLo;      // kein Boden im Umkreis von 32 m: auf den unteren Rand der Wolke
    ortStelle = new THREE.Vector3(x, y, z);
    ortGruppe.position.copy(ortStelle);
    const genau = Math.max(1, accuracy || 0);
    ortKreis.scale.setScalar(genau); ortRing.scale.setScalar(genau);
    ortGruppe.visible = true;
    const text = `Standort ±${zahl(genau, 0)} m${boden ? ` · Boden ${nhn(z)}${boden.interpoliert ? ' (interpoliert)' : ''}` : ''}`;
    if (!ortSchild) ortSchild = schild(ortStelle, text, '', 'unten');
    else { ortSchild.p.copy(ortStelle); ortSchild.el.textContent = text; }
    ortSchild.el.hidden = false;
    if (ortErst) { ortErst = false; aufOrt(); }
    else if (!bedient && !fahrt && ortAusDemBild()) aufOrt();
    neu = true;
  }
  function ortUmschalten() {
    if (ortWatch != null) {
      // Wie der Standortknopf der Karte: steht der Standort nicht im Blick, holt ihn der Tipp her
      if (ortStelle && steuerung.target.distanceTo(welt(ortStelle)) > 3) { aufOrt(); return; }
      ortAus();
      return;
    }
    if (!navigator.geolocation || !window.isSecureContext) { hinweis('Der Standort geht nur über HTTPS.'); return; }
    ortErst = true;
    ortKnopf(true, true);
    ortWatch = navigator.geolocation.watchPosition(ortNeu, err => {
      if (!ortStelle && ortDraussen == null) { ortAus(); hinweis('Standort nicht verfügbar: ' + (err.message || 'unbekannt')); }
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 25000 });
  }
  $('.lz-ort').addEventListener('click', ortUmschalten);

  /* ---------- Gebäude (LoD2) ----------
   * Aus gebaeude.js über app.js (laserGebaeude), dort samt Vorrat auf dem
   * Gerät. Gelesen sind nur die Dachflächen: Wände entstehen unter jeder
   * Dachkante, die kein zweites Dach teilt, bis HoeheGrund hinunter (NRW: tiefster Punkt der
   * Grund- bzw. Wandflächen, gz). Gebäude
   * am Rand des Ausschnitts bleiben ganz. */
  let geb = null, gebLaeuft = false;
  const gebKnopf = $('.lz-geb');
  gebKnopf.querySelector('small').textContent = 'aus';
  /** Dächer und Wände als Dreiecke in UTM32 und NHN: ecken (x, y, z, drei je
   *  Dreieck), wand je Dreieck, kanten als Linienpaare. grundVon(b, top) gibt
   *  die Höhe des Geländes am Gebäude. Für die Ansicht und den Export (DXF). */
  function gebaeudeDreiecke(liste, grundVon) {
    const ecken = [], wand = [], kanten = [];
    const v2 = [];
    for (const b of liste) {
      let top = -Infinity;
      for (const r of b.d) for (const h of r.h) top = Math.max(top, h);
      const gz = grundVon(b, top);
      // Dachkanten zählen: geteilte (gleiche Lage und Höhe) bekommen keine Wand
      const schluessel = (a, c) => { const s1 = a.join(','), s2 = c.join(','); return s1 < s2 ? s1 + '|' + s2 : s2 + '|' + s1; };
      const zahlK = new Map(), ringe = [];
      for (const r of b.d) {
        const p = [];
        for (let i = 0; i < r.h.length; i++) p.push([r.p[2 * i], r.p[2 * i + 1], r.h[i]]);
        if (p.length > 3 && p[0].join() === p[p.length - 1].join()) p.pop();
        if (p.length < 3) continue;
        ringe.push(p);
        for (let i = 0; i < p.length; i++) { const k = schluessel(p[i], p[(i + 1) % p.length]); zahlK.set(k, (zahlK.get(k) || 0) + 1); }
      }
      for (const p of ringe) {
        // In Dreiecke: in die Ebene gelegt, in der das Dach am größten erscheint (Newell)
        let nx = 0, ny = 0, nz = 0;
        for (let i = 0; i < p.length; i++) {
          const a = p[i], c = p[(i + 1) % p.length];
          nx += (a[1] - c[1]) * (a[2] + c[2]); ny += (a[2] - c[2]) * (a[0] + c[0]); nz += (a[0] - c[0]) * (a[1] + c[1]);
        }
        const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
        const [u, w] = az >= ax && az >= ay ? [0, 1] : ax >= ay ? [1, 2] : [0, 2];
        v2.length = 0;
        for (const q of p) v2.push(new THREE.Vector2(q[u] - p[0][u], q[w] - p[0][w]));
        for (const t of THREE.ShapeUtils.triangulateShape(v2, [])) { for (const k of t) ecken.push(...p[k]); wand.push(0); }
        for (let i = 0; i < p.length; i++) {
          const a = p[i], c = p[(i + 1) % p.length];
          const k = schluessel(a, c);
          if (zahlK.get(k) > 0) { kanten.push(...a, ...c); }
          if (zahlK.get(k) === 1) {
            const a0 = [a[0], a[1], gz], c0 = [c[0], c[1], gz];
            ecken.push(...a, ...c, ...c0, ...a, ...c0, ...a0);
            wand.push(1, 1);
            kanten.push(...a, ...a0);
          }
          zahlK.set(k, -1);        // jede Kante nur einmal zeichnen
        }
      }
    }
    return { ecken, wand, kanten };
  }
  /** Höhe des Geländes am Gebäude: aus dem LoD2, sonst vom Laserboden (nur im Ausschnitt). */
  function grundVon(b, top) {
    const grund = b.gr ?? b.gz ?? (b.h ? top - b.h : null);
    if (grund != null) return grund;
    const x = (b.bb[0] + b.bb[2]) / 2 - d.mitte[0], y = (b.bb[1] + b.bb[3]) / 2 - d.mitte[1];
    const bh = Math.abs(x) <= halb && Math.abs(y) <= halb ? bodenHoehe(x, y) : null;
    return bh ? bh.z + d.zMin : top - 3;
  }
  function gebaeudeBauen(liste) {
    const { ecken, wand, kanten } = gebaeudeDreiecke(liste, grundVon);
    const ox = d.mitte[0], oy = d.mitte[1], oz = d.zMin;
    const relativ = a => { const f = new Float32Array(a.length); for (let i = 0; i < a.length; i += 3) { f[i] = a[i] - ox; f[i + 1] = a[i + 1] - oy; f[i + 2] = a[i + 2] - oz; } return f; };
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(relativ(ecken), 3));
    // Dach oder Wand je Ecke (gebaeudeDreiecke zählt je Dreieck) — für die Dächer im Luftbild
    const wandEcke = new Float32Array(wand.length * 3);
    wand.forEach((w, i) => { wandEcke[3 * i] = wandEcke[3 * i + 1] = wandEcke[3 * i + 2] = w; });
    fg.setAttribute('wand', new THREE.BufferAttribute(wandEcke, 1));
    fg.computeVertexNormals();
    const kg = new THREE.BufferGeometry();
    kg.setAttribute('position', new THREE.BufferAttribute(relativ(kanten), 3));
    const gruppe = new THREE.Group();
    gruppe.add(new THREE.Mesh(fg, gebFlaecheMat), new THREE.LineSegments(kg, gebKanteMat));
    // Nah und Fern (tiefeAnpassen) auch um hinausragende Gebäude
    fg.computeBoundingSphere();
    if (fg.boundingSphere.radius > 0) kugelWolke.union(fg.boundingSphere);
    return { gruppe, anzahl: liste.length };
  }
  function gebZeigen(an) {
    gebKnopf.classList.toggle('is-on', an);
    gebKnopf.setAttribute('aria-pressed', String(an));
    if (geb) geb.gruppe.visible = an;
    $('.lz-geb-dach').hidden = !an;
    gebKnopf.querySelector('small').textContent = !an ? 'aus' : `${geb.anzahl.toLocaleString('de-DE')} Gebäude`;
    neu = true;
  }
  /* Dächer im Luftbild: dasselbe DOP20 wie die Färbung der Punkte (luftbildFlaeche),
   * als Textur senkrecht von oben. Das DOP ist kein True-Ortho — hohe Dächer sind
   * etwas zur Seite versetzt, am Rand sieht man dann Hof oder Nachbardach. */
  let dachBild = false, dachTextur = null;
  /* Aussehen der Gebäude (19.11.2026 als Wahl, vorher versteckt im Preset „Modell“):
   * Glas = grau, halb durchsichtig; Weiß = deckend wie ein Architekturmodell; Luftbild = Dächer im DOP20. */
  let gebArt = 'glas';
  async function dachSetzen(art) {
    if (art === 'grau') art = 'glas';            // gemerkt vor dem 19.11.2026
    const knoepfe = wurzel.querySelectorAll('[data-dach]');
    if (art === 'luftbild' && !luftbildFlaeche) {
      const b = $('[data-dach="luftbild"]');
      if (luftbild && !luftbildLaeuft) luftbild = null;       // schon geholt, aber ohne Bild
      const ok = await luftbildLaden(b);
      b.textContent = 'Luftbild';
      if (!ok || !luftbildFlaeche || !laeuft) return;
    }
    gebArt = art;
    const weiss = art === 'weiss';
    // Mit Luftbild-Dach deckende Wände in hellem Putzton statt Glas (30.11.2026, Realismus)
    gebFlaecheMat.uniforms.farbe.value.setRGB(...(weiss ? [0.95, 0.95, 0.94] : art === 'luftbild' ? [0.84, 0.82, 0.78] : [0.86, 0.88, 0.92]));
    gebFlaecheMat.uniforms.deckung.value = weiss || art === 'luftbild' ? 1 : 0.5;
    gebKanteMat.uniforms.deckung.value = weiss ? 0.35 : 0.9;
    dachBild = art === 'luftbild';
    knoepfe.forEach(x => x.classList.toggle('is-on', x.dataset.dach === art));
    if (dachBild && !dachTextur) {
      dachTextur = new THREE.CanvasTexture(luftbildFlaeche);
      dachTextur.generateMipmaps = true;
      dachTextur.minFilter = THREE.LinearMipmapLinearFilter;
      dachTextur.anisotropy = renderer.capabilities.getMaxAnisotropy();
    }
    gebFlaecheMat.defines = dachBild ? { DACHBILD: '' } : {};
    gebFlaecheMat.uniforms.bild = { value: dachTextur };
    gebFlaecheMat.needsUpdate = true;
    neu = true;
  }
  wurzel.querySelectorAll('[data-dach]').forEach(b => b.addEventListener('click', () => dachSetzen(b.dataset.dach)));

  /* LoD2 des Ausschnitts, einmal geholt — für die Auflage und als Hindernis beim Regen */
  let lod2Roh = null;
  function lod2Holen() {
    if (!lod2Roh) lod2Roh = info.gebaeude(d.mitte[0] - halb, d.mitte[1] - halb, d.mitte[0] + halb, d.mitte[1] + halb)
      .catch(err => { lod2Roh = null; throw err; });
    return lod2Roh;
  }
  gebKnopf.addEventListener('click', async () => {
    if (geb) { gebZeigen(!geb.gruppe.visible); return; }
    if (gebLaeuft) return;
    gebLaeuft = true;
    gebKnopf.classList.add('laedt');
    gebKnopf.querySelector('small').textContent = 'lädt …';
    try {
      const roh = await lod2Holen();
      if (!laeuft) return;
      // Nur Gebäude mit der Mitte dort, wo Punkte geladen sind (imGebiet) — nicht im ganzen Quadrat
      /* Mit Umriss: jedes Gebäude, das hineinragt (Mitte oder eine Ecke der Hülle drin) — der Shader
       * schneidet es am Umriss ab (18.11.2026 gewünscht). Sonst nach der Mitte, wo Punkte liegen. */
      const liste = umrissLokal
        ? roh.filter(b => [[0, 1], [2, 1], [2, 3], [0, 3]].some(([i, j]) => imUmriss(b.bb[i] - d.mitte[0], b.bb[j] - d.mitte[1]))
          || imUmriss((b.bb[0] + b.bb[2]) / 2 - d.mitte[0], (b.bb[1] + b.bb[3]) / 2 - d.mitte[1]))
        : roh.filter(b => imGebiet((b.bb[0] + b.bb[2]) / 2 - d.mitte[0], (b.bb[1] + b.bb[3]) / 2 - d.mitte[1]));
      geb = gebaeudeBauen(liste);
      gebSzene.add(geb.gruppe);
      quellenNeu();
      gebZeigen(true);
      if (!liste.length) hinweis('Im Ausschnitt steht kein Gebäude des LoD2.');
    } catch (err) {
      console.warn(err);
      gebKnopf.querySelector('small').textContent = 'aus';
      hinweis('Die Gebäude ließen sich nicht laden.');
    } finally {
      gebLaeuft = false;
      gebKnopf.classList.remove('laedt');
    }
  });

  /* ---------- Bäume ----------
   * Einzelbäume aus den Laserpunkten (18.11.2026, nach dem Video zu STEP Topo): Höhe über dem
   * Boden je Zelle (Kronenmodell), geglättet; Spitzen sind die höchsten Zellen in einem Fenster,
   * das mit der Baumhöhe wächst. Die Krone reicht in acht Richtungen, bis das Modell unter 40 %
   * der Höhe fällt oder wieder ansteigt (nächster Baum). Gezeichnet als Ellipsoid auf einem Stamm,
   * alles in einer Geometrie mit dem Shader der Gebäude (verdeckt von Punkten und Gelände).
   * Mit amtlichen Bäumen (30.11.2026, info.baumpunkte, nur Bayern): außerhalb des Waldes stehen nur
   * noch die Einzelbäume des LDBV (Lage und Höhe von dort, Krone aus dem Kronenmodell) — die Erkennung
   * fand dort viel zu viele. Im Wald (Waldflächen derselben Karte) erkennt sie weiter selbst, denn
   * dort führt das LDBV keine Einzelbäume. */
  let baeume = null, baeumeLaden = false;
  const baumKnopf = $('.lz-baeume');
  const baumMat = new THREE.ShaderMaterial({ vertexShader: GEB_VS, fragmentShader: GEB_FS, depthWrite: true, side: THREE.DoubleSide,
    uniforms: { ...gebUniforms(), kante: { value: 0 }, deckung: { value: 1 }, farbe: { value: shaderFarbe(BAUM_FARBE) } } });
  const stammMat = new THREE.ShaderMaterial({ vertexShader: GEB_VS, fragmentShader: GEB_FS, depthWrite: true, side: THREE.DoubleSide,
    uniforms: { ...gebUniforms(), kante: { value: 0 }, deckung: { value: 1 }, farbe: { value: shaderFarbe(STAMM_FARBE) } } });
  function baeumeFinden(amtlich = null) {
    // Boden je 2-m-Zelle (Mittel), Lücken unter dichtem Bewuchs von den Nachbarn gefüllt
    const GZ = 2, gb = Math.ceil(info.seite / GZ) + 1, gs = new Float32Array(gb * gb), gn = new Uint16Array(gb * gb);
    const zellAus = (v, z, b) => Math.min(b - 1, Math.max(0, Math.floor((v + halb) / z)));
    for (let i = 0; i < n; i++) {
      if (!BODEN.has(d.klasse[i])) continue;
      const c = zellAus(d.xyz[3 * i + 1], GZ, gb) * gb + zellAus(d.xyz[3 * i], GZ, gb);
      gs[c] += d.xyz[3 * i + 2]; gn[c]++;
    }
    const boden = new Float32Array(gb * gb).fill(NaN);
    for (let c = 0; c < gb * gb; c++) if (gn[c]) boden[c] = gs[c] / gn[c];
    for (let runde = 0, offen = true; offen && runde < 60; runde++) {
      offen = false;
      const neuB = boden.slice();
      for (let y = 0; y < gb; y++) for (let x = 0; x < gb; x++) {
        const c = y * gb + x;
        if (boden[c] === boden[c]) continue;
        let s = 0, a = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const qx = x + dx, qy = y + dy;
          if (qx < 0 || qy < 0 || qx >= gb || qy >= gb) continue;
          const v = boden[qy * gb + qx];
          if (v === v) { s += v; a++; }
        }
        if (a) neuB[c] = s / a; else offen = true;
      }
      boden.set(neuB);
    }
    const bodenAn = (x, y) => boden[zellAus(y, GZ, gb) * gb + zellAus(x, GZ, gb)];
    // Kronenmodell: höchste Vegetation über dem Boden je Zelle, bei ausgedünnten Wolken gröber
    const Z = Math.max(1, Math.min(3, abstandPunkte * 1.6)), b = Math.ceil(info.seite / Z) + 1;
    const chm = new Float32Array(b * b);
    /* Wo Gebäudepunkte liegen (mit einer Zelle Rand), wächst kein Baum: „Objekte, Bewuchs“ enthält
     * auch Gauben, Kamine und Dachaufbauten — in der Altstadt standen sonst Bäume auf den Dächern. */
    const haus = new Uint8Array(b * b);
    for (let i = 0; i < n; i++) {
      if (d.klasse[i] !== 6) continue;
      const cx = zellAus(d.xyz[3 * i], Z, b), cy = zellAus(d.xyz[3 * i + 1], Z, b);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = cx + dx, qy = cy + dy;
        if (qx >= 0 && qy >= 0 && qx < b && qy < b) haus[qy * b + qx] = 1;
      }
    }
    // Waldmaske im Raster des Kronenmodells (Zeilenfüllung, gerade/ungerade über alle Umringe)
    let wald = null;
    if (amtlich) {
      wald = new Uint8Array(b * b);
      const ringe = amtlich.wald.map(r => r.map(([e, nn]) => [(e - d.mitte[0] + halb) / Z, (nn - d.mitte[1] + halb) / Z]));
      for (let y = 0; y < b; y++) {
        const yy = y + 0.5, xs = [];
        for (const r of ringe) for (let k = 0; k + 1 < r.length; k++) {
          const [ax, ay] = r[k], [bx, by] = r[k + 1];
          if ((ay <= yy) !== (by <= yy)) xs.push(ax + (yy - ay) / (by - ay) * (bx - ax));
        }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const xa = Math.max(0, Math.ceil(xs[k] - 0.5)), xb = Math.min(b - 1, Math.floor(xs[k + 1] - 0.5));
          for (let x = xa; x <= xb; x++) wald[y * b + x] = 1;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      if (!BAUM_KLASSEN.has(d.klasse[i])) continue;
      const x = d.xyz[3 * i], y = d.xyz[3 * i + 1], g = bodenAn(x, y);
      if (g !== g) continue;
      const h = d.xyz[3 * i + 2] - g, c = zellAus(y, Z, b) * b + zellAus(x, Z, b);
      if (!haus[c] && h > chm[c]) chm[c] = h;
    }
    /* Durchdringung (18.11.2026, Abgleich mit den Einzelbäumen des LDBV): Anteil der Bewuchspunkte je Zelle,
     * die mehr als 1,5 m unter dem Zellmaximum liegen. In einer Krone dringt der Laser ein, auf einer
     * Brückenrampe oder einem Dach nicht (dort 0–0,1, bei Bäumen fast immer über 0,3). */
    const alle = new Uint32Array(b * b), tief = new Uint32Array(b * b);
    for (let i = 0; i < n; i++) {
      if (!BAUM_KLASSEN.has(d.klasse[i])) continue;
      const x = d.xyz[3 * i], y = d.xyz[3 * i + 1], g = bodenAn(x, y);
      if (g !== g) continue;
      const c = zellAus(y, Z, b) * b + zellAus(x, Z, b);
      if (haus[c]) continue;
      alle[c]++;
      if (d.xyz[3 * i + 2] - g < chm[c] - 1.5) tief[c]++;
    }
    /* Glätten (3 × 3, Mitte vierfach), zweimal, damit eine Krone nicht in viele Spitzen zerfällt —
     * einmal ließ gegen die LDBV-Bäume noch viele Kronen doppelt (Neustadt/Aisch 312 → 145 doppelt) */
    const glaetten = q => {
      const z = new Float32Array(b * b);
      for (let y = 1; y < b - 1; y++) for (let x = 1; x < b - 1; x++) {
        const c = y * b + x;
        if (!chm[c]) continue;
        z[c] = (4 * q[c] + 2 * (q[c - 1] + q[c + 1] + q[c - b] + q[c + b])
          + q[c - b - 1] + q[c - b + 1] + q[c + b - 1] + q[c + b + 1]) / 16;
      }
      return z;
    };
    const gl = glaetten(glaetten(chm));
    const liste = [];
    const RICHTUNG = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    // Kronenradius: in acht Richtungen, bis das Modell unter 40 % fällt oder wieder ansteigt
    const kronenRadius = (x, y, h) => {
      let summe = 0;
      for (const [rx, ry] of RICHTUNG) {
        const schritt = Math.hypot(rx, ry) * Z;
        let k = 1, vorher = h;
        for (; k * schritt < 12; k++) {
          const qx = x + rx * k, qy = y + ry * k;
          if (qx < 0 || qy < 0 || qx >= b || qy >= b) break;
          const v = gl[qy * b + qx];
          if (v < h * 0.4 || v > vorher + 0.4) break;
          vorher = v;
        }
        summe += (k - 0.5) * schritt;
      }
      return Math.min(12, Math.max(1, summe / RICHTUNG.length));
    };
    if (amtlich) {
      for (const t of amtlich.baeume) {
        const px = t.e - d.mitte[0], py = t.n - d.mitte[1];
        if (!imGebiet(px, py)) continue;
        const x = zellAus(px, Z, b), y = zellAus(py, Z, b);
        if (wald[y * b + x]) continue;                       // im Wald gilt die Erkennung
        // Höchste Stelle des Kronenmodells bis 2 m um den Punkt: dort sitzt die Krone
        const w = Math.max(1, Math.round(2 / Z));
        let bx = x, by = y, bh = -1;
        for (let dy = -w; dy <= w; dy++) for (let dx = -w; dx <= w; dx++) {
          const qx = x + dx, qy = y + dy;
          if (qx < 0 || qy < 0 || qx >= b || qy >= b) continue;
          if (gl[qy * b + qx] > bh) { bh = gl[qy * b + qx]; bx = qx; by = qy; }
        }
        const hc = chm[by * b + bx];
        // Steht dort im Laser nichts Hohes mehr (gefällt), bleibt der Baum weg
        if (!(hc > 2.5) && !(bh > 2.5)) continue;
        const h = Math.max(hc || 0, bh);
        liste.push({ x: px, y: py, z: bodenAn(px, py), h, r: kronenRadius(bx, by, bh > 0 ? bh : h) });
      }
    }
    for (let y = 2; y < b - 2; y++) for (let x = 2; x < b - 2; x++) {
      const c = y * b + x, h = gl[c];
      if (h < 3 || (wald && !wald[c])) continue;
      const w = Math.max(1, Math.round(Math.min(4.5, 1.2 + 0.09 * h) / Z));
      let spitze = true, voll = 0, felder = 0;
      for (let dy = -w; dy <= w && spitze; dy++) for (let dx = -w; dx <= w; dx++) {
        if (dx * dx + dy * dy > w * w) continue;
        const qx = x + dx, qy = y + dy;
        if (qx < 0 || qy < 0 || qx >= b || qy >= b) continue;
        const v = gl[qy * b + qx];
        felder++; if (chm[qy * b + qx] > 0) voll++;
        // Gleich hoch: nur die erste (unten links) gilt
        if (v > h || (v === h && (dy < 0 || (dy === 0 && dx < 0)))) { spitze = false; break; }
      }
      // Leitungen, Masten, einzelne Ausreißer: um die Spitze zu wenig Bewuchs
      if (!spitze || voll < felder * 0.45) continue;
      // Kaum Punkte unter der Oberfläche (3 × 3 um die Spitze): Brücke, Dach, Mauer — kein Baum
      let pa = 0, pt = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { pa += alle[c + dy * b + dx]; pt += tief[c + dy * b + dx]; }
      if (pt < pa * 0.15) continue;
      const r = kronenRadius(x, y, h);
      const px = -halb + (x + 0.5) * Z, py = -halb + (y + 0.5) * Z;
      if (!imGebiet(px, py)) continue;
      liste.push({ x: px, y: py, z: bodenAn(px, py), h: chm[c] || h, r });
    }
    return liste;
  }
  // Grundformen: Ikosaeder zweimal geteilt für die Krone, sechseckiger Stamm
  const KRONE = (() => {
    const g = new THREE.IcosahedronGeometry(1, 2).toNonIndexed();
    return g.attributes.position.array;
  })();
  function baeumeBauen(liste) {
    // Kronen und Stämme getrennt, je eigene Farbe
    const STAMM = 6, nKrone = KRONE.length / 3, nStamm = STAMM * 6;
    const pos = new Float32Array(liste.length * nKrone * 3), nor = new Float32Array(pos.length);
    const sPos = new Float32Array(liste.length * nStamm * 3), sNor = new Float32Array(sPos.length);
    let o = 0, so = 0;
    const setz = (x, y, z, nx, ny, nz) => { pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz; o += 3; };
    const setzS = (x, y, z, nx, ny, nz) => { sPos[so] = x; sPos[so + 1] = y; sPos[so + 2] = z; sNor[so] = nx; sNor[so + 1] = ny; sNor[so + 2] = nz; so += 3; };
    for (const t of liste) {
      const ansatz = t.h * (t.h < 6 ? 0.2 : 0.32), rz = (t.h - ansatz) / 2, mz = t.z + ansatz + rz;
      for (let k = 0; k < KRONE.length; k += 3) {
        const ux = KRONE[k], uy = KRONE[k + 1], uz = KRONE[k + 2];
        const nx = ux / t.r, ny = uy / t.r, nz = uz / rz, l = Math.hypot(nx, ny, nz) || 1;
        setz(t.x + ux * t.r, t.y + uy * t.r, mz + uz * rz, nx / l, ny / l, nz / l);
      }
      const sr = Math.min(0.45, Math.max(0.12, t.r * 0.08)), oben = t.z + ansatz + rz * 0.3;
      for (let k = 0; k < STAMM; k++) {
        const w0 = k / STAMM * 2 * Math.PI, w1 = (k + 1) / STAMM * 2 * Math.PI;
        const a = [Math.cos(w0), Math.sin(w0)], c = [Math.cos(w1), Math.sin(w1)];
        for (const [q, zz] of [[a, t.z - 0.3], [c, t.z - 0.3], [c, oben], [a, t.z - 0.3], [c, oben], [a, oben]]) setzS(t.x + q[0] * sr, t.y + q[1] * sr, zz, q[0], q[1], 0);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.computeBoundingSphere();
    if (g.boundingSphere.radius > 0) kugelWolke.union(g.boundingSphere);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    sg.setAttribute('normal', new THREE.BufferAttribute(sNor, 3));
    const gruppe = new THREE.Group();
    gruppe.add(new THREE.Mesh(g, baumMat), new THREE.Mesh(sg, stammMat));
    gebSzene.add(gruppe);
    return { gruppe, anzahl: liste.length };
  }
  let baeumeWunsch = false;           // während die amtlichen Bäume laden, kann der Schalter wieder aus gehen
  async function baeumeZeigen(an) {
    baeumeWunsch = an;
    if (an && !baeume) {
      if (baeumeLaden) return;
      let amtlich = null;
      if (info.baumpunkte) {
        baeumeLaden = true;
        baumKnopf.classList.add('laedt');
        baumKnopf.querySelector('small').textContent = 'lädt …';
        try { amtlich = await info.baumpunkte(d.mitte[0] - halb, d.mitte[1] - halb, d.mitte[0] + halb, d.mitte[1] + halb); }
        catch (err) { console.warn(err); hinweis('Die amtlichen Bäume ließen sich nicht laden — alle Bäume sind erkannt.'); }
        finally { baeumeLaden = false; baumKnopf.classList.remove('laedt'); }
        if (!laeuft || baeume) return;
      }
      const t0 = performance.now(), liste = baeumeFinden(amtlich);
      baeume = baeumeBauen(liste);
      baeume.amtlich = !!amtlich;
      console.info(`Bäume: ${liste.length}${amtlich ? ` (${amtlich.baeume.length} amtlich im Rechteck, ${amtlich.wald.length} Waldflächen)` : ''} in ${Math.round(performance.now() - t0)} ms`);
      if (!liste.length) hinweis('Im Ausschnitt ließ sich kein Baum erkennen.');
      an = baeumeWunsch;
    }
    if (baeume) baeume.gruppe.visible = an;
    quellenNeu();
    baumKnopf.classList.toggle('is-on', an);
    baumKnopf.setAttribute('aria-pressed', String(an));
    baumKnopf.querySelector('small').textContent = an ? `${baeume.anzahl.toLocaleString('de-DE')} Bäume` : 'aus';
    neu = true;
  }
  if (baumKnopf) baumKnopf.addEventListener('click', () => baeumeZeigen(!(baeume && baeume.gruppe.visible)));

  /* ---------- Modell (Preset) ----------
   * Weißes Massenmodell wie ein Architekturmodell: Färbung „Weiß“, Gebäude „Weiß“, Bäume, dazu der
   * Sockel um den Umriss der Auswahl (beim Kreis eine runde Scheibe) — seit 19.11.2026 alles einzeln
   * in der Tafel schaltbar, das Preset stellt nur diese Schalter. */
  const SOCKEL_FARBE = new THREE.Color(0.80, 0.80, 0.80);
  const sockelMat = new THREE.ShaderMaterial({ vertexShader: GEB_VS, fragmentShader: GEB_FS, depthWrite: true, side: THREE.DoubleSide,
    uniforms: { ...gebUniforms(), kante: { value: 0 }, deckung: { value: 1 }, farbe: { value: SOCKEL_FARBE } } });
  let sockel = null;
  function sockelBauen() {
    // Umriss lokal (info.umriss in UTM32), sonst das Quadrat des Ausschnitts
    const u = umrissLokal || [[-halb, -halb], [halb, -halb], [halb, halb], [-halb, halb]];
    const cx = u.reduce((a, p) => a + p[0], 0) / u.length, cy = u.reduce((a, p) => a + p[1], 0) / u.length;
    const zelle = G ? G.zelle : 2;
    const hoeheAn = (x, y) => {
      const z = G ? gelaendeHoehe(x, y) : NaN;
      if (z === z) return z;
      const bz = bodenHoehe(x, y);
      return bz ? bz.z : NaN;
    };
    // Entlang des Umrisses alle zelle Meter, je Stelle eine halbe Zelle nach innen (dort endet die Fläche)
    const rand = [];
    for (let i = 0; i < u.length; i++) {
      const [xa, ya] = u[i], [xb, yb] = u[(i + 1) % u.length];
      const t = Math.max(1, Math.ceil(Math.hypot(xb - xa, yb - ya) / zelle));
      for (let s = 0; s < t; s++) {
        let x = xa + (xb - xa) * s / t, y = ya + (yb - ya) * s / t;
        const dx = cx - x, dy = cy - y, l = Math.hypot(dx, dy) || 1;
        x += dx / l * zelle * 0.5; y += dy / l * zelle * 0.5;
        let z = NaN;
        for (const k of [0.5, 1, 2, 4]) { z = hoeheAn(x + dx / l * zelle * k, y + dy / l * zelle * k); if (z === z) break; }
        rand.push([x, y, z]);
      }
    }
    // Lücken (kein Boden in der Nähe) mit dem Nachbarn füllen
    for (let k = 0; k < 2; k++) for (let i = 0; i < rand.length; i++) if (rand[i][2] !== rand[i][2]) {
      const a = rand[(i + rand.length - 1) % rand.length][2], c = rand[(i + 1) % rand.length][2];
      rand[i][2] = a === a ? a : c;
    }
    const ok = rand.filter(p => p[2] === p[2]);
    if (ok.length < 3) return null;
    const zs = ok.map(p => p[2]), zMinR = Math.min(...zs), zMaxR = Math.max(...zs);
    const unten = zMinR - Math.max(4, (zMaxR - zMinR) * 0.25, info.seite * 0.02);
    const pos = [], nor = [];
    for (let i = 0; i < rand.length; i++) {
      const a = rand[i], c = rand[(i + 1) % rand.length];
      if (a[2] !== a[2] || c[2] !== c[2]) continue;
      const nx = c[1] - a[1], ny = -(c[0] - a[0]), l = Math.hypot(nx, ny) || 1;
      const q = [[a[0], a[1], a[2]], [c[0], c[1], c[2]], [c[0], c[1], unten], [a[0], a[1], a[2]], [c[0], c[1], unten], [a[0], a[1], unten]];
      for (const p of q) { pos.push(...p); nor.push(nx / l, ny / l, 0); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    const m = new THREE.Mesh(g, sockelMat);
    gebSzene.add(m);
    return m;
  }
  const sockelKnopf = $('.lz-sockel');
  function sockelSetzen(an) {
    if (an && !sockel) sockel = sockelBauen();
    if (an && !sockel) { hinweis('Für einen Sockel fehlt am Rand der Boden.'); an = false; }
    if (sockel) sockel.visible = an;
    sockelKnopf.classList.toggle('is-on', an);
    sockelKnopf.setAttribute('aria-pressed', String(an));
    neu = true;
  }
  sockelKnopf.addEventListener('click', () => sockelSetzen(!(sockel && sockel.visible)));

  /* ---------- Auflagen: Streckenachsen, KML, gesuchte Stelle ----------
   * Alles kommt zweidimensional aus app.js (laserAchsen, laserKml: UTM32) und
   * wird hier auf den Laserboden gelegt (bodenHoehe), alle SCHRITT Meter ein
   * Stützpunkt, damit die Linie dem Gelände folgt statt durch Dämme und
   * Einschnitte zu schneiden. Wo im Umkreis von 32 m kein Boden ist, setzt
   * die Linie aus. Immer obenauf (ohne Tiefentest): Die Achse soll auch unter
   * Bäumen und Oberleitung zu sehen sein. */
  const auflSzene = new THREE.Scene();
  const SCHRITT = halb > 150 ? 2 : 1;
  const ANHEBEN = 0.05;               // knapp über dem Boden, sonst flimmert sie mit den Bodenpunkten
  const auflKugeln = [];              // bleiben auf dem Schirm gleich groß (bild)
  let achsen = null, kmlAufl = null, zielAufl = null, strassen = null, kataster = null, katLaedt = false;
  const achsKnopf = $('.lz-achsen'), kmlKnopf = $('.lz-kml'), strKnopf = $('.lz-strassen');

  /** Linienzug in UTM32 → Stücke auf dem Boden (Vector3, lokal), auf den Ausschnitt beschnitten.
   *  Für Achsen und Wege (30.11.2026 gewünscht) mit Ausgleich, damit sie über ausgesparte Brücken
   *  hinweglaufen statt ins Tal zu stürzen: steig = größte Steigung (sonst ungeglättet), luecke = so
   *  lange Stücke ohne Boden (Fluss unter der Brücke) werden geradlinig überbrückt, bruecke = das
   *  ganze Stück ist eine Brücke (OSM) und läuft gerade von Widerlager zu Widerlager. */
  /* Zählt, wie viele abgetastete Stellen im Ausschnitt lagen — die Meldung „keine Bodenpunkte“ stimmte
   * nicht, wenn eine Strecke nur mit ihrem Umrissrechteck den Ausschnitt streifte (03.12.2026, Dresden) */
  let aufBodenDrin = 0;
  function aufBoden(pts, { steig = Infinity, luecke = 0, bruecke = false, fahrbahn = false } = {}) {
    const stuecke = [];
    let lauf = [];
    const ab = () => { if (lauf.length > 1) stuecke.push(...ausgleichen(fahrbahn ? aufFahrbahn(lauf) : lauf, steig, luecke, bruecke)); lauf = []; };
    const setzen = (x, y) => {
      /* Am Umriss der Auswahl (Kreis, Polygon, Rechteck) enden, nicht erst am Quadrat drumherum: dort
       * füllt das Bodenraster noch ein Stück weiter, Achsen, Straßen und Flurstücke liefen über den Rand
       * der Punkte hinaus (03.12.2026 bemerkt) */
      if (Math.abs(x) > halb || Math.abs(y) > halb || (umrissLokal && !imUmriss(x, y))) { ab(); return; }
      aufBodenDrin++;
      const b = bodenHoehe(x, y);
      lauf.push({ x, y, z: b ? b.z : NaN, frei: !b || b.interpoliert });
    };
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i][0] - d.mitte[0], y = pts[i][1] - d.mitte[1];
      if (i === 0) { setzen(x, y); continue; }
      const x0 = pts[i - 1][0] - d.mitte[0], y0 = pts[i - 1][1] - d.mitte[1];
      // Kanten ganz außerhalb überspringen, ohne sie abzutasten
      if (Math.max(x0, x) < -halb || Math.min(x0, x) > halb || Math.max(y0, y) < -halb || Math.min(y0, y) > halb) { ab(); continue; }
      const teile = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0) / SCHRITT));
      for (let k = 1; k <= teile; k++) setzen(x0 + (x - x0) * k / teile, y0 + (y - y0) * k / teile);
    }
    ab();
    return stuecke;
  }
  /** Brückenfahrbahn an (x, y) aus dem Bodenraster (laser-werk.js, brueckenSuchen), sonst NaN. */
  function fahrbahnHoehe(x, y) {
    const G = d.gitter;
    if (!G || !G.deck) return NaN;
    const cx = Math.floor((x - G.x0) / G.zelle), cy = Math.floor((y - G.y0) / G.zelle);
    if (cx < 0 || cy < 0 || cx >= G.nx || cy >= G.ny) return NaN;
    // Die Zelle selbst oder eine Nachbarin: am Rand der Fahrbahn fehlen einzelne Zellen
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const qx = cx + dx, qy = cy + dy;
      if (qx < 0 || qy < 0 || qx >= G.nx || qy >= G.ny) continue;
      const v = G.deck[qy * G.nx + qx];
      if (v === v) return v;
    }
    return NaN;
  }
  /** Über Brücken (30.11.2026): Wo eine Fahrbahn erkannt ist, nimmt die Linie die Höhe, die zu ihrem
   *  bisherigen Lauf passt — die Straße auf der Brücke die Fahrbahn, die Bahn darunter den Boden.
   *  Beginnt die Linie auf der Brücke (kein gemessener Boden darunter), gilt die Fahrbahn. */
  function aufFahrbahn(lauf) {
    let vorher = NaN;
    return lauf.map(p => {
      const f = fahrbahnHoehe(p.x, p.y);
      let z = p.z;
      if (f === f) {
        if (vorher !== vorher) { if (p.frei || z !== z) z = f; }
        else if (z !== z || Math.abs(f - vorher) < Math.abs(z - vorher)) z = f;
      }
      if (z === z) vorher = z;
      return { ...p, z };
    });
  }
  /** Ein abgetasteter Lauf [{x, y, z (NaN = kein Boden)}] → Stücke aus Vector3, ausgeglichen (siehe aufBoden). */
  function ausgleichen(lauf, steig, luecke, bruecke) {
    const n = lauf.length, s = new Float64Array(n), z = Float64Array.from(lauf, p => p.z);
    for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(lauf[i].x - lauf[i - 1].x, lauf[i].y - lauf[i - 1].y);
    const gerade = (a, b) => { for (let i = a + 1; i < b; i++) z[i] = z[a] + (z[b] - z[a]) * (s[i] - s[a]) / (s[b] - s[a] || 1); };
    // Kurze Lücken ohne Boden geradlinig schließen, lange trennen
    const teile = [];
    let von = -1;
    for (let i = 0; i < n; i++) {
      if (Number.isNaN(z[i])) continue;
      if (von < 0) { von = i; continue; }
      const vorher = i - 1;
      if (Number.isNaN(z[vorher])) {
        let l = vorher;
        while (Number.isNaN(z[l])) l--;
        if (s[i] - s[l] <= luecke) gerade(l, i);
        else { teile.push([von, l]); von = i; }
      }
    }
    if (von >= 0) {
      let e = n - 1;
      while (Number.isNaN(z[e])) e--;
      teile.push([von, e]);
    }
    const raus = [];
    for (const [a, e] of teile) {
      if (e <= a) continue;
      if (bruecke) gerade(a, e);
      else if (Number.isFinite(steig)) {
        /* Hülle mit höchstens „steig“ von beiden Seiten: wo der Boden tiefer liegt (Brücke ausgespart,
         * Bach im Durchlass), läuft die Linie gerade vom letzten zum nächsten Punkt, der wieder trägt. */
        const vor = new Float64Array(e - a + 1), rueck = new Float64Array(e - a + 1);
        vor[0] = z[a];
        for (let i = a + 1; i <= e; i++) vor[i - a] = Math.max(z[i], vor[i - a - 1] - steig * (s[i] - s[i - 1]));
        rueck[e - a] = z[e];
        for (let i = e - 1; i >= a; i--) rueck[i - a] = Math.max(z[i], rueck[i - a + 1] - steig * (s[i + 1] - s[i]));
        let i = a;
        while (i <= e) {
          if (Math.min(vor[i - a], rueck[i - a]) - z[i] <= 0.3) { i++; continue; }
          let j = i;
          while (j + 1 <= e && Math.min(vor[j + 1 - a], rueck[j + 1 - a]) - z[j + 1] > 0.3) j++;
          if (i > a && j < e) gerade(i - 1, j + 1);
          else for (let k = i; k <= j; k++) z[k] = Math.min(vor[k - a], rueck[k - a]);
          i = j + 1;
        }
      }
      raus.push(lauf.slice(a, e + 1).map((p, k) => new THREE.Vector3(p.x, p.y, z[a + k] + ANHEBEN)));
    }
    return raus;
  }
  /* Größte Steigung für den Ausgleich: Bahn 6 %, Straßen nach Stufe (Haupt, Neben, Weg) */
  const ACHS_AUSGLEICH = { steig: 0.06, luecke: 150, fahrbahn: true };
  const STR_AUSGLEICH = [0.12, 0.18, 0.3].map(steig => ({ steig, luecke: 150, fahrbahn: true }));
  function auflLinie(punkte, mat) {
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(punkte), mat);
    l.renderOrder = 5;
    return l;
  }
  /** Tippen schaltet, langer Druck (500 ms) oder Rechtsklick ruft lang() — wie die Auflagen der Karte. */
  function langDruck(knopf, lang) {
    let timer = 0, war = false;
    knopf.addEventListener('pointerdown', ev => {
      war = false;
      clearTimeout(timer);
      if (ev.button === 0) timer = setTimeout(() => { war = true; lang(); }, 500);
    });
    for (const t of ['pointerup', 'pointerleave', 'pointercancel']) knopf.addEventListener(t, () => clearTimeout(timer));
    knopf.addEventListener('contextmenu', ev => { ev.preventDefault(); clearTimeout(timer); war = true; lang(); });
    // Der Klick nach einem langen Druck schaltet nicht
    knopf.addEventListener('click', ev => { if (war) { war = false; ev.stopImmediatePropagation(); } }, true);
  }
  function auflZeigen(a, knopf, an, text) {
    knopf.classList.toggle('is-on', an);
    knopf.setAttribute('aria-pressed', String(an));
    knopf.querySelector('small').textContent = an ? text : 'aus';
    if (a) {
      a.gruppe.visible = an;
      for (const sch of a.schilder) sch.el.hidden = true;     // bild zeigt die sichtbaren wieder
    }
    neu = true;
  }

  /* Streckenachsen: je Strecke eine Nummer am längsten Stück, parallele
   * Strecken im Ausschnitt alle (laserAchsen nimmt jede, die ihn berührt). */
  const achsMat = new THREE.LineBasicMaterial({ color: ACHS_FARBE, depthTest: false });
  async function achsenLaden() {
    if (!info.achsen) return;
    achsKnopf.classList.add('laedt');
    achsKnopf.querySelector('small').textContent = 'lädt …';
    let liste = [];
    try { liste = await info.achsen(d.mitte[0] - halb, d.mitte[1] - halb, d.mitte[0] + halb, d.mitte[1] + halb); }
    catch (err) { console.warn(err); }
    if (!laeuft) return;
    achsKnopf.classList.remove('laedt');
    const gruppe = new THREE.Group(), schilder = [], laengste = new Map();
    aufBodenDrin = 0;
    for (const a of liste) {
      for (const st of aufBoden(a.pts, ACHS_AUSGLEICH)) {
        gruppe.add(auflLinie(st, achsMat));
        const l = st.length;
        if (!laengste.has(a.nr) || laengste.get(a.nr).length < l) laengste.set(a.nr, st);
      }
    }
    /* Die Nummer nicht in die Mitte, da steht die gesuchte Stelle: an den
     * Punkt des Stücks, der gut halbwegs zum Rand liegt. */
    for (const [nr, st] of laengste) {
      const p = st.reduce((a, q) => Math.abs(Math.hypot(q.x, q.y) - halb * 0.6) < Math.abs(Math.hypot(a.x, a.y) - halb * 0.6) ? q : a);
      schilder.push(schild(p, `Strecke ${nr}`, 'achse'));
    }
    auflSzene.add(gruppe);
    achsen = { gruppe, schilder, anzahl: laengste.size };
    quellenNeu();
    const text = laengste.size ? `${laengste.size} ${laengste.size === 1 ? 'Strecke' : 'Strecken'}` : 'keine';
    auflZeigen(achsen, achsKnopf, gemerkt.achsen !== false, text);
    if (!laengste.size) hinweis(aufBodenDrin ? 'Unter den Streckenachsen liegen hier keine Bodenpunkte.' : 'Im Ausschnitt liegt keine Streckenachse der DB InfraGO.');
  }
  achsKnopf.addEventListener('click', () => {
    if (!achsen) return;
    const an = !achsen.gruppe.visible;
    auflZeigen(achsen, achsKnopf, an, `${achsen.anzahl} ${achsen.anzahl === 1 ? 'Strecke' : 'Strecken'}`);
  });

  /* Straßennetz: erst beim ersten Einschalten geholt. Haupt- und Nebenstraßen
   * durchgezogen, Wege gestrichelt und blasser. Namen je Straße einmal, am
   * längsten Stück; welche zu sehen sind, entscheidet je Bild strNamenSetzen
   * (keine Überdeckung, wichtige zuerst — 12.11.2026 gewünscht).
   *
   * Breite (11.11.2026 gewünscht, für Wanderwege): ganz links „Linie“ wie bisher,
   * sonst ein Band in Metern auf dem Laserboden — so liegt der Weg so breit über
   * der Wolke, wie man ihn einstellt, und bleibt beim Zoomen maßstäblich. Ein
   * Band, weil WebGL Linien nur einen Pixel breit zeichnet. */
  // Mehr als früher (40): Was sich überdeckt, blendet strNamenSetzen aus — beim Hineinzoomen kommen die übrigen
  const STR_NAMEN_MAX = 200;
  const strMats = STR_FARBEN.map((f, i) => i < 2
    ? new THREE.LineBasicMaterial({ color: f, depthTest: false, transparent: true, opacity: i ? 0.7 : 0.95 })
    : new THREE.LineDashedMaterial({ color: f, depthTest: false, transparent: true, opacity: 0.6, dashSize: 1.2, gapSize: 0.8 }));
  const strBandMats = STR_FARBEN.map((f, i) => new THREE.MeshBasicMaterial({ color: f, depthTest: false, depthWrite: false,
    transparent: true, opacity: [0.75, 0.6, 0.6][i], side: THREE.DoubleSide }));
  const strBreiteZeile = $('.lz-str-breite'), strBreiteRegler = $('.lz-str-breite-regler'), strBreiteWert = $('.lz-str-breite-wert');
  const strBreite = () => Number(strBreiteRegler.value);
  if (Number.isFinite(gemerkt.strBreite)) strBreiteRegler.value = String(gemerkt.strBreite);
  const strBreiteText = () => strBreite() ? `${zahl(strBreite(), strBreite() % 1 ? 1 : 0)} m` : 'Linie';
  strBreiteWert.textContent = strBreiteText();
  /** Band der Breite b (m) entlang des Linienzugs, auf dessen Höhe. An jedem Knick
   *  die Mittelsenkrechte, gekappt, damit spitze Kehren nicht ausfransen. */
  function band(punkte, b) {
    const n = punkte.length, pos = new Float32Array(n * 6), idx = [];
    for (let i = 0; i < n; i++) {
      const p = punkte[i], a = punkte[Math.max(0, i - 1)], c = punkte[Math.min(n - 1, i + 1)];
      let dx1 = p.x - a.x, dy1 = p.y - a.y, dx2 = c.x - p.x, dy2 = c.y - p.y;
      const l1 = Math.hypot(dx1, dy1) || 1, l2 = Math.hypot(dx2, dy2) || 1;
      dx1 /= l1; dy1 /= l1; dx2 /= l2; dy2 /= l2;
      if (i === 0) { dx1 = dx2; dy1 = dy2; }
      if (i === n - 1) { dx2 = dx1; dy2 = dy1; }
      let nx = -(dy1 + dy2), ny = dx1 + dx2;
      const ln = Math.hypot(nx, ny) || 1;
      nx /= ln; ny /= ln;
      // Gehrung: im Knick breiter, damit das Band gleich breit wirkt — höchstens doppelt
      const cos = Math.max(0.5, nx * -dy1 + ny * dx1), h = b / 2 / cos;
      pos.set([p.x + nx * h, p.y + ny * h, p.z, p.x - nx * h, p.y - ny * h, p.z], i * 6);
      if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    return g;
  }
  /** Die Linien bzw. Bänder der Straßen neu in die Gruppe legen (beim Laden und bei neuer Breite). */
  function strassenZeichnen() {
    const { gruppe, stuecke } = strassen;
    for (const o of [...gruppe.children]) { gruppe.remove(o); o.geometry.dispose(); }
    const b = strBreite();
    for (const { stufe, st } of stuecke) {
      let o;
      if (b) o = new THREE.Mesh(band(st, b), strBandMats[stufe]);
      else {
        o = auflLinie(st, strMats[stufe]);
        if (stufe === 2) o.computeLineDistances();
      }
      o.renderOrder = 4;
      gruppe.add(o);
    }
    neu = true;
  }
  strBreiteRegler.addEventListener('input', () => {
    strBreiteWert.textContent = strBreiteText();
    if (strassen) strassenZeichnen();
  });
  let strLaedt = false;
  const strText = () => 'an';
  function strZeigen(an) {
    auflZeigen(strassen, strKnopf, an, strassen.stuecke.length ? strText() : 'keine');
    strBreiteZeile.hidden = !an || !strassen.stuecke.length;
  }
  async function strassenLaden() {
    strLaedt = true;
    strKnopf.classList.add('laedt');
    strKnopf.querySelector('small').textContent = 'lädt …';
    let liste = null;
    try { liste = await info.strassen(d.mitte[0] - halb, d.mitte[1] - halb, d.mitte[0] + halb, d.mitte[1] + halb); }
    catch (err) { console.warn(err); }
    strLaedt = false;
    if (!laeuft) return;
    strKnopf.classList.remove('laedt');
    if (!liste) { strKnopf.querySelector('small').textContent = 'aus'; hinweis('Das Straßennetz ließ sich nicht laden.'); return; }
    const gruppe = new THREE.Group(), schilder = [], stuecke = [];
    aufBodenDrin = 0;
    for (const s of liste.strassen) for (const st of aufBoden(s.pts, { ...STR_AUSGLEICH[s.stufe], bruecke: !!s.bruecke })) stuecke.push({ stufe: s.stufe, st });
    /* Je Name das längste Stück und die wichtigste Stufe. Reihenfolge = Vorrang beim Entzerren
     * (strNamenSetzen): Hauptstraßen vor Nebenstraßen vor Wegen, darin die längeren zuerst. */
    const laengste = new Map();
    for (const nm of liste.namen) {
      for (const st of aufBoden(nm.pts, STR_AUSGLEICH[nm.stufe ?? 2])) {
        const da = laengste.get(nm.name);
        if (!da || da.st.length < st.length) laengste.set(nm.name, { st, stufe: Math.min(nm.stufe ?? 2, da ? da.stufe : 2) });
        else da.stufe = Math.min(da.stufe, nm.stufe ?? 2);
      }
    }
    [...laengste].sort((a, b) => a[1].stufe - b[1].stufe || b[1].st.length - a[1].st.length).slice(0, STR_NAMEN_MAX)
      .forEach(([name, { st }]) => {
        const sch = schild(st[st.length >> 1], esc(name), 'strasse');
        // Ausweichstellen entlang der Straße, falls die Mitte schon belegt ist
        sch.wahl = [0.5, 0.3, 0.7, 0.15, 0.85].map(f => st[Math.round((st.length - 1) * f)]).map(q => q.clone());
        schilder.push(sch);
      });
    auflSzene.add(gruppe);
    strassen = { gruppe, schilder, stuecke };
    strassenZeichnen();
    strZeigen(true);
    quellenNeu();
    if (!stuecke.length) hinweis(aufBodenDrin ? 'Unter den Straßen liegen hier keine Bodenpunkte.' : 'Im Ausschnitt liegt keine Straße.');
  }
  if (strKnopf) strKnopf.addEventListener('click', () => {
    if (strLaedt) return;
    if (!strassen) { strassenLaden(); return; }
    strZeigen(!strassen.gruppe.visible);
    quellenNeu();
  });

  /* Kataster (12.11.2026 gewünscht): die Parzellarkarte der BVV (info.kataster, WMS-Adresse) als Bild,
   * die schwarzen Umringe in der Parzellenfarbe der Karte (schwarz → gelb, auf dem dunklen Grund sonst
   * unsichtbar). Seit 17.11.2026 färbt es die Punkte und das Gelände selbst (Shader, katTex) wie das
   * Luftbild — vorher eine eigene Fläche darüber, die über Bäumen und Häusern schwebte. Erst beim ersten
   * Einschalten geholt. */
  const katKnopf = $('.lz-kataster'), katWahl = $('.lz-kat-wahl');
  /* Die Wahlen unter Kataster und KML/GPX (langer Druck): immer nur eine offen, und sie gehen mit
   * ihrem Abschnitt zu (30.11.2026: blieben sonst beim nächsten Aufklappen stehen). */
  const wahlenZu = () => wurzel.querySelectorAll('.lz-wahl').forEach(w => { w.hidden = true; });
  wurzel.querySelector('.lz-tafel').addEventListener('toggle', ev => {
    if (ev.target.matches && ev.target.matches('details') && !ev.target.open) ev.target.querySelectorAll('.lz-wahl').forEach(w => { w.hidden = true; });
  }, true);
  /* Farbe: die der Karte; Schwarz nur, wenn hier bewusst gewählt — von der Karte kommt es meist
   * als „auto“ auf dem Stadtplan und verschwände auf dem dunklen Grund. */
  let katFarbe = /^#[0-9a-f]{6}$/i.test(info.katasterFarbe || '') && info.katasterFarbe !== '#000000' ? info.katasterFarbe : '#ffd60a';
  function katFarbeSetzen(f) {
    katFarbe = f;
    katKnopf.querySelector('.lz-feld').style.background = f;
    if (kataster) { material.uniforms.katFarbe.value.set(f); neu = true; }
    katLinMat.color.set(f);
    katLinMatV.uniforms.farbe.value = shaderFarbe(f);
    wurzel.style.setProperty('--kat-farbe', f);
    if (info.katasterFarbeSetzen) info.katasterFarbeSetzen(f);
    katWahlBauen();
    if (!kataster) { if (!katLaedt) katLaden(); }
    else if (!kataster.gruppe.visible) katZeigen(true);
  }
  function katWahlBauen() {
    katWahl.innerHTML = `<div class="kml-wahl">${(info.katasterFarben || []).map(c =>
      `<button type="button" class="kml-farbe${c.wert === katFarbe ? ' is-on' : ''}" data-katfarbe="${c.wert}"
        style="background:${c.wert}" aria-label="${c.name}" title="${c.name}"></button>`).join('')}</div>` +
      // Nur bei echten Linien (NRW, Brandenburg) — die Parzellarkarte färbt die Punkte selbst
      // Ein Schalter wie die Auflagen (03.12.2026 gewünscht, vorher zwei Knöpfe Zeigen | Verdecken)
      (info.flurstuecke ? `<button type="button" class="seg-btn lz-klasse lz-kat-verd${katVerdeckt ? ' is-on' : ''}" data-ik="auge-zu"
        aria-pressed="${katVerdeckt}" title="Grenzen unter Bäumen und Dächern ausblenden"><span class="lz-name">Verdecken</span><small>${katVerdeckt ? 'an' : 'aus'}</small></button>` : '');
    katWahl.querySelectorAll('[data-katfarbe]').forEach(b => b.addEventListener('click', () => katFarbeSetzen(b.dataset.katfarbe)));
    const verd = katWahl.querySelector('.lz-kat-verd');
    if (verd) verd.addEventListener('click', () => katVerdecktSetzen(!katVerdeckt));
  }
  if (katKnopf && info.katasterFarben) {
    katKnopf.querySelector('.lz-feld').style.background = katFarbe;
    langDruck(katKnopf, () => { const auf = katWahl.hidden; wahlenZu(); katWahl.hidden = !auf; if (auf) katWahlBauen(); });
  } else if (katKnopf) katKnopf.querySelector('.ifg-wahl-zeichen').remove();
  function katZeigen(an) {
    auflZeigen(kataster, katKnopf, an, kataster && kataster.vektor ? `${kataster.anzahl.toLocaleString('de-DE')}` : 'an');
    if (!kataster || !kataster.vektor) material.uniforms.katAn.value = an ? 1 : 0;
    neu = true;
  }

  /* Flurstücke als Linien (03.12.2026 gewünscht: „echte Linien, auf Geländehöhe gerechnet“), wo das Land
   * sie als Geometrie gibt (info.flurstuecke: NRW, Brandenburg). Jede Grenze einmal — beide Nachbarn
   * tragen sie —, alle 1 m auf den Laserboden gelegt wie Achsen und Straßen, ohne Tiefentest; die Nummer
   * (Zähler/Nenner) im Flurstück, nur nah und nie übereinander wie die KML-Namen (katNamenSetzen).
   * Bayern gibt nur die Parzellarkarte als Bild: dort färbt sie die Punkte wie bisher (katasterLaden). */
  const katLinMat = new THREE.LineBasicMaterial({ color: katFarbe, depthTest: false, transparent: true, opacity: 0.95 });
  /* Verdecken (03.12.2026 gewünscht, einstellbar): wie die Höhenlinien gegen die Tiefe der Punkte (GEB_FS,
   * 0,3 m Spielraum) — auf dem Boden sichtbar, unter Kronen und Dächern weg. Vorgabe „Zeigen“ wie bisher. */
  const katLinMatV = new THREE.ShaderMaterial({ vertexShader: GEB_VS, fragmentShader: GEB_FS, transparent: true, depthTest: false,
    uniforms: { ...gebUniforms(), kante: { value: 1 }, deckung: { value: 0.95 }, farbe: { value: shaderFarbe(katFarbe) } } });
  let katVerdeckt = !!gemerkt.katVerdeckt;
  function katVerdecktSetzen(an) {
    katVerdeckt = an;
    if (kataster && kataster.vektor) kataster.gruppe.children[0].material = an ? katLinMatV : katLinMat;
    katWahlBauen();
    neu = true;
  }
  wurzel.style.setProperty('--kat-farbe', katFarbe);
  const KAT_NAMEN_MAX = 4000, KAT_NAH_MPX = 0.4;
  const katLaden = () => (info.flurstuecke ? flurstueckeLaden() : katasterLaden());
  async function flurstueckeLaden() {
    katLaedt = true;
    katKnopf.classList.add('laedt');
    katKnopf.querySelector('small').textContent = 'lädt …';
    let liste = null;
    try { liste = await info.flurstuecke(d.mitte[0] - halb, d.mitte[1] - halb, d.mitte[0] + halb, d.mitte[1] + halb); }
    catch (err) { console.warn(err); }
    katLaedt = false;
    if (!laeuft) return;
    katKnopf.classList.remove('laedt');
    if (!liste) { katKnopf.querySelector('small').textContent = 'aus'; hinweis('Das Kataster ließ sich nicht laden.'); return; }
    const gesehen = new Set(), pos = [], schilder = [];
    aufBodenDrin = 0;
    const punkt = p => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
    for (const f of liste) {
      for (const ring of f.ringe) {
        for (let i = 1; i < ring.length; i++) {
          const ka = punkt(ring[i - 1]), kb = punkt(ring[i]);
          if (ka === kb) continue;
          const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
          if (gesehen.has(k)) continue;
          gesehen.add(k);
          for (const st of aufBoden([ring[i - 1], ring[i]])) {
            for (let j = 1; j < st.length; j++) pos.push(st[j - 1].x, st[j - 1].y, st[j - 1].z, st[j].x, st[j].y, st[j].z);
          }
        }
      }
      if (f.nr && f.mitte && schilder.length < KAT_NAMEN_MAX) {
        const x = f.mitte[0] - d.mitte[0], y = f.mitte[1] - d.mitte[1];
        const b = imGebiet(x, y) ? bodenHoehe(x, y) : null;
        if (b) {
          const sch = schild(new THREE.Vector3(x, y, b.z), esc(f.nr), 'kat', 'mitte');
          if (f.lage || f.flaeche) sch.el.title = [f.lage, f.flaeche && `${f.flaeche.toLocaleString('de-DE')} m²`].filter(Boolean).join(' · ');
          schilder.push(sch);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const linien = new THREE.LineSegments(geo, katVerdeckt ? katLinMatV : katLinMat);
    linien.renderOrder = 5;
    const gruppe = new THREE.Group();
    gruppe.add(linien);
    auflSzene.add(gruppe);
    kataster = { gruppe, schilder, vektor: true, anzahl: liste.length };
    katZeigen(true);
    quellenNeu();
    if (!pos.length) hinweis(aufBodenDrin ? 'Unter den Flurstücksgrenzen liegen hier keine Bodenpunkte.' : 'Im Ausschnitt liegt kein Flurstück.');
  }
  /** Flurstücksnummern: nur nah (ein Bildpunkt höchstens KAT_NAH_MPX Meter), nie übereinander und nicht über
   *  dem, was schon steht (frei: Straßennamen, Gipfel, KML …). Größe einmal gemessen wie bei den KML-Namen. */
  function katNamenSetzen(r, gelTiefe, frei) {
    const ortho = kamera === orthoKamera;
    const mProPxOrtho = ortho ? (orthoKamera.top - orthoKamera.bottom) / orthoKamera.zoom / r.height : 0;
    const tanH = ortho ? 0 : 2 * Math.tan(kamera.fov * Math.PI / 360) / r.height;
    for (const sch of kataster.schilder) {
      sch.el.hidden = true;
      v.copy(sch.p);
      v.z *= ueber;
      if ((ortho ? mProPxOrtho : kamera.position.distanceTo(v) * tanH) > KAT_NAH_MPX) continue;
      v.project(kamera);
      if (!(v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1)) continue;
      if (box.an && !boxZeigt(sch.p.x, sch.p.y, sch.p.z)) continue;
      if (gelTiefe && hinterHang(sch.p)) continue;
      if (!sch.w) { sch.el.hidden = false; sch.w = sch.el.offsetWidth; sch.h = sch.el.offsetHeight; sch.el.hidden = true; }
      const x = (v.x + 1) / 2 * r.width, y = (1 - v.y) / 2 * r.height;
      const k = { left: x - sch.w / 2 - 2, right: x + sch.w / 2 + 2, top: y - sch.h / 2 - 1, bottom: y + sch.h / 2 + 1 };
      if (frei.some(g => k.left < g.right && k.right > g.left && k.top < g.bottom && k.bottom > g.top)) continue;
      frei.push(k);
      sch.el.hidden = false;
      sch.el.style.transform = `translate(${x}px, ${y}px) ${sch.lage}`;
    }
  }
  async function katasterLaden() {
    katLaedt = true;
    katKnopf.classList.add('laedt');
    katKnopf.querySelector('small').textContent = 'lädt …';
    try {
      // Zielbild bis 0,5 m je Pixel, höchstens 6000 px, am Handy 3000 (Speicher).
      // Geholt wird doppelt so fein in Stücken bis 4000 px (Grenze des Dienstes:
      // 6000) und dann verkleinert — der Dienst zeichnet Linien in Pixeln, so
      // werden sie halb so breit wie bei einem einzigen groben Bild.
      const px = Math.min(desktop.matches ? 6000 : 3000, Math.round(info.seite / 0.5));
      const feinPx = Math.min(px * 2, Math.round(info.seite / 0.25));
      const stuecke = Math.ceil(feinPx / 4000), stueckPx = Math.ceil(feinPx / stuecke);
      const lw = document.createElement('canvas');
      lw.width = lw.height = px;
      const g = lw.getContext('2d');
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      const x0 = d.mitte[0] - halb, y0 = d.mitte[1] - halb, schritt = 2 * halb / stuecke, ziel = px / stuecke;
      for (let j = 0; j < stuecke; j++) for (let i = 0; i < stuecke; i++) {
        const r = await fetch(info.kataster(x0 + i * schritt, y0 + j * schritt, x0 + (i + 1) * schritt, y0 + (j + 1) * schritt, stueckPx, stueckPx));
        if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) throw new Error(`Kataster: HTTP ${r.status}`);
        const bild = await createImageBitmap(await r.blob());
        if (!laeuft) { bild.close(); return; }
        // Zweimal übereinander: Die verkleinerten Linien sind halb durchsichtig,
        // so werden sie wieder satt, ohne breiter zu werden
        const lx = i * ziel, ly = (stuecke - 1 - j) * ziel;
        g.drawImage(bild, lx, ly, ziel, ziel);
        g.drawImage(bild, lx, ly, ziel, ziel);
        bild.close();
      }
      // Umfärben: die Zeichnung als Maske, gefüllt mit der Farbe
      const f = katFarbe;
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = f;
      g.fillRect(0, 0, px, px);
      katKnopf.querySelector('.lz-feld').style.background = f;
      const tex = new THREE.CanvasTexture(lw);
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const u = material.uniforms;
      u.katTex.value = tex;
      u.katFarbe.value.set(f);
      // Mip-Stufe nach dem Punktabstand: ein Bildpunkt der Stufe ≈ ein Punktabstand
      const proPx = info.seite / px, punktAbst = 1 / Math.sqrt(Math.max(0.01, d.anzahl / (info.seite * info.seite)));
      u.katLod.value = Math.max(0, Math.log2(punktAbst / proPx));
      u.katStark.value = Math.pow(2, u.katLod.value * 0.8);
      kataster = { gruppe: new THREE.Group(), schilder: [], tex };
      katZeigen(true);
      quellenNeu();
    } catch (err) {
      console.warn(err);
      katKnopf.querySelector('small').textContent = 'aus';
      hinweis('Das Kataster ließ sich nicht laden.');
    } finally {
      katLaedt = false;
      katKnopf.classList.remove('laedt');
    }
  }
  if (katKnopf) katKnopf.addEventListener('click', () => {
    if (katLaedt) return;
    if (!kataster) { katLaden(); return; }
    katZeigen(!kataster.gruppe.visible);
    quellenNeu();
  });

  /* KML: Punkte mit dem Symbol und der Farbe der Karte (19.11.2026, vorher Kugeln), Linien und
   * Flächenränder auf dem Boden. Die Symbole sind je Form und Farbe eine THREE.Points mit dem
   * Symbol als Textur, fest KML_SYM_PX groß — ein Zeichenaufruf statt einer Kugel je Punkt.
   * Namen (Einstellung kmlNamen): „nah“ erst, wenn ein Bildpunkt höchstens KML_NAH_MPX Meter
   * deckt, und nie übereinander (bild). Das Glas der übrigen Schilder (backdrop-filter) ist bei
   * den Namen aus: Dutzende davon, je Bild neu verschoben, brachten das Handy ins Stocken. */
  const KML_NAMEN_MAX = 2000, KML_SYM_PX = 11, KML_NAH_MPX = 0.25;
  let kmlNamen = ['aus', 'nah', 'immer'].includes(gemerkt.kmlNamen) ? gemerkt.kmlNamen : 'nah';
  const kmlSymTex = new Map();
  function kmlSymTextur(form, farbe) {
    const k = form + farbe;
    if (!kmlSymTex.has(k)) {
      let c;
      if (info.kmlStil) c = info.kmlStil.bild(form, farbe, 64);
      else {
        c = document.createElement('canvas'); c.width = c.height = 64;
        const g = c.getContext('2d');
        g.beginPath(); g.arc(32, 32, 20, 0, Math.PI * 2);
        g.fillStyle = farbe; g.strokeStyle = '#fff'; g.lineWidth = 8; g.stroke(); g.fill();
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      kmlSymTex.set(k, t);
    }
    return kmlSymTex.get(k);
  }
  /* Tiefentest der Symbole (30.11.2026): Ein Punkt auf dem Boden steckt mit der unteren Hälfte seines
   * Symbols im Gelände und wurde halb abgeschnitten. Für die Tiefe rückt das Symbol deshalb um gut seinen
   * Radius (in Metern an dieser Stelle) zur Kamera — Bodenpunkte bleiben ganz, was wirklich darunter
   * oder hinter einem Hang liegt, bleibt verdeckt und erscheint blass (bild). */
  const kmlTiefe = { bildH: { value: 1 }, halb: { value: KML_SYM_PX * 0.6 }, groesse: new THREE.Vector2() };
  function kmlSymTiefe(shader) {
    shader.uniforms.kmlBildH = kmlTiefe.bildH;
    shader.uniforms.kmlHalb = kmlTiefe.halb;
    shader.vertexShader = 'uniform float kmlBildH;\nuniform float kmlHalb;\n' + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      {
        bool persp = isPerspectiveMatrix(projectionMatrix);
        float mpp = 2.0 * (persp ? -mvPosition.z : 1.0) / (projectionMatrix[1][1] * kmlBildH);
        float k = kmlHalb * mpp;
        if (persp) mvPosition.xyz *= max(0.0, 1.0 - k / length(mvPosition.xyz)); else mvPosition.z += k;
        gl_Position = projectionMatrix * mvPosition;
      }`);
  }
  const kmlMats = new Map();
  const kmlMat = (farbe, art) => {
    const k = art + farbe;
    if (!kmlMats.has(k)) kmlMats.set(k, art === 'p'
      ? new THREE.MeshBasicMaterial({ color: farbe, depthTest: false })
      : art === 'b' ? new THREE.MeshBasicMaterial({ color: farbe, depthTest: false, depthWrite: false, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
      : new THREE.LineBasicMaterial({ color: farbe, depthTest: false }));
    return kmlMats.get(k);
  };
  function kmlBauen(still = false) {
    const liste = info.kml ? info.kml(d.mitte[0] - halb, d.mitte[1] - halb, d.mitte[0] + halb, d.mitte[1] + halb) : [];
    const gruppe = new THREE.Group(), schilder = [], linien = [], linienGruppe = new THREE.Group();
    let punkte = 0;
    /* Höhen mit DB_REF-Aufschlag (dbrefEllAufschlag in app.js, Kempten 53,7 m zu hoch): je Datei der Median
     * von Höhe − Aufschlag − Laserboden. Liegt er innerhalb ±3 m, ist es dieser Fehler — dann je Punkt abziehen.
     * Über den Median, weil Punkte auf Bahnsteigkanten, Mauern oder Schienen etwas über dem Boden stehen. */
    const reste = new Map(), berichtigt = new Map();
    for (const o of liste) {
      if (o.art !== 'p' || !Number.isFinite(o.hoehe) || o.aufschlag == null) continue;
      const x = o.pts[0][0] - d.mitte[0], y = o.pts[0][1] - d.mitte[1];
      const b = Math.abs(x) <= halb && Math.abs(y) <= halb ? bodenHoehe(x, y) : null;
      if (!b) continue;
      if (!reste.has(o.datei)) reste.set(o.datei, []);
      reste.get(o.datei).push(o.hoehe - o.aufschlag - (b.z + d.zMin));
    }
    for (const [datei, r] of reste) {
      r.sort((a, b) => a - b);
      if (Math.abs(r[r.length >> 1]) <= 3) berichtigt.set(datei, liste.find(o => o.datei === datei && o.aufschlag != null).aufschlag);
    }
    for (const o of liste) if (berichtigt.has(o.datei) && o.aufschlag != null) o.hoehe -= o.aufschlag;
    if (berichtigt.size && !still) {
      hinweis(`KML-Höhen um ${zahl([...berichtigt.values()][0], 1)} m gesenkt: im Export als Ellipsoidhöhe auf Bessel (DB_REF) behandelt.`);
    }
    const symbole = new Map();          // Form + Farbe → Lagen
    const pdfPunkte = [];               // für „Ansicht als PDF“: alle Punkte mit Namen, auch ohne Schild
    for (const o of liste) {
      if (o.art === 'p') {
        const x = o.pts[0][0] - d.mitte[0], y = o.pts[0][1] - d.mitte[1];
        if (!imGebiet(x, y)) continue;
        // Mit eigener Höhe auf dieser (Meter über NHN, wie die Laserpunkte), sonst aufs Gelände
        const b = Number.isFinite(o.hoehe) ? null : bodenHoehe(x, y);
        const p = new THREE.Vector3(x, y, Number.isFinite(o.hoehe) ? o.hoehe - d.zMin : (b ? b.z : zLo) + ANHEBEN);
        if (Number.isFinite(o.hoehe)) kugelWolke.union(new THREE.Sphere(p.clone(), 0.5));
        const k = (o.form || 'kreis') + '|' + o.farbe;
        if (!symbole.has(k)) symbole.set(k, []);
        symbole.get(k).push(p.x, p.y, p.z);
        punkte++;
        if (o.name && schilder.length < KML_NAMEN_MAX) schilder.push(schild(p, esc(o.name), 'kml', 'rechts'));
        pdfPunkte.push({ p, name: o.name || '', form: o.form || 'kreis', farbe: o.farbe, gruppe: o.gruppe || '' });
      } else {
        for (const st of aufBoden(o.pts)) linien.push({ st, farbe: o.farbe, band: !!o.band });
      }
    }
    const symGruppe = new THREE.Group();
    for (const [k, lagen] of symbole) {
      const [form, farbe] = k.split('|');
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(lagen, 3));
      const mat = new THREE.PointsMaterial({ map: kmlSymTextur(form, farbe), size: KML_SYM_PX * renderer.getPixelRatio(),
        sizeAttenuation: false, transparent: true, alphaTest: 0.05, depthTest: false, depthWrite: false });
      mat.onBeforeCompile = kmlSymTiefe;
      const pk = new THREE.Points(geo, mat);
      pk.renderOrder = 6;
      pk.frustumCulled = false;
      symGruppe.add(pk);
    }
    gruppe.add(symGruppe);
    gruppe.add(linienGruppe);
    auflSzene.add(gruppe);
    kmlAufl = { gruppe, schilder, anzahl: liste.length, punkte, linien, linienGruppe, symGruppe, pdfPunkte };
    /* Breite wie bei den Straßen (12.11.2026 gewünscht): 0 = Linie, sonst Band in Metern. Ohne
     * gemerkten Wert wie bisher: GPX-Tracks als Band (knapp 3 m bei einer Kachel, bei vier knapp 6 m —
     * die 1-px-Linie war am Handy kaum zu sehen), reine KML als Linie. */
    if (still) { /* Breite bleibt, wie sie gerade steht */ }
    else if (Number.isFinite(gemerkt.kmlBreite)) kmlBreiteRegler.value = String(gemerkt.kmlBreite);
    else kmlBreiteRegler.value = linien.some(l => l.band) ? String(Math.round(Math.max(2, info.seite / 350) * 2) / 2) : '0';
    kmlBreiteWert.textContent = kmlBreiteText();
    kmlZeichnen();
    if (!liste.length) return;
    kmlKnopf.hidden = false;
    breitSetzen();
    kmlZeigen(still || gemerkt.kml !== false);
  }
  /** Nach einer Änderung am Aussehen (Wahl unten): die Auflage aus den neuen Angaben neu bauen. */
  function kmlNeuBauen() {
    if (kmlAufl) {
      auflSzene.remove(kmlAufl.gruppe);
      for (const s of kmlAufl.schilder) s.el.remove();
      kmlAufl.gruppe.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.isPoints) o.material.dispose(); });
    }
    kmlBauen(true);
    neu = true;
  }
  /* Wahl unter „KML/GPX“ (langer Druck): Namen für alle, Farbe und Symbol je Datei. Geändert wird
   * die Datei selbst (info.kmlStil.setzen → app.js), die Karte zieht also mit. */
  const kmlWahl = $('.lz-kml-wahl');
  function kmlWahlBauen() {
    const st = info.kmlStil, dateien = st.dateien();
    const knopf = (attr, wert, an, inhalt, extra = '') => `<button type="button" class="${extra || 'kml-form'}${an ? ' is-on' : ''}" ${attr}="${wert}"${inhalt.titel ? ` title="${inhalt.titel}" aria-label="${inhalt.titel}"` : ''}${inhalt.stil ? ` style="${inhalt.stil}"` : ''}>${inhalt.html || ''}</button>`;
    kmlWahl.innerHTML = `<p class="pal-label">Namen</p>
      <div class="seg" role="group" aria-label="Namen">${[['aus', 'Aus'], ['nah', 'Nah'], ['immer', 'Immer']].map(([k, t]) =>
        `<button type="button" class="seg-btn${kmlNamen === k ? ' is-on' : ''}" data-kmlnamen="${k}">${t}</button>`).join('')}</div>` +
      dateien.map(f => {
        const zeige = f.ausDatei ? f.dateiFarben[0] : f.farbe;
        const quelle = f.dateiFarben.length === 1 ? f.dateiFarben[0]
          : `conic-gradient(${f.dateiFarben.map((c, k) => `${c} ${k / f.dateiFarben.length * 360}deg ${(k + 1) / f.dateiFarben.length * 360}deg`).join(', ')})`;
        return `<p class="pal-label lz-wahl-datei">${esc(f.name)}</p>
          <div class="kml-wahl">${f.dateiFarben.length ? knopf('data-kmlfarbe', f.i + '|quelle', f.ausDatei,
            { html: `<span style="background:${quelle}"></span>wie Datei` }, 'kml-form kml-auto kml-quelle') : ''}${st.farben.map(c =>
            knopf('data-kmlfarbe', f.i + '|' + c, !f.ausDatei && c === f.farbe, { titel: 'Farbe ' + c, stil: 'background:' + c }, 'kml-farbe')).join('')}</div>
          ${f.punkte ? `<div class="kml-wahl">${f.autoMoeglich ? knopf('data-kmlform', f.i + '|auto', f.symbol === 'auto', { html: 'automatisch' }, 'kml-form kml-auto') : ''}${st.formen.map(({ k, name }) =>
            knopf('data-kmlform', f.i + '|' + k, f.symbol === k, { titel: name, html: st.svg(k, zeige, true) })).join('')}</div>` : ''}`;
      }).join('');
    kmlWahl.querySelectorAll('[data-kmlnamen]').forEach(b => b.addEventListener('click', () => {
      kmlNamen = b.dataset.kmlnamen;
      if (kmlAufl) for (const s of kmlAufl.schilder) s.el.hidden = true;
      neu = true;
      kmlWahlBauen();
    }));
    const setzen = (wert, art) => {
      const [i, w] = wert.split('|');
      st.setzen(Number(i), { [art]: w });
      kmlNeuBauen();
      kmlWahlBauen();
    };
    kmlWahl.querySelectorAll('[data-kmlfarbe]').forEach(b => b.addEventListener('click', () => setzen(b.dataset.kmlfarbe, 'farbe')));
    kmlWahl.querySelectorAll('[data-kmlform]').forEach(b => b.addEventListener('click', () => setzen(b.dataset.kmlform, 'symbol')));
  }
  if (info.kmlStil) langDruck(kmlKnopf, () => { const auf = kmlWahl.hidden; wahlenZu(); kmlWahl.hidden = !auf; if (auf) kmlWahlBauen(); });
  else kmlKnopf.querySelector('.ifg-wahl-zeichen').remove();
  const kmlBreiteZeile = $('.lz-kml-breite'), kmlBreiteRegler = $('.lz-kml-breite-regler'), kmlBreiteWert = $('.lz-kml-breite-wert');
  const kmlBreite = () => Number(kmlBreiteRegler.value);
  const kmlBreiteText = () => kmlBreite() ? `${zahl(kmlBreite(), kmlBreite() % 1 ? 1 : 0)} m` : 'Linie';
  /** Linien der KML/GPX neu zeichnen (beim Laden und bei neuer Breite). */
  function kmlZeichnen() {
    const { linienGruppe, linien } = kmlAufl;
    for (const o of [...linienGruppe.children]) { linienGruppe.remove(o); o.geometry.dispose(); }
    const b = kmlBreite();
    for (const { st, farbe } of linien) {
      let o;
      if (b) { o = new THREE.Mesh(band(st, b), kmlMat(farbe, 'b')); o.renderOrder = 4; }
      else o = auflLinie(st, kmlMat(farbe, 'l'));
      linienGruppe.add(o);
    }
    neu = true;
  }
  function kmlZeigen(an) {
    auflZeigen(kmlAufl, kmlKnopf, an, `${kmlAufl.anzahl.toLocaleString('de-DE')}`);
    kmlBreiteZeile.hidden = !an || !kmlAufl.linien.length;
  }
  kmlBreiteRegler.addEventListener('input', () => {
    kmlBreiteWert.textContent = kmlBreiteText();
    if (kmlAufl) kmlZeichnen();
  });
  kmlKnopf.addEventListener('click', () => {
    if (!kmlAufl) return;
    kmlZeigen(!kmlAufl.gruppe.visible);
  });

  /* Die gesuchte Stelle (Knopf „3D“ am Ergebnis): roter Stab 6 m hoch über dem
   * Boden, Kugel am Fuß, Schild mit dem Kilometer obendrüber. */
  const zielMat = new THREE.MeshBasicMaterial({ color: ZIEL_FARBE, depthTest: false });
  const zielLinieMat = new THREE.LineBasicMaterial({ color: ZIEL_FARBE, depthTest: false });
  function zielBauen() {
    const z = info.ziel;
    if (!z) return;
    const x = z.e - d.mitte[0], y = z.n - d.mitte[1];
    if (Math.abs(x) > halb || Math.abs(y) > halb) return;
    const b = bodenHoehe(x, y);
    const fuss = new THREE.Vector3(x, y, (b ? b.z : zLo) + ANHEBEN), kopf = fuss.clone().setZ(fuss.z + 6);
    const gruppe = new THREE.Group();
    const k = new THREE.Mesh(kugelGeo, zielMat);
    k.position.copy(fuss);
    k.renderOrder = 7;
    k.userData.faktor = 1.6;
    auflKugeln.push(k);
    gruppe.add(k, auflLinie([fuss, kopf], zielLinieMat));
    auflSzene.add(gruppe);
    const text = `<b>${esc(z.text || 'Gesuchte Stelle')}</b>${b ? `<br>Boden ${nhn(fuss.z - ANHEBEN)} m` : ''}`;
    zielAufl = { gruppe, schilder: [schild(kopf, text, 'gross ziel')], x, y };
  }

  /* Gipfel (11.11.2026, so gewünscht): aus OpenStreetMap (laserGipfel in app.js).
   * Der Schalter erscheint nur, wenn im Ausschnitt welche liegen. Je Gipfel ein
   * kleines Dreieck auf dem Laserboden, darüber Name und Höhe (aus OSM, sonst der
   * Boden hier) — ohne „Boden“. Ist die gesuchte Stelle ein Gipfel (≤ 40 m), zeigt
   * sie sich genauso, nur rot, und Stab und Kugel treten zurück. */
  const gipfelKnopf = $('.lz-gipfel');
  let gipfelAufl = null, zielIstGipfel = false;
  const gipfelHtml = (name, h) => `<span class="lz-gipfel-text"><b>${esc(name)}</b>${h != null ? `<br>${zahl(h, 0)} m` : ''}</span>`
    + '<svg viewBox="0 0 14 12" aria-hidden="true"><path d="M7 1.5 12.5 10.5h-11z"/></svg>';
  async function gipfelLaden() {
    if (!info.gipfel) return;
    let liste = [];
    try { liste = await info.gipfel(d.mitte[0] - halb, d.mitte[1] - halb, d.mitte[0] + halb, d.mitte[1] + halb); }
    catch (err) { console.warn(err); return; }
    if (!laeuft || !liste.length) return;
    const schilder = [];
    for (const g of liste) {
      const x = g.e - d.mitte[0], y = g.n - d.mitte[1];
      if (!imGebiet(x, y)) continue;
      const b = bodenHoehe(x, y);
      if (!b && g.ele == null) continue;
      const p = new THREE.Vector3(x, y, b ? b.z : g.ele - d.zMin);
      const hoehe = g.ele != null ? g.ele : b.z + d.zMin;
      if (zielAufl && Math.hypot(zielAufl.x - x, zielAufl.y - y) <= 40) {
        // Die gesuchte Stelle ist dieser Gipfel: rot im Stil der Gipfel, ohne Stab und Kugel
        for (const sch of zielAufl.schilder) sch.el.remove();
        zielAufl.gruppe.traverse(o => { if (o.isMesh || o.isLine) o.visible = false; });
        zielAufl.schilder = [schild(p, gipfelHtml(g.name, hoehe), 'gipfel ziel', 'gipfel')];
        zielIstGipfel = true;
        continue;
      }
      schilder.push(schild(p, gipfelHtml(g.name, hoehe), 'gipfel', 'gipfel'));
    }
    if (zielIstGipfel) quellenNeu();
    if (!schilder.length) return;
    gipfelAufl = { gruppe: new THREE.Group(), schilder };
    gipfelKnopf.hidden = false;
    breitSetzen();
    auflZeigen(gipfelAufl, gipfelKnopf, gemerkt.gipfel !== false, String(schilder.length));
    quellenNeu();
  }
  gipfelKnopf.addEventListener('click', () => {
    if (!gipfelAufl) return;
    auflZeigen(gipfelAufl, gipfelKnopf, !gipfelAufl.gruppe.visible, String(gipfelAufl.schilder.length));
    quellenNeu();
  });

  /* ---------- Export (nur am Desktop, Spalte „Export“) ----------
   * Gerechnet wird in laser-werk.js aus den Kacheln im Vorrat, mit voller
   * Dichte — nicht aus den ausgedünnten Punkten der Ansicht. Ohne Änderung geht
   * das LAZ der BVV hinaus, sonst LAS (Format 3 bzw. 7 mit Farbe). DB_REF nach
   * Ril 883.9010, Höhen bleiben DHHN2016 (= DB_REF2016). Jede Datei kommt einzeln
   * als Download, sobald sie fertig ist. */
  // boden: 0 alle, 1 nur Boden, 2 Boden und Rest getrennt (zwei LAS)
  const ex = { umfang: 'ausschnitt', boden: info.nurBoden ? 1 : 0, farbe: false, system: 'utm', streifen: '4', geb: false, bild: false, laeuft: false };
  {
    // Vorwahl des Streifens nach der Lage: Grenzen bei 10,5° und 13,5° O, grob aus dem UTM-Rechtswert
    // (in Brandenburg mit Zonenziffer davor, Zone 33 um 15° O — siehe LASER_ZONE in app.js)
    const zone = d.mitte[0] >= 1e7 ? Math.floor(d.mitte[0] / 1e6) : 32;
    const breite = d.mitte[1] / 111132 * Math.PI / 180;
    const laenge = 6 * zone - 183 + (d.mitte[0] - (zone === 32 ? 0 : zone * 1e6) - 500000) / (111320 * Math.cos(breite));
    ex.vorschlag = laenge < 10.5 ? '3' : laenge < 13.5 ? '4' : '5';
    ex.streifen = ex.vorschlag;
    // Nur die Streifen der Gegend: GK5 gibt es erst östlich von 13,5°, GK3 nicht in Zone 33
    ex.streifenDa = zone === 32 ? ['3', '4'] : ['4', '5'];
  }
  const exSek = $('[data-bereich="export"]');
  const exKacheln = d.kacheln || [];
  const MB = b => b >= 1e9 ? `${zahl(b / 1e9, 1)} GB` : `${Math.max(1, Math.round(b / 1e6)).toLocaleString('de-DE')} MB`;
  // Anteil der Bodenpunkte, aus der Ansicht geschätzt (war die schon „Nur Boden“, gut die Hälfte)
  const bodenAnteil = info.nurBoden ? 0.55
    : d.klassen.reduce((s, [k, a]) => s + (BODEN.has(k) ? a : 0), 0) / Math.max(1, d.klassen.reduce((s, [, a]) => s + a, 0));
  const exOriginal = () => ex.umfang === 'kacheln' && !ex.boden && !ex.farbe && ex.system === 'utm';
  function exUmfangZeigen() {
    const neuFormat = exKacheln.some(k => k.format >= 6);
    const L = ex.farbe || exKacheln.some(k => [2, 3, 5, 7, 8, 10].includes(k.format)) ? (neuFormat ? 36 : 34) : (neuFormat ? 30 : 28);
    let text;
    if (exOriginal()) {
      const g = exKacheln.reduce((s, k) => s + k.groesse, 0);
      text = `${exKacheln.length} × LAZ ${info.lazName || 'der BVV'}, unverändert · ${MB(g)}`;
    } else {
      let punkte = 0;
      if (ex.umfang === 'kacheln') punkte = exKacheln.reduce((s, k) => s + k.anzahl, 0);
      else {
        const b = info.bereich;
        for (const k of exKacheln) {
          const [ke, kn] = k.kachel.split('_').map(Number);
          const ueber = Math.max(0, Math.min(b.e1, ke * 1000 + 1000) - Math.max(b.e0, ke * 1000)) * Math.max(0, Math.min(b.n1, kn * 1000 + 1000) - Math.max(b.n0, kn * 1000));
          punkte += k.anzahl * ueber / 1e6;
        }
      }
      if (ex.boden === 1) punkte *= bodenAnteil;
      text = `${ex.boden === 2 ? '2 × ' : ''}LAS${ex.umfang === 'kacheln' && exKacheln.length > 1 ? ` aus ${exKacheln.length} Kacheln` : ''} · etwa ${zahl(punkte / 1e6, 1)} Mio. Punkte · etwa ${MB(punkte * L)}`;
    }
    $('.lz-ex-umfang').textContent = text + (ex.geb ? ' · dazu DXF' : '') + (ex.bild ? ' · dazu DOP20' : '');
    $('.lz-ex-hinweis').textContent = [
      ex.system === 'dbref' && 'DB_REF nach Ril 883.9010 (7 Parameter, Gauß-Krüger 3°). Höhen bleiben DHHN2016 = DB_REF2016.',
      ex.system === 'dhdn' && 'DHDN über das BeTA2007-Gitter der AdV, auf etwa 1–2 dm. Alte Bahnpläne können lokal mehr abweichen. Höhen bleiben DHHN2016.',
      ex.bild && 'DOP20 auf den Ausschnitt geschnitten, 20 cm, mit Worldfile (.jgw/.pgw) und .prj; außerhalb des Umrisses durchsichtig (PNG).',
      ex.farbe && 'Farbe aus dem DOP20 (20 cm): kein True-Ortho, Wände tragen die Farbe von Dach oder Boden.',
      !exOriginal() && 'LAS ohne Kompression — eine ganze Kachel kann über 1 GB groß werden.'
    ].filter(Boolean).join(' ');
  }
  function exWahlZeigen() {
    exSek.querySelectorAll('[data-ex-umfang]').forEach(b => b.classList.toggle('is-on', b.dataset.exUmfang === ex.umfang));
    exSek.querySelectorAll('[data-ex-boden]').forEach(b => b.classList.toggle('is-on', Number(b.dataset.exBoden) === ex.boden));
    exSek.querySelectorAll('[data-ex-farbe]').forEach(b => b.classList.toggle('is-on', (b.dataset.exFarbe === '1') === ex.farbe));
    exSek.querySelectorAll('[data-ex-system]').forEach(b => b.classList.toggle('is-on', b.dataset.exSystem === ex.system));
    exSek.querySelectorAll('[data-ex-streifen]').forEach(b => b.classList.toggle('is-on', b.dataset.exStreifen === ex.streifen));
    $('.lz-ex-streifen').hidden = ex.system === 'utm';
    const bk = $('.lz-ex-bild');
    bk.classList.toggle('is-on', ex.bild);
    bk.setAttribute('aria-pressed', String(ex.bild));
    bk.querySelector('small').textContent = ex.bild ? 'an' : 'aus';
    const gk = $('.lz-ex-geb');
    gk.classList.toggle('is-on', ex.geb);
    gk.setAttribute('aria-pressed', String(ex.geb));
    gk.querySelector('small').textContent = ex.geb ? 'an' : 'aus';
    exSek.querySelectorAll('.seg-btn').forEach(b => { b.disabled = ex.laeuft; });
    // War die Ansicht schon „Nur Boden“, gäbe es keinen Rest
    if (info.nurBoden) exSek.querySelector('[data-ex-boden="2"]').disabled = true;
    exUmfangZeigen();
  }
  exSek.querySelectorAll('[data-ex-umfang]').forEach(b => b.addEventListener('click', () => { ex.umfang = b.dataset.exUmfang; exWahlZeigen(); }));
  exSek.querySelectorAll('[data-ex-boden]').forEach(b => b.addEventListener('click', () => { ex.boden = Number(b.dataset.exBoden); exWahlZeigen(); }));
  exSek.querySelectorAll('[data-ex-farbe]').forEach(b => b.addEventListener('click', () => { ex.farbe = b.dataset.exFarbe === '1'; exWahlZeigen(); }));
  exSek.querySelectorAll('[data-ex-system]').forEach(b => b.addEventListener('click', () => { ex.system = b.dataset.exSystem; exWahlZeigen(); }));
  exSek.querySelectorAll('[data-ex-streifen]').forEach(b => b.addEventListener('click', () => { ex.streifen = b.dataset.exStreifen; exWahlZeigen(); }));
  exSek.querySelectorAll('[data-ex-streifen]').forEach(b => { b.hidden = !ex.streifenDa.includes(b.dataset.exStreifen); });
  $('.lz-ex-geb').addEventListener('click', () => { ex.geb = !ex.geb; exWahlZeigen(); });
  $('.lz-ex-bild').addEventListener('click', () => { ex.bild = !ex.bild; exWahlZeigen(); });
  // GK-Knöpfe: der zur Lage passende Streifen zuerst genannt ist nicht nötig, aber angedeutet
  exSek.querySelector(`[data-ex-streifen="${ex.vorschlag}"]`).title = 'Passt zur Lage des Ausschnitts';

  /** Die Stücke des DOP20 für eine Fläche, 20 cm je Bildpunkt, in Stücken zu 2500. */
  function luftbildTeile(e0, n0, e1, n1) {
    const res = 0.2, breite = Math.round((e1 - e0) / res), hoehe = Math.round((n1 - n0) / res), STUECK = 2500, teile = [];
    for (let y = 0; y < hoehe; y += STUECK) for (let x = 0; x < breite; x += STUECK) {
      const w = Math.min(STUECK, breite - x), h = Math.min(STUECK, hoehe - y);
      teile.push({ url: info.luftbild(e0 + x * res, n1 - (y + h) * res, e0 + (x + w) * res, n1 - y * res, w, h), x, y, w, h });
    }
    return { e0, n1, res, breite, hoehe, teile };
  }
  const kachelFlaeche = k => { const [e, n] = k.split('_').map(Number); return { e0: e * 1000, n0: n * 1000, e1: e * 1000 + 1000, n1: n * 1000 + 1000 }; };

  function speichern(name, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Erst später freigeben: Der Browser liest große Dateien noch eine Weile
    setTimeout(() => URL.revokeObjectURL(a.href), 300000);
  }
  function exStand(text, anteil) {
    $('.lz-ex-stand').textContent = text;
    const balken = $('.lz-ex-lauf .laser-lade-balken');
    balken.parentElement.classList.toggle('unbestimmt', anteil == null);
    balken.style.width = anteil == null ? '' : Math.round(anteil * 100) + '%';
  }
  function exLaeuft(an) {
    ex.laeuft = an;
    $('.lz-ex-lauf').hidden = !an;
    const los = $('.lz-ex-los');
    los.textContent = an ? 'Abbrechen' : 'Herunterladen';
    los.classList.toggle('maps', !an);
    exWahlZeigen();
  }
  async function exportStarten() {
    ex.abbrechen = false;
    exLaeuft(true);
    exStand('Vorbereiten …', null);
    const einzeln = ex.umfang === 'kacheln', ziel = ex.system === 'utm' ? 'utm' : ex.system === 'dbref' ? Number(ex.streifen) : 'd' + ex.streifen;
    const b = info.bereich;
    // Rechtswert im Namen ohne Zonenziffer (Brandenburg rechnet mit 33 davor, siehe LASER_ZONE in app.js)
    const zv = b.e0 >= 1e7 ? Math.floor(b.e0 / 1e6) * 1e6 : 0;
    const name = einzeln ? `laser_${info.kacheln.map(k => k.kachel).join('_')}` : `laser_${Math.round(b.e0 - zv)}_${Math.round(b.n0)}_${Math.round(b.e1 - b.e0)}m`;
    const zusatz = (ziel === 'utm' ? `_${(info.utmName || 'UTM32').toLowerCase()}` : `_${ex.system}_gk${ex.streifen}`) + (ex.farbe ? '_rgb' : '') + (ex.boden === 1 ? '_boden' : '');
    let luftbild = null;
    if (ex.farbe || ex.bild) luftbild = einzeln ? Object.fromEntries(info.kacheln.map(k => { const f = kachelFlaeche(k.kachel); return [k.kachel, luftbildTeile(f.e0, f.n0, f.e1, f.n1)]; }))
      : luftbildTeile(b.e0, b.n0, b.e1, b.n1);
    let gebaeude = null;
    if (ex.geb) {
      exStand('Gebäude laden …', null);
      try {
        const flaechen = einzeln ? info.kacheln.map(k => kachelFlaeche(k.kachel)) : [b];
        const roh = await info.gebaeude(Math.min(...flaechen.map(f => f.e0)), Math.min(...flaechen.map(f => f.n0)),
          Math.max(...flaechen.map(f => f.e1)), Math.max(...flaechen.map(f => f.n1)));
        // Wie in der Ansicht: nur Gebäude mit der Mitte in der Fläche
        const liste = roh.filter(g => { const x = (g.bb[0] + g.bb[2]) / 2, y = (g.bb[1] + g.bb[3]) / 2;
          return flaechen.some(f => x >= f.e0 && x < f.e1 && y >= f.n0 && y < f.n1); });
        const { ecken, wand } = gebaeudeDreiecke(liste, grundVon);
        gebaeude = { ecken: Float64Array.from(ecken), wand: Uint8Array.from(wand) };
      } catch (err) {
        console.warn(err);
        hinweis('Die Gebäude ließen sich nicht laden — die Punkte kommen trotzdem.');
      }
      if (!laeuft || ex.abbrechen) return exLaeuft(false);
    }
    let dateien = 0;
    info.exportieren({ kacheln: info.kacheln, bereich: b, einzeln, nurBoden: ex.boden === 1, getrennt: ex.boden === 2, ziel, luftbild, farbe: ex.farbe, bildDazu: ex.bild, gebaeude, name, zusatz }, m => {
      if (!laeuft) return;
      const von = m.von > 1 ? ` (Kachel ${m.nr + 1} von ${m.von})` : '';
      if (m.art === 'laden') exStand(`Laden${von} … ${MB(m.geladen)}${m.gesamt ? ` von ${MB(m.gesamt)}` : ''}`, m.gesamt ? (m.nr + m.geladen / m.gesamt) / m.von : null);
      else if (m.art === 'warten') exStand(`Verbindung unterbrochen — neuer Versuch in ${m.sekunden} s.`, null);
      else if (m.art === 'luftbild') exStand(`Luftbild laden${von} …`, null);
      else if (m.art === 'schreiben') exStand(`Schreiben${von} …`, (m.nr + m.gelesen / m.gesamt) / m.von);
      else if (m.art === 'datei') { dateien++; speichern(m.name, m.blob); }
      else {
        exLaeuft(false);
        if (m.art === 'fertig') hinweis(`${dateien} ${dateien === 1 ? 'Datei' : 'Dateien'} gespeichert.`);
        else if (m.art === 'fehler') hinweis(m.text);
        else hinweis('Export abgebrochen.');
      }
    });
  }
  $('.lz-ex-los').addEventListener('click', () => {
    if (!ex.laeuft) { exportStarten(); return; }
    ex.abbrechen = true;
    exStand('Abbrechen …', null);
    info.exportAbbrechen();
  });
  exWahlZeigen();

  /* ---------- Ansicht als PDF (30.11.2026 gewünscht) ----------
   * Für eine Festpunktübersicht: das Bild, wie es gerade steht, auf A4 quer, darauf jeder KML-Punkt
   * als Symbol mit Nummer — auch die, deren Schild in der Ansicht fehlt. Steht der Platz neben dem
   * Punkt schon voll, rückt die Nummer weiter weg und bekommt einen Strich. Rechts die Legende,
   * unten die Quellen. Die Schilder der Achsen, Straßen und Messungen kommen an ihrer Stelle mit.
   * pdf.js liegt nur in Topovo (nicht im PW-Viewer): ohne PdfDokument bleibt der Teil weg. */
  let pdfFang = null;
  const PDF_FORMEN = {
    quadrat: [[3, 3], [13, 3], [13, 13], [3, 13]],
    dreieck: [[8, 2.4], [14, 13.4], [2, 13.4]],
    dreieckAb: [[8, 13.6], [2, 2.6], [14, 2.6]],
    raute: [[8, 2], [14, 8], [8, 14], [2, 8]],
    sechseck: [[8, 1.8], [13.4, 5], [13.4, 11], [8, 14.2], [2.6, 11], [2.6, 5]],
    stern: [[8, 1.6], [9.9, 6], [14.6, 6.4], [11, 9.5], [12.1, 14.1], [8, 11.6], [3.9, 14.1], [5, 9.5], [1.4, 6.4], [6.1, 6]]
  };
  /** Symbol wie auf der Karte (KML_FORMEN in app.js), Mitte x, y, s = Punkt je Einheit des 16er-Rasters. */
  function pdfSymbol(seite, form, farbe, x, y, s) {
    const f = /^#[0-9a-f]{6}$/i.test(farbe || '') ? farbe : '#888888';
    const pt = ([a, b]) => [x + (a - 8) * s, y + (b - 8) * s];
    const kreis = r => Array.from({ length: 24 }, (_, i) => pt([8 + r * Math.cos(i / 24 * 2 * Math.PI), 8 + r * Math.sin(i / 24 * 2 * Math.PI)]));
    if (form === 'kreuz' || form === 'plus') {
      const l = form === 'kreuz' ? [[[3.6, 3.6], [12.4, 12.4]], [[12.4, 3.6], [3.6, 12.4]]] : [[[8, 2.6], [8, 13.4]], [[2.6, 8], [13.4, 8]]];
      for (const [farbeL, b] of [['#ffffff', 4.4], [f, 2.4]]) for (const z of l) seite.linie(z.map(pt), { farbe: farbeL, breite: b * s });
    } else if (form === 'ring') {
      for (const [farbeL, b] of [['#ffffff', 4.4], [f, 2.4]]) seite.linie(kreis(4.6), { farbe: farbeL, breite: b * s, schliessen: true });
    } else {
      const umriss = PDF_FORMEN[form] ? PDF_FORMEN[form].map(pt) : kreis(5);
      seite.linie(umriss, { farbe: '#ffffff', breite: 2 * s, schliessen: true });
      seite.linie(umriss, { farbe: null, fuellung: f });
    }
  }
  /** Lange Zeilen am Wortende umbrechen (Breite in Punkt). */
  function pdfUmbrechen(text, breite, groesse) {
    const zeilen = [];
    let z = '';
    for (const w of String(text).split(/\s+/)) {
      const t = z ? z + ' ' + w : w;
      if (z && pdfTextBreite(t, groesse) > breite) { zeilen.push(z); z = w; } else z = t;
    }
    if (z) zeilen.push(z);
    return zeilen;
  }
  async function ansichtPdf() {
    const knopf = $('.lz-pdf-los');
    knopf.disabled = true;
    knopf.textContent = 'PDF wird erstellt …';
    try {
      // Ein frisches Bild zeichnen und gleich danach abgreifen (der Puffer gilt nur bis zum nächsten)
      const fang = await new Promise(fertig => {
        pdfFang = () => {
          const c = document.createElement('canvas');
          c.width = flaeche.width; c.height = flaeche.height;
          const g = c.getContext('2d');
          g.fillStyle = '#ffffff';             // fürs Papier weiß statt des dunklen Viewer-Grunds
          g.fillRect(0, 0, c.width, c.height);
          g.drawImage(flaeche, 0, 0);
          const punkte = [], q = new THREE.Vector3();
          if (kmlAufl && kmlAufl.gruppe.visible) {
            for (const k of kmlAufl.pdfPunkte) {
              q.set(k.p.x, k.p.y, k.p.z * ueber).project(kamera);
              const fx = (q.x + 1) / 2, fy = (1 - q.y) / 2;
              if (q.z >= 1 || fx < 0 || fx > 1 || fy < 0 || fy > 1) continue;
              punkte.push({ ...k, fx, fy });
            }
          }
          // Übrige Schilder (Strecke, Straße, Messung) an ihrer Stelle im Bild
          const r = flaeche.getBoundingClientRect(), schilder = [];
          for (const el of marken.children) {
            if (el.hidden || el.classList.contains('kml')) continue;
            const b = el.getBoundingClientRect(), text = el.textContent.trim();
            if (!text || !b.width || getComputedStyle(el).display === 'none' || getComputedStyle(el).visibility === 'hidden') continue;
            const fx = (b.left + b.width / 2 - r.left) / r.width, fy = (b.top + b.height / 2 - r.top) / r.height;
            if (fx < 0 || fx > 1 || fy < 0 || fy > 1) continue;
            schilder.push({ text, fx, fy });
          }
          /* Auf den Inhalt zuschneiden: ohne das Weiß rundherum wird die Wolke auf dem Blatt größer */
          const px = g.getImageData(0, 0, c.width, c.height).data;
          let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
          for (let y = 0; y < c.height; y += 2) {
            for (let x = 0; x < c.width; x += 2) {
              const i = (y * c.width + x) * 4;
              if (px[i] + px[i + 1] + px[i + 2] < 750) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
            }
          }
          for (const k of [...punkte, ...schilder]) {
            x0 = Math.min(x0, k.fx * c.width); x1 = Math.max(x1, k.fx * c.width);
            y0 = Math.min(y0, k.fy * c.height); y1 = Math.max(y1, k.fy * c.height);
          }
          if (x1 <= x0 || y1 <= y0) { fertig({ c, punkte, schilder }); return; }
          const rand = 0.04 * Math.max(x1 - x0, y1 - y0);
          x0 = Math.max(0, Math.floor(x0 - rand)); y0 = Math.max(0, Math.floor(y0 - rand));
          x1 = Math.min(c.width, Math.ceil(x1 + rand)); y1 = Math.min(c.height, Math.ceil(y1 + rand));
          const zu = document.createElement('canvas');
          zu.width = x1 - x0; zu.height = y1 - y0;
          zu.getContext('2d').drawImage(c, x0, y0, zu.width, zu.height, 0, 0, zu.width, zu.height);
          const neuLage = k => ({ ...k, fx: (k.fx * c.width - x0) / zu.width, fy: (k.fy * c.height - y0) / zu.height });
          fertig({ c: zu, punkte: punkte.map(neuLage), schilder: schilder.map(neuLage) });
        };
        neu = true;
      });
      const jpeg = await new Promise(f => fang.c.toBlob(f, 'image/jpeg', 0.9));
      if (!jpeg) throw new Error('Bild');
      const dok = new PdfDokument({ titel: 'Festpunktübersicht' });
      const S = dok.seite(), [B, H] = [S.breite, S.hoehe], RAND = 28, LEG = 180;
      const TEXT = '#2c2c2a', FEIN = '#5f5e5a', RAHMEN = '#c9c7be';
      // Kopf
      S.text(RAND, RAND + 12, 'Festpunktübersicht', { groesse: 16, fett: true, farbe: TEXT });
      const datum = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
      const unter = [$('.lz-seite-unter').textContent, datum].filter(Boolean).join(' · ');
      S.text(RAND, RAND + 26, unter, { groesse: 8.5, farbe: FEIN });
      // Legende: je Symbol, Farbe und Gruppe ein Eintrag mit Anzahl
      const gruppen = new Map();
      for (const p of fang.punkte) {
        const k = p.form + '|' + p.farbe + '|' + p.gruppe;
        if (!gruppen.has(k)) gruppen.set(k, { ...p, n: 0 });
        gruppen.get(k).n++;
      }
      const sortiert = [...gruppen.values()].sort((a, b) => String(a.gruppe).localeCompare(String(b.gruppe), 'de', { numeric: true })).slice(0, 24);
      const anz = fang.punkte.length;
      const angaben = [
        anz ? `${anz} ${anz === 1 ? 'Punkt' : 'Punkte'} im Bild` : 'Keine KML-Punkte im Bild',
        kamera === orthoKamera ? 'Parallelprojektion, nicht maßstäblich' : 'Schrägansicht aus der 3D-Punktwolke, nicht maßstäblich',
        'Lage und Nummern aus der KML'
      ];
      /* Bild so groß es geht: Legende rechts (hohe Bilder) oder als Zeile darunter (breite Bilder —
       * rechts blieb unter dem Bild ein Drittel der Seite leer). Gewählt wird, was das Bild größer macht. */
      const fy0 = RAND + 38, unten = H - RAND - 30, ganz = B - 2 * RAND;
      const eintragB = g => 15 + pdfTextBreite(`${g.gruppe || 'KML-Punkt'} (${g.n})`, 8) + 16;
      let zeilen = 1, zx = 0;
      for (const g of sortiert) { const w = eintragB(g); if (zx && zx + w > ganz) { zeilen++; zx = 0; } zx += w; }
      const legH = 16 + zeilen * 13 + 14;
      const mRechts = Math.min((ganz - LEG - 14) / fang.c.width, (unten - fy0) / fang.c.height);
      const mUnten = Math.min(ganz / fang.c.width, (unten - fy0 - legH) / fang.c.height);
      const legUnten = mUnten > mRechts * 1.05;
      const masz = legUnten ? mUnten : mRechts, fw = legUnten ? ganz : ganz - LEG - 14;
      const bw = fang.c.width * masz, bh = fang.c.height * masz;
      const bx = RAND + (fw - bw) / 2, by = fy0;
      S.bild(dok.bild(new Uint8Array(await jpeg.arrayBuffer())), bx, by, bw, bh);
      S.rechteck(bx, by, bw, bh, { farbe: RAHMEN, breite: 0.6 });
      // Schilder und Nummern: erst die Hindernisse (Symbole, fremde Schilder), dann jede Nummer an den ersten freien Platz
      const SYM = 0.42, SYM_R = 5 * SYM + 1, GR = 6.5, HZ = GR + 2.4;
      const belegt = [];
      const frei = k => k.x >= bx + 1 && k.y >= by + 1 && k.x + k.w <= bx + bw - 1 && k.y + k.h <= by + bh - 1 &&
        !belegt.some(o => k.x < o.x + o.w && o.x < k.x + k.w && k.y < o.y + o.h && o.y < k.y + k.h);
      const pk = fang.punkte.map(p => ({ ...p, x: bx + p.fx * bw, y: by + p.fy * bh }));
      for (const p of pk) belegt.push({ x: p.x - SYM_R, y: p.y - SYM_R, w: 2 * SYM_R, h: 2 * SYM_R });
      const kasten = (x, y, text, fett) => {
        const w = pdfTextBreite(text, GR, fett) + 3;
        S.rechteck(x, y, w, HZ, { farbe: null, fuellung: '#ffffff' });
        S.text(x + 1.5, y + HZ - 2.4, text, { groesse: GR, fett, farbe: TEXT });
      };
      // Fremde Schilder nur, wo sie weder Symbole noch einander verdecken (Strecke 5200/5201 lagen übereinander)
      const schilder = [];
      for (const s of fang.schilder) {
        const w = pdfTextBreite(s.text, GR) + 3, k = { x: bx + s.fx * bw - w / 2, y: by + s.fy * bh - HZ / 2, w, h: HZ };
        if (!frei(k)) continue;
        belegt.push(k);
        schilder.push({ ...k, text: s.text });
      }
      const striche = [], nummern = [];
      for (const p of [...pk].sort((a, b) => a.y - b.y || a.x - b.x)) {
        if (!p.name) continue;
        const w = pdfTextBreite(p.name, GR, true) + 3;
        let platz = null;
        for (const st of [0, 1, 2, 3, 4, 5, 6, 8, 10]) {
          const d = SYM_R + 0.5 + st * 7;
          for (const [ox, oy] of [[d, -HZ / 2], [-d - w, -HZ / 2], [-w / 2, -d - HZ], [-w / 2, d], [d * 0.7, -d * 0.7 - HZ], [d * 0.7, d * 0.7], [-d * 0.7 - w, -d * 0.7 - HZ], [-d * 0.7 - w, d * 0.7]]) {
            const k = { x: p.x + ox, y: p.y + oy, w, h: HZ };
            if (frei(k)) { platz = { ...k, weit: st > 0 }; break; }
          }
          if (platz) break;
        }
        if (!platz) platz = { x: Math.min(p.x + SYM_R + 0.5, bx + bw - w - 1), y: p.y - HZ / 2, w, h: HZ, weit: false };
        belegt.push(platz);
        if (platz.weit) {
          const zx = Math.max(platz.x, Math.min(p.x, platz.x + w)), zy = Math.max(platz.y, Math.min(p.y, platz.y + HZ));
          striche.push([[p.x, p.y], [zx, zy]]);
        }
        nummern.push({ ...platz, text: p.name });
      }
      for (const l of striche) S.linie(l, { farbe: '#ffffff', breite: 1.4 });
      for (const l of striche) S.linie(l, { farbe: '#2c2c2a', breite: 0.5 });
      for (const s of schilder) kasten(s.x, s.y, s.text, false);
      for (const p of pk) pdfSymbol(S, p.form, p.farbe, p.x, p.y, SYM);
      for (const n of nummern) kasten(n.x, n.y, n.text, true);
      if (legUnten) {
        // Legende als Zeile unter dem Bild, Angaben darunter in einer Zeile
        let ly = by + bh + 16, lx = RAND;
        S.text(lx, ly, 'Legende', { groesse: 9, fett: true, farbe: TEXT });
        lx += pdfTextBreite('Legende', 9, true) + 12;
        const start = lx;
        for (const g of sortiert) {
          const w = eintragB(g);
          if (lx > start && lx + w > RAND + ganz) { lx = start; ly += 13; }
          pdfSymbol(S, g.form, g.farbe, lx + 5, ly - 2.8, 0.55);
          const t = S.text(lx + 15, ly, g.gruppe || 'KML-Punkt', { groesse: 8, farbe: TEXT });
          S.text(lx + 15 + t + 3, ly, `(${g.n})`, { groesse: 8, farbe: FEIN });
          lx += w;
        }
        S.text(RAND, ly + 14, angaben.join(' · '), { groesse: 7.5, farbe: FEIN });
      } else {
        // Legende rechts
        const lx = B - RAND - LEG;
        let ly = fy0 + 8;
        S.text(lx, ly, 'Legende', { groesse: 10, fett: true, farbe: TEXT });
        ly += 16;
        for (const g of sortiert) {
          pdfSymbol(S, g.form, g.farbe, lx + 5, ly - 2.8, 0.55);
          const zl = pdfUmbrechen(g.gruppe || 'KML-Punkt', LEG - 40, 8);
          zl.forEach((z, i) => S.text(lx + 15, ly + i * 10, z, { groesse: 8, farbe: TEXT }));
          S.text(lx + LEG, ly, String(g.n), { groesse: 8, farbe: FEIN, anker: 'end' });
          ly += 10 * zl.length + 4;
        }
        ly += 6;
        S.linie([[lx, ly], [lx + LEG, ly]], { farbe: RAHMEN, breite: 0.5 });
        ly += 14;
        for (const a of angaben) for (const z of pdfUmbrechen(a + '.', LEG, 7.5)) { S.text(lx, ly, z, { groesse: 7.5, farbe: FEIN }); ly += 10; }
      }
      // Fuß: Quellen (CC BY verlangt sie), Erzeugt mit
      const quellen = ($('.lz-fuss-lang') ? $('.lz-fuss-lang').textContent : '').replace(/\s*ⓘ/, '').trim();
      let qy = H - RAND - 14;
      for (const z of pdfUmbrechen(quellen, B - 2 * RAND - 90, 6.5).slice(0, 2)) { S.text(RAND, qy, z, { groesse: 6.5, farbe: FEIN }); qy += 8.5; }
      S.text(B - RAND, H - RAND - 14, 'Erstellt mit Topovo', { groesse: 6.5, farbe: FEIN, anker: 'end' });
      const zz = n => String(n).padStart(2, '0'), j = new Date();
      const name = `Festpunktuebersicht_${j.getFullYear()}-${zz(j.getMonth() + 1)}-${zz(j.getDate())}.pdf`;
      const blob = new Blob([await dok.bytes()], { type: 'application/pdf' });
      /* Am Handy erst „PDF fertig: Ansehen | Teilen | Speichern“ (03.12.2026 gewünscht — bis dahin ging es
       * gleich in den Teilen-Dialog, man sah das PDF nie), am Rechner als Download */
      const datei = new File([blob], name, { type: 'application/pdf' });
      if (!desktop.matches) pdfFertig = datei; else speichern(name, blob);
      pdfFertigZeigen();
    } catch (err) {
      console.warn(err);
      hinweis('Das PDF ließ sich nicht erstellen.');
    } finally {
      pdfFang = null;
      knopf.disabled = false;
      knopf.textContent = 'PDF erstellen';
    }
  }
  let pdfFertig = null;
  function pdfFertigZeigen() { const z = $('.lz-pdf-fertig'); if (z) z.hidden = !pdfFertig; }
  wurzel.querySelectorAll('[data-lzpdf]').forEach(b => b.addEventListener('click', () => {
    const f = pdfFertig;
    if (!f) return;
    if (b.dataset.lzpdf === 'ansehen') { if (window.topovoAnsehen) window.topovoAnsehen(f); else window.open(URL.createObjectURL(f), '_blank'); return; }
    if (b.dataset.lzpdf === 'speichern') { speichern(f.name, f); pdfFertig = null; pdfFertigZeigen(); return; }
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      navigator.share({ files: [f], title: 'Festpunktübersicht' }).then(() => { pdfFertig = null; pdfFertigZeigen(); }).catch(() => {});
    } else { speichern(f.name, f); pdfFertig = null; pdfFertigZeigen(); }
  }));
  if ($('.lz-pdf-los')) {
    if (typeof PdfDokument === 'undefined') $('.lz-pdf-teil').remove();
    else $('.lz-pdf-los').addEventListener('click', ansichtPdf);
  }

  /* ---------- Bedienung ---------- */
  const tafel = $('.lz-tafel'), einst = $('.lz-einst');
  /* Am Handy liegen Tafel, Messmenü, Regen und der Dialog der Limitbox übereinander: geht eins
   * davon auf, tritt der Dialog zurück (die Box selbst bleibt an). */
  function boxDialogWeg() {
    if (desktop.matches) return;
    const bd = $('.lz-box-dialog');
    bd.hidden = true;
    wurzel.classList.remove('box-offen');
    $('.lz-box-knopf').setAttribute('aria-expanded', 'false');
  }
  function tafelZeigen(an) {
    if (an) boxDialogWeg();
    tafel.hidden = !an;
    // Beim Schließen alles zuklappen (12.11.2026, so gewünscht) — beim nächsten Öffnen nur die Überschriften
    if (!an) tafel.querySelectorAll('details').forEach(x => { x.open = false; });
    einst.setAttribute('aria-expanded', String(an));
    einst.classList.toggle('is-on', an);
  }
  einst.addEventListener('click', () => {
    tafelZeigen(tafel.hidden);
    // Am Handy liegen Tafel und Messmenü übereinander: immer nur eins offen
    if (!tafel.hidden) { menueZeigen(false); regenTafelZeigen(false); }
  });
  let faerbungWahl = faerbung;
  wurzel.querySelectorAll('[data-faerbung]').forEach(b => b.addEventListener('click', async () => {
    faerbungWahl = b.dataset.faerbung;
    // Das Luftbild erst beim ersten Mal holen; bis es da ist, bleibt die alte Färbung stehen
    if (faerbungWahl === 'luftbild' && !luftbild && !(await luftbildLaden(b))) return;
    if (faerbungWahl !== b.dataset.faerbung || !laeuft) return;     // inzwischen anders gewählt oder geschlossen
    faerbung = b.dataset.faerbung;
    // Ohne Licht wäre die Normalenansicht eine graue Fläche
    if (faerbung === 'normalen' && lichtRegler.value < 100) { lichtRegler.value = 100; reglerZeigen(); }
    if (faerbung === 'weiss' && lichtRegler.value < 50) { lichtRegler.value = 80; reglerZeigen(); }
    // Die Intensität ist selbst ein Grauwert — Schatten darüber macht sie nur dunkler
    if (faerbung === 'intensitaet' && lichtRegler.value > 0) { lichtRegler.value = 0; reglerZeigen(); }
    wurzel.querySelectorAll('[data-faerbung]').forEach(x => x.classList.toggle('is-on', x === b));
    faerben();
  }));
  wurzel.querySelectorAll('[data-kamera]').forEach(b => b.addEventListener('click', () => {
    ansichtSetzen(b.dataset.kamera);
    wurzel.querySelectorAll('[data-kamera]').forEach(x => x.classList.toggle('is-on', x === b));
  }));
  wurzel.querySelectorAll('[data-grund]').forEach(b => b.addEventListener('click', () => {
    if (b.closest('.lz-tafel')) {
      wurzel.dataset.grund = b.dataset.grund;
      wurzel.querySelectorAll('.lz-tafel [data-grund]').forEach(x => x.classList.toggle('is-on', x === b));
    }
  }));
  const groesse = $('.lz-groesse'), edlRegler = $('.lz-edl'), lichtRegler = $('.lz-licht');
  /* Punktgröße am Anfang nach dem Abstand der Punkte: so groß, dass sich die
   * Scanreihen berühren — Lücken dazwischen zeichnete die Kantenschattierung
   * sonst ebenfalls als feine Linien. */
  const abstandPunkte = 1 / Math.sqrt(Math.max(0.01, n / (info.seite * info.seite)));
  /* Bis 4 m (vorher 1,5): Bei vier Kacheln ist nur jeder 80. Punkt da, rund 1,4 m
   * Abstand. Gemerkt wird die Größe im Verhältnis zum Punktabstand (groesseRel),
   * nicht in Metern — sonst bliebe eine bei einer Kachel gewählte Größe bei vier
   * Kacheln zu klein und umgekehrt. */
  const groesseAus = rel => String(Math.min(400, Math.max(5, Math.round(abstandPunkte * rel * 20) * 5)));
  groesse.value = groesseAus(1.25);
  const reglerZeigen = () => {
    material.uniforms.licht.value = lichtRegler.value / 100;
    $('.lz-licht-wert').textContent = `${lichtRegler.value} %`;
    material.uniforms.groesse.value = groesse.value / 100;
    $('.lz-groesse-wert').textContent = `${zahl(groesse.value / 100, 2)} m`;
    edl.uniforms.staerke.value = edlRegler.value / 100;
    $('.lz-edl-wert').textContent = `${edlRegler.value} %`;
    neu = true;
  };
  groesse.addEventListener('input', reglerZeigen);
  edlRegler.addEventListener('input', reglerZeigen);
  lichtRegler.addEventListener('input', reglerZeigen);
  if (!d.normalen && info.normalen) {
    const normKnopf = $('[data-faerbung="normalen"]'), weissKnopf = $('[data-faerbung="weiss"]'), lichtWert = lichtRegler.value;
    normKnopf.disabled = weissKnopf.disabled = lichtRegler.disabled = true;
    lichtRegler.value = 0;
    info.normalen.then(a => {
      if (!laeuft || !a) return;
      geo.attributes.normale.array.set(a);
      geo.attributes.normale.needsUpdate = true;
      normKnopf.disabled = weissKnopf.disabled = lichtRegler.disabled = false;
      // Der gemerkte Schatten kam oben nicht an, solange der Regler gesperrt war
      lichtRegler.value = Number.isFinite(gemerkt.licht) ? gemerkt.licht : lichtWert;
      reglerZeigen();
      if (faerbung === 'neigung') faerben();
    }, err => console.warn(err));
  }
  /* Nordpfeil: Tipp dreht die Kamera um die Hochachse, bis Norden oben ist (Neigung und Abstand bleiben,
   * gleitend in 0,4 s); zeigt er schon nach Norden, kommt die Startansicht. */
  let nordDreh = null;
  $('.lz-heim').addEventListener('click', () => {
    const o = kamera.position.clone().sub(steuerung.target);
    const r = Math.hypot(o.x, o.y);
    const w = Math.atan2(o.x, -o.y);                 // 0 = Kamera südlich vom Ziel, Blick nach Norden
    if (r < 1e-6 || Math.abs(w) < 0.01) { nordDreh = null; heim(); neu = true; return; }
    nordDreh = { w0: w, t0: performance.now(), r, z: o.z };
  });
  function nordDrehSchritt() {
    if (!nordDreh) return;
    const t = Math.min(1, (performance.now() - nordDreh.t0) / 400), e = 1 - (1 - t) ** 3;
    const w = nordDreh.w0 * (1 - e);
    kamera.position.set(steuerung.target.x + nordDreh.r * Math.sin(w), steuerung.target.y - nordDreh.r * Math.cos(w), steuerung.target.z + nordDreh.z);
    neu = true;
    if (t >= 1) nordDreh = null;
  }
  steuerung.addEventListener('start', () => { nordDreh = null; });
  /* Die Nadel als echter Körper (Doppelpyramide: Spitzen N/S, Flanken O/W, Grat oben/unten) in einem eigenen kleinen
   * Renderer im Knopf. Ihre Kamera blickt aus derselben Richtung wie die große, das Licht hängt an der Kamera
   * (gleichbleibende Schattierung). Ohne WebGL bleibt der Knopf leer, der Tipp geht trotzdem. */
  const nordBild = $('.lz-nord-bild');
  let nordR = null, nordSzene = null, nordKam = null;
  nordBild.width = nordBild.height = Math.round(36 * Math.min(window.devicePixelRatio || 1, 3));
  try {
    nordR = new THREE.WebGLRenderer({ canvas: nordBild, alpha: true, antialias: true });
    nordR.setPixelRatio(1);
    nordR.setSize(nordBild.width, nordBild.height, false);
    nordSzene = new THREE.Scene();
    nordKam = new THREE.OrthographicCamera(-1.04, 1.04, 1.04, -1.04, 0.1, 10);
    nordKam.up.set(0, 0, 1);
    const licht = new THREE.DirectionalLight(0xffffff, 2.2);
    licht.position.set(-1.2, 1.6, 3);
    nordKam.add(licht);
    nordSzene.add(nordKam, new THREE.AmbientLight(0xffffff, 0.9));
    const L = 1, W = 0.3, H = 0.2;
    const N = [0, L, 0], S = [0, -L, 0], O = [W, 0, 0], Wp = [-W, 0, 0], Ob = [0, 0, H], Un = [0, 0, -H];
    const flaechen = (spitze, a, b) => [...spitze, ...a, ...Ob, ...spitze, ...Ob, ...b, ...spitze, ...b, ...Un, ...spitze, ...Un, ...a];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...flaechen(N, Wp, O), ...flaechen(S, O, Wp)], 3));
    g.computeVertexNormals();
    g.addGroup(0, 12, 0); g.addGroup(12, 12, 1);
    const mat = farbe => new THREE.MeshStandardMaterial({ color: farbe, flatShading: true, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
    nordSzene.add(new THREE.Mesh(g, [mat('#3d8fd8'), mat('#d9dde3')]));
  } catch (err) { console.warn(err); nordR = null; }
  function nordSetzen() {
    if (!nordR) return;
    nordKam.quaternion.copy(kamera.quaternion);
    nordKam.position.set(0, 0, 4).applyQuaternion(kamera.quaternion);
    nordR.render(nordSzene, nordKam);
  }
  function nordEntsorgen() {
    if (!nordR) return;
    nordSzene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach(m => m.dispose()); });
    nordR.dispose(); nordR.forceContextLoss(); nordR = null;
  }

  /* Darstellung Punkte | Gelände: Im Gelände zeigt die Fläche den Boden, seine Punkte fallen
   * weg (bodenAus); Bäume, Häuser und der Rest bleiben Punkte und folgen den Klassen. */
  const darstKnoepfe = wurzel.querySelectorAll('[data-darstellung]');
  if (gelaende) $('.lz-darstellung').hidden = false;
  function darstellungSetzen(art) {
    if (!gelaende) return;
    darstellung = art;
    darstKnoepfe.forEach(b => b.classList.toggle('is-on', b.dataset.darstellung === art));
    // Zeigt der Regen gerade sein eigenes Geländemodell, bleibt dieses aus
    const regenGel = regen && regenAnsicht !== 'punkte';
    gelaende.visible = art === 'gelaende' && !regenGel;
    material.uniforms.bodenAus.value = art === 'gelaende' ? 1 : 0;
    $('.lz-darstellung').title = art === 'gelaende' ? `Gelände aus den Bodenpunkten, Raster ${zahl(G.zelle, G.zelle % 1 ? 1 : 0)} m` : '';
    neu = true;
  }
  darstKnoepfe.forEach(b => b.addEventListener('click', () => darstellungSetzen(b.dataset.darstellung)));
  /* Effekte, frei kombinierbar */
  const effekte = { verdeckung: false, kugeln: false, linien: false };
  wurzel.querySelectorAll('[data-effekt]').forEach(b => b.addEventListener('click', () => {
    const art = b.dataset.effekt, an = effekte[art] = !effekte[art];
    b.classList.toggle('is-on', an);
    b.setAttribute('aria-pressed', String(an));
    if (art === 'linien') hoehenlinienZeigen(an);
    // An oder aus zeigt der Knopf selbst (Ton in Ton); nur die Höhenlinien nennen ihren Abstand
    const zusatz = b.querySelector('small');
    if (zusatz) zusatz.textContent = an && art === 'linien' ? hoehenlinienText() : '';
    if (art === 'verdeckung') edl.uniforms.verdeckung.value = an ? 1 : 0;
    if (art === 'kugeln') {
      // Tiefe schreiben nur bei den Kugeln — sonst bleibt die frühe Tiefenprüfung der Grafikkarte an
      material.defines = an ? { KUGELN: '' } : {};
      material.needsUpdate = true;
    }
    neu = true;
  }));

  /* ---------- Antippen: Punkt im Bild suchen ----------
   * Ohne Raycaster über alle Punkte der Szene: die sichtbaren Punkte auf den
   * Schirm rechnen und den nächsten im Umkreis von 10 Bildpunkten nehmen —
   * bei gleicher Nähe den vorderen. Rund 20 ms für eine Million Punkte. */
  const mvp = new THREE.Matrix4();
  /* Auf der Fläche (Darstellung „Gelände“): den Sehstrahl in Schritten einer halben Zelle
   * entlang, bis er unter das Raster taucht, dann halbieren. Gibt den Punkt (lokal, z ohne
   * Überhöhung) oder null. */
  const strahl = new THREE.Raycaster();
  /** Liegt der Punkt (lokal, z ohne Überhöhung) von der Kamera aus hinter der Fläche? Für die
   *  Schilder der Auflagen in der Darstellung „Gelände“: höchstens 150 Proben entlang des Blicks. */
  const blick = new THREE.Vector3();
  function hinterHang(p) {
    let dx, dy, dz;
    if (kamera === orthoKamera) {
      kamera.getWorldDirection(blick);
      dx = -blick.x; dy = -blick.y; dz = -blick.z / ueber;
      const h = Math.hypot(dx, dy) || 1e-9, l = info.seite * 1.5 / h;
      dx *= l; dy *= l; dz *= l;
    } else {
      const c = kamera.position;
      dx = c.x - p.x; dy = c.y - p.y; dz = c.z / ueber - p.z;
    }
    const weit = Math.hypot(dx, dy);
    if (weit < 3) return false;
    const n = Math.min(150, Math.ceil(weit / G.zelle));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (t * weit < 3) continue;          // die ersten Meter: der Punkt liegt selbst auf dem Boden
      const h = gelaendeHoehe(p.x + dx * t, p.y + dy * t);
      if (h > p.z + dz * t + 0.5) return true;
    }
    return false;
  }
  function gelaendeAn(x, y) {
    if (!gelaende || !gelaende.visible) return null;
    strahl.setFromCamera(new THREE.Vector2(x, y), kamera);
    const { origin: o, direction: r } = strahl.ray;
    // Nur im Kasten des Rasters suchen
    const lo = [G.x0, G.y0, -1], hi = [G.x0 + G.nx * G.zelle, G.y0 + G.ny * G.zelle, (hoch + 1) * ueber];
    let t0 = 0, t1 = Infinity;
    for (let a = 0; a < 3; a++) {
      const oa = [o.x, o.y, o.z][a], ra = [r.x, r.y, r.z][a];
      if (Math.abs(ra) < 1e-12) { if (oa < lo[a] || oa > hi[a]) return null; continue; }
      let ta = (lo[a] - oa) / ra, tb = (hi[a] - oa) / ra;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    }
    if (!(t0 < t1)) return null;
    const unter = t => {
      const x = o.x + r.x * t, y = o.y + r.y * t, h = gelaendeHoehe(x, y);
      return h === h && o.z + r.z * t <= h * ueber && boxZeigt(x, y, h);
    };
    const schritt = G.zelle * 0.5;
    let vor = t0;
    for (let t = t0; t <= t1; t += schritt) {
      if (unter(t)) {
        let a = vor, b = t;
        for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (unter(m)) b = m; else a = m; }
        const px = o.x + r.x * b, py = o.y + r.y * b;
        return new THREE.Vector3(px, py, gelaendeHoehe(px, py));
      }
      vor = t;
    }
    return null;
  }
  function punktAn(cx, cy) {
    const r = flaeche.getBoundingClientRect();
    const x = (cx - r.left) / r.width * 2 - 1, y = -((cy - r.top) / r.height * 2 - 1);
    mvp.multiplyMatrices(kamera.projectionMatrix, kamera.matrixWorldInverse);
    const m = mvp.elements, tz = kamera.matrixWorldInverse.elements, px = 2 / r.width, py = 2 / r.height, tol = 10;
    let best = -1, bestWert = Infinity;
    const bodenWeg = gelaende && gelaende.visible;
    const aufFlaeche = gelaendeAn(x, y);
    for (let i = 0; i < n; i++) {
      if (!masken[d.klasse[i] & 31]) continue;
      if (bodenWeg && BODEN.has(d.klasse[i])) continue;
      if (box.an && !boxZeigt(d.xyz[3 * i], d.xyz[3 * i + 1], d.xyz[3 * i + 2])) continue;
      const a = d.xyz[3 * i], b = d.xyz[3 * i + 1], c = d.xyz[3 * i + 2] * ueber;
      const w = m[3] * a + m[7] * b + m[11] * c + m[15];
      if (w <= 0) continue;
      const sx = (m[0] * a + m[4] * b + m[8] * c + m[12]) / w;
      const sy = (m[1] * a + m[5] * b + m[9] * c + m[13]) / w;
      const dx = (sx - x) / px, dy = (sy - y) / py, q = dx * dx + dy * dy;
      if (q > tol * tol) continue;
      // Bei gleicher Nähe der vordere. Orthografisch ist w immer 1, deshalb die Tiefe aus der Kamera
      const wert = q - (tz[2] * a + tz[6] * b + tz[10] * c + tz[14]) * 0.05;
      if (wert < bestWert) { bestWert = wert; best = i; }
    }
    const punkt = best < 0 ? null : new THREE.Vector3(d.xyz[3 * best], d.xyz[3 * best + 1], d.xyz[3 * best + 2]);
    if (!aufFlaeche) return punkt;
    if (!punkt) return aufFlaeche;
    // Beides getroffen (Baum über dem Gelände): das vordere
    const weit = p => kamera.position.distanceTo(new THREE.Vector3(p.x, p.y, p.z * ueber));
    return weit(punkt) < weit(aufFlaeche) - 0.3 ? punkt : aufFlaeche;
  }

  /* ---------- Messen: Distanz, Fläche, Höhe ----------
   * Wie die Messwerkzeuge von Potree im PW-Viewer: Distanz ist ein Linienzug
   * mit der Länge je Abschnitt und der Summe, Fläche ein geschlossener Zug mit
   * Seitenlängen und waagerechter Fläche, Höhe der Unterschied zweier Punkte —
   * waagerechte Linie oben vom höheren, senkrechte hinunter zum tieferen, Δh daneben. Eine
   * Messung läuft in der Leiste unten (Zurück, Fertig); die Art bleibt an, bis
   * man sie mit × beendet. Linien in der Messfarbe von Topovo (--warn).
   * Gerechnet in UTM32 und NHN: die Punkte stehen relativ zu d.mitte und d.zMin. */
  const MESS = {
    distanz: { titel: 'Distanz', min: 2, hinweis: 'Punkte antippen — Fertig schließt den Linienzug ab.' },
    flaeche: { titel: 'Fläche', min: 3, hinweis: 'Eckpunkte antippen — Fertig oder Tipp auf den ersten Punkt schließt sie.' },
    hoehe: { titel: 'Höhe', min: 2, hinweis: 'Zwei Punkte antippen, etwa Fuß und Krone einer Böschung.' }
  };
  // Immer das helle Messorange der App (--warn im Dunkelmodus): Der Grund ist stets dunkel,
  // das dunklere Orange des hellen Modus ging auf braunem Boden unter
  const messFarbe = () => new THREE.Color('#ff9f0a');
  const kugelGeo = new THREE.SphereGeometry(1, 14, 10);
  const kugelMat = new THREE.MeshBasicMaterial({ color: messFarbe(), depthTest: false });
  const linieMat = new THREE.LineBasicMaterial({ color: messFarbe(), depthTest: false });
  const strichMat = new THREE.LineDashedMaterial({ color: messFarbe(), depthTest: false, dashSize: 0.6, gapSize: 0.4 });
  const kugeln = [];
  const messungen = [];          // { teile: [Object3D], schilder: [{ p, el }] }
  let messArt = null, offen = null, zuletzt = null;   // zuletzt: die eben abgeschlossene, ihr Wert bleibt in der Leiste
  const marken = $('.lz-marken'), leiste = $('.lz-leiste'), menue = $('.lz-mess-menue');
  const loeschen = $('.lz-loeschen');

  const ost = x => (x + d.mitte[0]).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
  const nord = y => (y + d.mitte[1]).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
  const nhn = z => zahl(z + d.zMin);

  function kugel(p) {
    const k = new THREE.Mesh(kugelGeo, kugelMat);
    k.position.copy(p);
    messSzene.add(k);
    kugeln.push(k);
    return k;
  }
  function linie(punkte, { zu = false, gestrichelt = false } = {}) {
    const g = new THREE.BufferGeometry().setFromPoints(punkte);
    const l = zu ? new THREE.LineLoop(g, linieMat) : new THREE.Line(g, gestrichelt ? strichMat : linieMat);
    if (gestrichelt) l.computeLineDistances();
    messSzene.add(l);
    return l;
  }
  // lage: wohin das Schild vom Punkt aus rückt — darüber, darunter oder rechts daneben
  const LAGE = { mitte: 'translate(-50%, -50%)', gipfel: 'translate(-50%, -100%)', oben: 'translate(-50%, -125%)', unten: 'translate(-50%, 35%)', rechts: 'translate(12px, -50%)' };
  function schild(p, html, art = '', lage = 'oben') {
    const el = document.createElement('div');
    el.className = 'lz-marke' + (art ? ' ' + art : '');
    el.innerHTML = html;
    marken.appendChild(el);
    return { p: p.clone(), el, lage: LAGE[lage] };
  }
  function wegNehmen(m) {
    for (const t of m.teile) {
      messSzene.remove(t);
      const i = kugeln.indexOf(t);
      if (i >= 0) kugeln.splice(i, 1);
      if (t.geometry && t.geometry !== kugelGeo) t.geometry.dispose();
    }
    for (const s of m.schilder) s.el.remove();
    m.teile = []; m.schilder = [];
  }

  /** Zeichnet die laufende oder fertige Messung aus ihren Punkten neu. */
  function zeichnen(m) {
    wegNehmen(m);
    const p = m.punkte;
    for (const q of p) m.teile.push(kugel(q));
    let wert = '';
    if (m.art === 'hoehe' && p.length === 2) {
      const [tief, hoch] = p[0].z <= p[1].z ? p : [p[1], p[0]];
      /* Waagerecht oben vom höheren Punkt bis über den tieferen, dort senkrecht
       * hinunter — so steht Δh am tieferen Punkt (so gewünscht, 04.11.2026). */
      const ecke = new THREE.Vector3(tief.x, tief.y, hoch.z);
      const dh = hoch.z - tief.z, waag = Math.hypot(hoch.x - tief.x, hoch.y - tief.y);
      m.teile.push(linie([hoch, ecke], { gestrichelt: true }), linie([ecke, tief]));
      m.schilder.push(schild(ecke.clone().add(tief).multiplyScalar(0.5), `<b>Δh ${zahl(dh)} m</b>`, 'gross', 'rechts'));
      m.schilder.push(schild(hoch, `H ${nhn(hoch.z)}`), schild(tief, `H ${nhn(tief.z)}`, '', 'unten'));
      wert = `Δh ${zahl(dh)} m · waagerecht ${zahl(waag)} m · Neigung ${waag ? zahl(dh / waag * 100, 1) : '–'} %`;
    } else if (p.length === 1) {
      m.schilder.push(schild(p[0], `H ${nhn(p[0].z)}`));
      wert = `H ${nhn(p[0].z)} m · E ${ost(p[0].x)} · N ${nord(p[0].y)}`;
    } else if (p.length > 1) {
      const zu = m.art === 'flaeche' && m.fertig;
      m.teile.push(linie(p, { zu }));
      const seiten = zu ? p.length : p.length - 1;
      let summe = 0;
      for (let i = 0; i < seiten; i++) {
        const a = p[i], b = p[(i + 1) % p.length], l = a.distanceTo(b);
        summe += l;
        m.schilder.push(schild(a.clone().add(b).multiplyScalar(0.5), `${zahl(l)} m`));
      }
      if (m.art === 'flaeche' && p.length >= 3) {
        let f = 0;
        const mitte = new THREE.Vector3();
        p.forEach((a, i) => { const b = p[(i + 1) % p.length]; f += a.x * b.y - b.x * a.y; mitte.add(a); });
        mitte.divideScalar(p.length);
        f = Math.abs(f) / 2;
        if (zu) m.schilder.push(schild(mitte, `<b>${zahl(f)} m²</b>`, 'gross'));
        wert = `${zahl(f)} m² · Umfang ${zahl(summe + (zu ? 0 : p[p.length - 1].distanceTo(p[0])))} m`;
      } else {
        if (seiten > 1) m.schilder.push(schild(p[p.length - 1], `<b>Σ ${zahl(summe)} m</b>`, 'gross'));
        const dh = p[p.length - 1].z - p[0].z;
        wert = `${zahl(summe)} m · Δh Anfang–Ende ${dh >= 0 ? '+' : '−'}${zahl(Math.abs(dh))} m`;
      }
    }
    m.wert = wert;
    neu = true;
  }

  function leisteZeigen() {
    leiste.hidden = !messArt;
    $('.lz-messen').classList.toggle('is-on', !!messArt);
    if (!messArt) return;
    const def = MESS[messArt], n = offen ? offen.punkte.length : 0;
    $('.lz-mess-titel').textContent = def.titel;
    const wert = offen ? offen.wert : zuletzt && zuletzt.art === messArt ? zuletzt.wert : '';
    $('.lz-mess-wert').textContent = wert;
    $('.lz-mess-wert').hidden = !wert;
    $('.lz-mess-hinweis').textContent = def.hinweis;
    $('.lz-zurueck').disabled = !n;
    $('.lz-fertig').disabled = n < def.min || messArt === 'hoehe';
    $('.lz-fertig').hidden = messArt === 'hoehe';
  }

  function abschliessen() {
    if (!offen || offen.punkte.length < MESS[offen.art].min) return;
    offen.fertig = true;
    zeichnen(offen);
    messungen.push(offen);
    zuletzt = offen;
    offen = null;
    loeschen.disabled = false;
    leisteZeigen();
  }
  function messArtSetzen(art) {
    if (offen) { wegNehmen(offen); offen = null; }
    messArt = art;
    menue.querySelectorAll('[data-mess]').forEach(b => b.classList.toggle('is-on', b.dataset.mess === art));
    leisteZeigen();
    neu = true;
  }
  function menueZeigen(an) {
    if (desktop.matches) an = true;          // in der Leiste steht die Wahl immer da
    else if (an) { tafelZeigen(false); regenTafelZeigen(false); boxDialogWeg(); }
    menue.hidden = !an;
    $('.lz-messen').setAttribute('aria-expanded', String(an));
  }
  $('.lz-messen').addEventListener('click', () => menueZeigen(menue.hidden));
  menue.querySelectorAll('[data-mess]').forEach(b => b.addEventListener('click', () => { messArtSetzen(b.dataset.mess); menueZeigen(false); }));
  $('.lz-mess-ende').addEventListener('click', () => messArtSetzen(null));
  $('.lz-fertig').addEventListener('click', abschliessen);
  $('.lz-zurueck').addEventListener('click', () => {
    if (!offen) return;
    offen.punkte.pop();
    if (offen.punkte.length) zeichnen(offen); else { wegNehmen(offen); offen = null; }
    leisteZeigen();
  });
  loeschen.addEventListener('click', () => {
    if (offen) { wegNehmen(offen); offen = null; }
    for (const m of messungen) wegNehmen(m);
    messungen.length = 0;
    zuletzt = null;
    loeschen.disabled = true;
    menueZeigen(false);
    leisteZeigen();
    neu = true;
  });

  function messTipp(p) {
    // Ein Tipp auf einen Messpunkt kommt hier nicht an: den greift das Ziehen (zugEnde)
    if (!offen) offen = { art: messArt, punkte: [], teile: [], schilder: [], fertig: false, wert: '' };
    offen.punkte.push(p);
    zeichnen(offen);
    if (messArt === 'hoehe' && offen.punkte.length === 2) abschliessen();
    leisteZeigen();
  }

  /* Messpunkte verschieben, wie in Potree: einen Punkt greifen (bis 18 Bildpunkte
   * daneben), ziehen — er rastet auf dem Laserpunkt unter dem Finger ein, und die
   * Messung rechnet sich mit. Greift vor OrbitControls (Einfangphase an der
   * Wurzel), damit die Ansicht dabei stillsteht. Gesucht wird höchstens einmal
   * je Bild; das Suchen kostet bei einer Million Punkte rund 20 ms. */
  function messpunktAn(cx, cy) {
    const r = flaeche.getBoundingClientRect();
    let best = null, bestAbstand = 18;
    for (const m of offen ? [...messungen, offen] : messungen) {
      m.punkte.forEach((q, i) => {
        v.copy(welt(q)).project(kamera);
        if (v.z >= 1) return;
        const a = Math.hypot((v.x + 1) / 2 * r.width + r.left - cx, (1 - v.y) / 2 * r.height + r.top - cy);
        if (a < bestAbstand) { bestAbstand = a; best = { m, i }; }
      });
    }
    return best;
  }
  /* ---------- Limitbox (11.11.2026, so gewünscht: Box mit Griffen) ----------
   * Wie die Clip-Box in Potree: ein Quader, um die Hochachse drehbar. „Innen“ zeigt nur, was
   * darin liegt, „Außen“ blendet es aus — im Shader für Punkte und Gelände (boxModus), beim
   * Antippen und Messen über boxZeigt. Griffe: je Seite einer (weiß, zieht die Seite), oben
   * und unten (Höhe), in der Mitte verschieben (blau), außen an der Ostseite drehen (blau, Ring).
   * Lage in Ansichtskoordinaten ohne Überhöhung (z über zMin). Wird nicht gemerkt — die Box
   * gehört zum Ausschnitt. */
  const box = { an: 0, mitte: new THREE.Vector3(), halb: new THREE.Vector3(), winkel: 0, griffe: true };
  const boxGruppe = new THREE.Group(), boxGriffe = [];
  boxGruppe.visible = false;
  messSzene.add(boxGruppe);
  const boxLinieMat = new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.85 });
  const boxLinien = new THREE.LineSegments(new THREE.BufferGeometry(), boxLinieMat);
  boxLinien.renderOrder = 8;
  boxGruppe.add(boxLinien);
  // Flächen ganz leicht getönt, damit der Quader als Körper lesbar ist (Kanten allein flimmern im Punktgewirr)
  const boxFlaeche = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff,
    transparent: true, opacity: 0.06, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  boxFlaeche.renderOrder = 7;
  boxGruppe.add(boxFlaeche);
  /* Griffe als runde Knöpfe aus Glas über dem Bild (HTML in .lz-marken, gesetzt in bild()), mit
   * Symbol: Doppelpfeil entlang der Achse, die sie ziehen (dreht sich mit der Ansicht), Kreuz zum
   * Verschieben, Kreispfeil zum Drehen. Getroffen wird über die Lage im Bild, nicht über das Element. */
  const GRIFF_IK = {
    // Kurzer Schaft, gefüllte Spitzen: bleibt gedreht sauber und hält Abstand zum Ring (04.12.2026)
    pfeil: '<path d="M8 12h8"/><path class="spitze" d="M5 12l4-3.2v6.4zM19 12l-4-3.2v6.4z"/>',
    mitte: '<path d="M12 3.5v17M3.5 12h17M9.5 6 12 3.5 14.5 6M9.5 18l2.5 2.5 2.5-2.5M6 9.5 3.5 12 6 14.5M18 9.5l2.5 2.5-2.5 2.5"/>',
    drehen: '<path d="M18.5 12a6.5 6.5 0 1 1-1.9-4.6"/><path d="M17.5 3.8v3.9h-3.9"/>'
  };
  // art: x/y/z mit Vorzeichen (Seite ziehen), mitte (verschieben), drehen
  const GRIFFE = [['x', 1], ['x', -1], ['y', 1], ['y', -1], ['z', 1], ['z', -1], ['mitte', 0], ['drehen', 0]];
  for (const [art, vz] of GRIFFE) {
    const el = document.createElement('div');
    el.className = 'lz-griff' + (art === 'mitte' || art === 'drehen' ? ' tun' : '');
    el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${GRIFF_IK[art === 'mitte' || art === 'drehen' ? art : 'pfeil']}</svg>`;
    el.hidden = true;
    marken.appendChild(el);
    boxGriffe.push({ userData: { art, vz }, position: new THREE.Vector3(), el });
  }
  /* Seitengriffe als Pfeile in 3D (04.12.2026, so gewünscht: „statisch an der Box“): je Seite ein Pfeil, der
   * aus der Fläche nach außen zeigt und mit der Box dreht. Auf dem Schirm gleich lang (PFEIL_PX), perspektivisch
   * verkürzt; bei einer dünnen Scheibe zeigen die beiden Tiefenpfeile in entgegengesetzte Richtungen, decken
   * sich also nicht. Weiß mit dunklem Rand, gezogen blau. Getroffen wird über die Mitte des Pfeils im Bild.
   * Eigene Gruppe mit scale.z = 1/ueber, damit die Überhöhung der messSzene die Pfeile nicht verzerrt. */
  const PFEIL_PX = 34, PFEIL_LUECKE = 0.2;
  const pfeilGruppe = new THREE.Group();
  boxGruppe.add(pfeilGruppe);
  const pfeilTeile = (rS, rK, l0, lS, lK) => {
    const schaft = new THREE.CylinderGeometry(rS, rS, lS, 16);
    schaft.translate(0, l0 + lS / 2, 0);
    const kopf = new THREE.ConeGeometry(rK, lK, 24);
    kopf.translate(0, l0 + lS + lK / 2, 0);
    return [schaft, kopf];
  };
  const pfeilInnen = pfeilTeile(0.055, 0.2, 0, 0.58, 0.42), pfeilRand = pfeilTeile(0.1, 0.27, -0.05, 0.6, 0.52);
  const pfeilMatRand = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false });
  for (const g of boxGriffe) {
    const { art } = g.userData;
    if (art !== 'x' && art !== 'y' && art !== 'z') continue;
    g.el.style.visibility = 'hidden';           // nur noch Merker für sichtbar/gegriffen, gezeichnet wird in 3D
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false, transparent: true });
    const pfeil = new THREE.Group();
    for (const geo of pfeilRand) { const m = new THREE.Mesh(geo, pfeilMatRand); m.renderOrder = 9; pfeil.add(m); }
    for (const geo of pfeilInnen) { const m = new THREE.Mesh(geo, mat); m.renderOrder = 10; pfeil.add(m); }
    pfeilGruppe.add(pfeil);
    g.pfeil = pfeil; g.pfeilMat = mat; g.mitteW = new THREE.Vector3();
  }
  /* Drehen (04.12.2026, so gewünscht): waagrechter Ring um den Fuß des Hochpfeils statt eines Knopfs daneben.
   * Hellblau wie Verschieben; getroffen wird nahe am Ring im Bild (g.ringPx), nicht an einem Punkt. */
  const RING_TEILE = 32;
  const ringGriff = boxGriffe.find(g => g.userData.art === 'drehen');
  {
    const ring = new THREE.Group();
    const rand = new THREE.Mesh(new THREE.TorusGeometry(1, 0.13, 10, 64), pfeilMatRand);
    rand.renderOrder = 9;
    const mat = new THREE.MeshBasicMaterial({ color: 0x8cc4f2, depthTest: false, depthWrite: false, transparent: true });
    const kern = new THREE.Mesh(new THREE.TorusGeometry(1, 0.075, 10, 64), mat);
    kern.renderOrder = 10;
    ring.add(rand, kern);
    pfeilGruppe.add(ring);
    ringGriff.ring = ring; ringGriff.pfeilMat = mat; ringGriff.ringR = 0;
    ringGriff.el.style.visibility = 'hidden';
  }
  const Y_ACHSE = new THREE.Vector3(0, 1, 0);
  /** Pfeile an ihre Fläche, Länge nach Schirm; merkt die Mitte jedes Pfeils in Weltlage (g.mitteW). */
  function pfeileSetzen() {
    pfeilGruppe.scale.z = 1 / ueber;
    pfeilGruppe.visible = box.griffe;
    const hoehe = renderer.domElement.clientHeight || 1;
    for (const g of boxGriffe) {
      if (!g.pfeil) continue;
      const fuss = welt(g.position);
      const mPx = kamera === orthoKamera ? (orthoKamera.top - orthoKamera.bottom) / orthoKamera.zoom / hoehe
        : 2 * kamera.position.distanceTo(fuss) * Math.tan(kamera.fov * Math.PI / 360) / hoehe;
      const L = PFEIL_PX * mPx, dir = boxAchse(g.userData.art).multiplyScalar(g.userData.vz);
      const start = fuss.clone().addScaledVector(dir, L * PFEIL_LUECKE);
      g.pfeil.position.copy(start);
      g.pfeil.quaternion.setFromUnitVectors(Y_ACHSE, dir);
      g.pfeil.scale.setScalar(L);
      g.mitteW.copy(start).addScaledVector(dir, L * 0.5);
      g.pfeilMat.color.set(boxZug && boxZug.g === g ? 0x55a5e7 : 0xffffff);
      g.pfeil.visible = true;                   // hinter der Kamera blendet bild() ihn wieder aus
    }
    // Ring: Halbmesser ⅝ der Pfeillänge, liegt auf der Deckfläche
    const fuss = welt(ringGriff.position);
    const mPx = kamera === orthoKamera ? (orthoKamera.top - orthoKamera.bottom) / orthoKamera.zoom / hoehe
      : 2 * kamera.position.distanceTo(fuss) * Math.tan(kamera.fov * Math.PI / 360) / hoehe;
    ringGriff.ringR = PFEIL_PX * mPx * 0.625;
    ringGriff.ring.position.copy(fuss);
    ringGriff.ring.scale.setScalar(ringGriff.ringR);
    ringGriff.ring.visible = true;
    ringGriff.pfeilMat.color.set(boxZug && boxZug.g === ringGriff ? 0x55a5e7 : 0x8cc4f2);
  }
  // Beim Ziehen: Länge der gezogenen Seite bzw. Winkel neben dem Griff
  const griffWert = document.createElement('div');
  griffWert.className = 'lz-marke gross lz-griff-wert';
  griffWert.hidden = true;
  marken.appendChild(griffWert);
  const boxAchse = (a, w = box.winkel) => a === 'x' ? new THREE.Vector3(Math.cos(w), Math.sin(w), 0)
    : a === 'y' ? new THREE.Vector3(-Math.sin(w), Math.cos(w), 0) : new THREE.Vector3(0, 0, 1);
  /** Lage eines Griffs (lokal). */
  function griffLage(g) {
    const { art, vz } = g.userData, m = box.mitte.clone();
    if (art === 'x' || art === 'y') return m.add(boxAchse(art).multiplyScalar(vz * box.halb[art]));
    // Höhe mittig auf Deck- und Bodenfläche (04.12.2026, so gewünscht; vorher an der Südwest-Kante)
    if (art === 'z') return m.add(new THREE.Vector3(0, 0, vz * box.halb.z));
    // Drehen: Ring um den Fuß des Hochpfeils, also auch Mitte der Deckfläche
    if (art === 'drehen') return m.add(new THREE.Vector3(0, 0, box.halb.z));
    return m;
  }
  function boxZeichnen() {
    const ecken = [];
    for (const sz of [-1, 1]) for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ecken.push(box.mitte.clone().add(boxAchse('x').multiplyScalar(sx * box.halb.x))
        .add(boxAchse('y').multiplyScalar(sy * box.halb.y)).add(new THREE.Vector3(0, 0, sz * box.halb.z)));
    }
    const kanten = [];
    for (let i = 0; i < 4; i++) {
      kanten.push(ecken[i], ecken[(i + 1) % 4], ecken[4 + i], ecken[4 + (i + 1) % 4], ecken[i], ecken[4 + i]);
    }
    boxLinien.geometry.dispose();
    boxLinien.geometry = new THREE.BufferGeometry().setFromPoints(kanten);
    boxFlaeche.position.copy(box.mitte);
    boxFlaeche.rotation.set(0, 0, box.winkel);
    boxFlaeche.scale.set(box.halb.x * 2, box.halb.y * 2, box.halb.z * 2);
    boxFlaeche.material.opacity = box.an === 2 ? 0.1 : 0.06;
    for (const g of boxGriffe) g.position.copy(griffLage(g));
    const u = material.uniforms;
    u.boxModus.value = box.an;
    u.boxMitte.value.copy(box.mitte);
    u.boxHalb.value.copy(box.halb);
    u.boxRot.value.set(Math.cos(box.winkel), Math.sin(box.winkel));
    boxEbenenSetzen();
    boxGruppe.visible = box.an > 0;
    const mass = $('.lz-box-mass');
    mass.textContent = `${zahl(box.halb.x * 2, 1)} × ${zahl(box.halb.y * 2, 1)} m, ${zahl(box.halb.z * 2, 1)} m hoch` +
      (Math.abs(box.winkel) > 0.001 ? ` · gedreht ${zahl(((box.winkel * 180 / Math.PI) % 360 + 360) % 360, 0)}°` : '');
    neu = true;
  }
  /* Auflagen (Streckenachsen, Straßen, KML, gesuchte Stelle) sind einfache three.js-Materialien:
   * die schneiden sechs Ebenen in Weltkoordinaten (z mal Überhöhung). Innen: Normalen nach innen,
   * weg ist, was außerhalb einer liegt; außen: nach außen und clipIntersection — weg ist nur, was
   * innerhalb aller liegt. Gesetzt in bild() vor dem Zeichnen der Auflagen (boxKlippen). */
  renderer.localClippingEnabled = true;
  const boxEbenen = Array.from({ length: 6 }, () => new THREE.Plane());
  function boxEbenenSetzen() {
    const vz = box.an === 2 ? -1 : 1;     // Normalen: innen nach innen, außen nach außen
    let i = 0;
    for (const a of ['x', 'y']) for (const s of [1, -1]) {
      const n = boxAchse(a).multiplyScalar(-s * vz);
      const p = box.mitte.clone().add(boxAchse(a).multiplyScalar(s * box.halb[a]));
      boxEbenen[i++].setFromNormalAndCoplanarPoint(n, new THREE.Vector3(p.x, p.y, 0));
    }
    for (const s of [1, -1]) {
      boxEbenen[i++].setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, -s * vz),
        new THREE.Vector3(0, 0, (box.mitte.z + s * box.halb.z) * ueber));
    }
  }
  let boxKlipStand = '';
  function boxKlippen() {
    const stand = box.an ? `${box.an}` : '';
    if (!stand && !boxKlipStand) return;
    boxKlipStand = stand;
    auflSzene.traverse(o => {
      if (!o.material || o.material.isShaderMaterial) return;
      o.material.clippingPlanes = box.an ? boxEbenen : null;
      o.material.clipIntersection = box.an === 2;
    });
  }

  /** Zeigt die Box diesen Punkt (lokal, ohne Überhöhung)? Für Antippen und Messen. */
  function boxZeigt(x, y, z) {
    if (!box.an) return true;
    const qx = x - box.mitte.x, qy = y - box.mitte.y, c = Math.cos(box.winkel), s = Math.sin(box.winkel);
    const drin = Math.abs(c * qx + s * qy) <= box.halb.x && Math.abs(-s * qx + c * qy) <= box.halb.y && Math.abs(z - box.mitte.z) <= box.halb.z;
    return drin === (box.an === 1);
  }
  /** Box neu um die Mitte des Blicks: ein Drittel des Ausschnitts, über die ganze Höhe. */
  function boxNeu() {
    const t = steuerung.target, h = Math.max(5, Math.round(info.seite / 6));
    // Von der tiefsten zur höchsten sichtbaren Klasse — zLo/zHi (1 %) schnitten Masten und Gipfel ab
    let unten = Infinity, oben = -Infinity;
    for (let i = 0; i < n; i++) {
      if (!masken[d.klasse[i] & 31]) continue;
      const z = d.xyz[3 * i + 2];
      if (z < unten) unten = z;
      if (z > oben) oben = z;
    }
    if (!(oben >= unten)) { unten = zLo; oben = zHi; }
    box.mitte.set(Math.max(-halb, Math.min(halb, t.x)), Math.max(-halb, Math.min(halb, t.y)), (unten + oben) / 2);
    box.halb.set(h, h, Math.max(2, (oben - unten) / 2 + 2));
    box.winkel = 0;
  }
  /* Eigener Knopf mit Dialog (12.11.2026): Öffnen schaltet die Box ein (wie zuletzt innen oder
   * außen), × oder ein zweiter Tipp aufs Symbol beendet sie. Am Handy schließt der Dialog,
   * sobald Tafel, Messmenü oder Regen aufgehen — die Box bleibt dann an, das Symbol leuchtet,
   * und ein Tipp darauf holt den Dialog zurück. */
  const boxKnopf = $('.lz-box-knopf'), boxDialog = $('.lz-box-dialog');
  let boxArt = 1;
  function boxModus(an) {
    const vorher = box.an;
    box.an = an;
    if (an) boxArt = an;
    if (an && !vorher && !box.halb.x) boxNeu();
    wurzel.querySelectorAll('[data-box]').forEach(x => x.classList.toggle('is-on', +(x.dataset.box === 'aussen') + 1 === an));
    boxKnopf.classList.toggle('is-on', an > 0);
    boxLadenZeigen();
    boxZeichnen();
  }
  function boxDialogZeigen(auf) {
    if (auf && !desktop.matches) { tafelZeigen(false); menueZeigen(false); regenTafelZeigen(false); }
    boxDialog.hidden = !auf;
    wurzel.classList.toggle('box-offen', auf);
    boxKnopf.setAttribute('aria-expanded', String(auf));
  }
  function boxBeenden() { boxDialogZeigen(false); boxModus(0); }
  boxKnopf.addEventListener('click', () => {
    if (!box.an) { boxModus(boxArt); boxDialogZeigen(true); }
    else if (boxDialog.hidden) boxDialogZeigen(true);
    else boxBeenden();
  });
  $('.lz-box-zu').addEventListener('click', boxBeenden);
  wurzel.querySelectorAll('[data-box]').forEach(b => b.addEventListener('click', () => boxModus(b.dataset.box === 'aussen' ? 2 : 1)));
  /* „Dichter laden“ (nur bei „Innen“): die Box als Umriss (vier Ecken, UTM32) und Höhengrenze (NHN)
   * an app.js (info.dichter → laserLaden). Die Ansicht bleibt, bis die neue da ist; die Kamera
   * kommt mit. „Ganzer Ausschnitt“ steht da, wenn diese Ansicht selbst aus einer Box stammt. */
  const dichterKnopf = $('[data-box-dichter]'), ganzKnopf = $('[data-box-ganz]');
  function boxLadenZeigen() {
    dichterKnopf.hidden = !(info.dichter && box.an === 1);
    ganzKnopf.hidden = !info.ganz;
    $('.lz-box-laden').hidden = dichterKnopf.hidden && ganzKnopf.hidden;
  }
  const kameraUtm = () => {
    const p = kamera.position, t = steuerung.target;
    return { pos: [p.x + d.mitte[0], p.y + d.mitte[1], p.z / ueber + d.zMin], ziel: [t.x + d.mitte[0], t.y + d.mitte[1], t.z / ueber + d.zMin] };
  };
  dichterKnopf.addEventListener('click', () => {
    const ecken = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const p = box.mitte.clone().add(boxAchse('x').multiplyScalar(sx * box.halb.x)).add(boxAchse('y').multiplyScalar(sy * box.halb.y));
      return [p.x + d.mitte[0], p.y + d.mitte[1]];
    });
    const zGrenze = [box.mitte.z - box.halb.z + d.zMin, box.mitte.z + box.halb.z + d.zMin];
    dichterKnopf.disabled = true;
    hinweis('Lade die Box …');
    info.dichter({ umriss: ecken, zGrenze, kamera: kameraUtm() });
    // Kommt keine neue Ansicht (Fehler, Abbruch), nach einer Weile wieder freigeben
    setTimeout(() => { if (laeuft) dichterKnopf.disabled = false; }, 4000);
  });
  ganzKnopf.addEventListener('click', () => {
    ganzKnopf.disabled = true;
    hinweis('Lade den ganzen Ausschnitt …');
    info.ganz();
    setTimeout(() => { if (laeuft) ganzKnopf.disabled = false; }, 4000);
  });
  boxLadenZeigen();
  $('[data-box-griffe]').addEventListener('click', ev => {
    box.griffe = !box.griffe;
    ev.currentTarget.classList.toggle('is-on', box.griffe);
    ev.currentTarget.setAttribute('aria-pressed', String(box.griffe));
    boxZeichnen();
  });
  /* Neu setzen: Lag die Box schon so (frisch geöffnet, Blick nicht verschoben), sah man nichts und hielt
   * den Knopf für kaputt (12.11.2026) — deshalb immer kurz aufleuchten und einen Hinweis zeigen. */
  let boxBlitzUhr = 0;
  $('[data-box-neu]').addEventListener('click', () => {
    boxNeu();
    boxZeichnen();
    boxFlaeche.material.opacity = 0.28;
    neu = true;
    clearTimeout(boxBlitzUhr);
    boxBlitzUhr = setTimeout(() => { if (laeuft) boxZeichnen(); }, 350);
    hinweis(`Box neu um die Bildmitte: ${zahl(box.halb.x * 2, 0)} × ${zahl(box.halb.y * 2, 0)} m, über die ganze Höhe`);
  });

  /* Griffe ziehen (Einfangphase an der Wurzel, vor Messpunkten und OrbitControls).
   * Seiten: entlang ihrer Achse — der Punkt auf der Achse, der dem Sehstrahl am nächsten
   * liegt; die Gegenseite bleibt stehen. Mitte: waagerecht in der Ebene des Griffs.
   * Drehen: Winkel um die Mitte in derselben Ebene. Gerechnet in Weltkoordinaten (z mal
   * Überhöhung), gespeichert ohne. */
  const boxStrahl = new THREE.Raycaster(), boxV = new THREE.Vector3();
  let boxZug = null;
  const strahlBei = (cx, cy) => {
    const r = flaeche.getBoundingClientRect();
    boxStrahl.setFromCamera(new THREE.Vector2((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height * 2 - 1)), kamera);
    return boxStrahl.ray;
  };
  const welt = p => new THREE.Vector3(p.x, p.y, p.z * ueber);
  const ebeneTreffer = (ray, zw) => {
    if (Math.abs(ray.direction.z) < 1e-9) return null;
    const t = (zw - ray.origin.z) / ray.direction.z;
    return t > 0 ? ray.origin.clone().addScaledVector(ray.direction, t) : null;
  };
  /** Lage auf der Achse des gezogenen Griffs, dem Sehstrahl am nächsten (in m; z ohne Überhöhung) — null für
   *  Verschieben/Drehen oder wenn Achse und Strahl fast parallel liegen. */
  function boxAchsT(zug, ray) {
    const { art } = zug.g.userData;
    if (art === 'mitte' || art === 'drehen') return null;
    const A = boxAchse(art, zug.winkel), w = zug.hw.clone().sub(ray.origin);
    const b = A.dot(ray.direction), d = A.dot(w), e = ray.direction.dot(w), nenner = 1 - b * b;
    if (nenner < 1e-6) return null;
    const t = (b * e - d) / nenner;
    return art === 'z' ? t / ueber : t;
  }
  wurzel.addEventListener('pointerdown', ev => {
    if (!box.an || !box.griffe || ev.target !== flaeche || ev.button > 0) return;
    const r = flaeche.getBoundingClientRect(), tol = ev.pointerType === 'touch' ? 26 : 16;
    let best = null, bestA = tol;
    for (const g of boxGriffe) {
      if (g.el.hidden || g.sx == null) continue;
      const a = g.ringPx ? Math.min(...g.ringPx.map(q => Math.hypot(q.x + r.left - ev.clientX, q.y + r.top - ev.clientY)))
        : Math.hypot(g.sx + r.left - ev.clientX, g.sy + r.top - ev.clientY);
      if (a < bestA) { bestA = a; best = g; }
    }
    if (!best) return;
    ev.stopImmediatePropagation();
    ev.preventDefault();
    // Drehen und Verschieben in der waagerechten Ebene durch die Mitte der Box
    const hw = welt(best.position), ray = strahlBei(ev.clientX, ev.clientY);
    boxZug = { g: best, id: ev.pointerId, mitte: box.mitte.clone(), halb: box.halb.clone(), winkel: box.winkel, hw,
      start: ebeneTreffer(ray, hw.z), t0: null };
    boxZug.t0 = boxAchsT(boxZug, ray);
    steuerung.enabled = false;
    flaeche.setPointerCapture(ev.pointerId);
    flaeche.classList.add('zieht');
    best.el.classList.add('aktiv');
  }, true);
  flaeche.addEventListener('pointermove', ev => {
    if (!boxZug || ev.pointerId !== boxZug.id) return;
    const { g, hw } = boxZug, { art, vz } = g.userData, ray = strahlBei(ev.clientX, ev.clientY);
    if (art === 'mitte' || art === 'drehen') {
      const p = ebeneTreffer(ray, hw.z);
      if (!p || !boxZug.start) return;
      if (art === 'mitte') {
        box.mitte.x = boxZug.mitte.x + p.x - boxZug.start.x;
        box.mitte.y = boxZug.mitte.y + p.y - boxZug.start.y;
      } else {
        const m = boxZug.mitte;
        box.winkel = boxZug.winkel + Math.atan2(p.y - m.y, p.x - m.x) - Math.atan2(boxZug.start.y - m.y, boxZug.start.x - m.x);
      }
    } else {
      // Nächster Punkt der Achse (durch den Griff) zum Sehstrahl, ab dem Punkt beim Greifen
      const t1 = boxAchsT(boxZug, ray);
      if (t1 == null) return;
      const t = t1 - (boxZug.t0 || 0);
      // Gegenseite fest: neue Ausdehnung, Mitte rückt um die Hälfte
      const alt = boxZug.halb[art] * 2, neuL = Math.max(0.5, alt + vz * t), dl = (neuL - alt) / 2;
      box.halb[art] = neuL / 2;
      box.mitte.copy(boxZug.mitte).addScaledVector(boxAchse(art, boxZug.winkel), vz * dl);
    }
    boxZeichnen();
  });
  const boxZugEnde = ev => {
    if (!boxZug || ev.pointerId !== boxZug.id) return;
    boxZug.g.el.classList.remove('aktiv');
    griffWert.hidden = true;
    boxZug = null;
    neu = true;
    steuerung.enabled = true;
    flaeche.classList.remove('zieht');
    runter = null;           // kein Tipp hinterher
  };
  flaeche.addEventListener('pointerup', boxZugEnde, true);
  flaeche.addEventListener('pointercancel', boxZugEnde, true);

  let gezogen = null, zugZiel = null, zugBild = 0;
  wurzel.addEventListener('pointerdown', ev => {
    if (ev.target !== flaeche || ev.button > 0) return;
    const treffer = messpunktAn(ev.clientX, ev.clientY);
    if (!treffer) return;
    ev.stopPropagation();
    ev.preventDefault();
    gezogen = { ...treffer, id: ev.pointerId, x: ev.clientX, y: ev.clientY };
    steuerung.enabled = false;
    flaeche.setPointerCapture(ev.pointerId);
    flaeche.classList.add('zieht');
  }, true);
  flaeche.addEventListener('pointermove', ev => {
    if (!gezogen || ev.pointerId !== gezogen.id) return;
    zugZiel = [ev.clientX, ev.clientY];
    if (zugBild) return;
    zugBild = requestAnimationFrame(() => {
      zugBild = 0;
      const p = zugZiel && punktAn(zugZiel[0], zugZiel[1]);
      if (!p || !gezogen) return;
      gezogen.m.punkte[gezogen.i] = p;
      zeichnen(gezogen.m);
      if (gezogen.m !== offen) zuletzt = gezogen.m;      // ihr Wert erscheint in der Leiste
      leisteZeigen();
    });
  });
  const zugEnde = ev => {
    if (!gezogen || ev.pointerId !== gezogen.id) return;
    // Der letzte Zug, falls sein Bild noch aussteht
    if (zugBild) { cancelAnimationFrame(zugBild); zugBild = 0; }
    /* Nicht bewegt: ein Tipp auf den Punkt. Auf dem ersten Punkt einer offenen
     * Fläche schließt er sie — sonst bleibt der Punkt, wo er war. */
    const getippt = Math.hypot(ev.clientX - gezogen.x, ev.clientY - gezogen.y) <= 6;
    const schliessen = getippt && gezogen.m === offen && offen.art === 'flaeche' && gezogen.i === 0 && offen.punkte.length >= 3;
    const p = !getippt && punktAn(ev.clientX, ev.clientY);
    if (p) {
      gezogen.m.punkte[gezogen.i] = p;
      zeichnen(gezogen.m);
      if (gezogen.m !== offen) zuletzt = gezogen.m;
      leisteZeigen();
    }
    gezogen = null;
    steuerung.enabled = true;
    flaeche.classList.remove('zieht');
    runter = null;           // kein Tipp hinterher
    if (schliessen) abschliessen();
  };
  flaeche.addEventListener('pointerup', zugEnde, true);
  flaeche.addEventListener('pointercancel', zugEnde, true);

  /* Tippen, nicht Ziehen: unter 6 Bildpunkten Weg, nur linke Taste bzw. ein Finger.
   * Kam ein zweiter Finger dazu (Zoomen), zählt das Loslassen nicht als Tipp —
   * sonst setzte ein ruhender Finger beim Zoomen einen Messpunkt. */
  let runter = null, letzterTipp = 0;
  const zeiger = new Set();
  flaeche.addEventListener('pointerdown', ev => {
    zeiger.add(ev.pointerId);
    runter = zeiger.size === 1 && ev.button === 0 ? { x: ev.clientX, y: ev.clientY, id: ev.pointerId } : null;
  });
  const fingerWeg = ev => zeiger.delete(ev.pointerId);
  flaeche.addEventListener('pointercancel', fingerWeg);
  flaeche.addEventListener('pointerup', ev => {
    fingerWeg(ev);
    const tipp = runter && runter.id === ev.pointerId && Math.hypot(ev.clientX - runter.x, ev.clientY - runter.y) <= 6;
    runter = null;
    if (!tipp) return;
    const jetzt = Date.now(), doppelt = jetzt - letzterTipp < 320;
    letzterTipp = jetzt;
    const p = punktAn(ev.clientX, ev.clientY);
    if (!p) return;
    if (messArt) messTipp(p);
    // Doppeltipp: um diesen Punkt drehen
    else if (doppelt) { steuerung.target.copy(welt(p)); steuerung.update(); neu = true; }
  });

  /* ---------- Desktop: Spalte und Leiste wie in Topovo ----------
   * Ab 1010 px (dieselbe Grenze wie SEITENLEISTE in app.js) wandern Tafel,
   * Messwahl und Messleiste in die Glasleiste links; die runden Knöpfe in den
   * Ecken treten zurück. Ein Tipp aufs gewählte Symbol klappt die Leiste zu.
   * Die Wolke rückt per setViewOffset in die Mitte der freien Fläche. */
  const desktop = window.matchMedia('(min-width: 1010px)');
  const seite = $('.lz-seite'), fussVor = $('.lz-marken');
  let bereich = 'darstellung', seiteZu = false;
  // Breite von Spalte und Leiste aus dem Stylesheet (--schiene, --seite), nicht doppelt hier
  const cssPx = name => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
  const freiLinks = () => !desktop.matches ? 0 : seiteZu ? cssPx('--schiene') : cssPx('--schiene') + cssPx('--seite');
  /* Regen am Handy: eigene Tafel über dem Regen-Knopf (links, über dem Messen).
   * Wie Tafel und Messmenü ist immer nur eins offen. */
  const regenSektion = $('[data-bereich="regen"]'), regenTafel = $('.lz-regen-tafel'), regenKnopf = $('.lz-regen-knopf');
  const regenLeiste = $('.lz-regen-leiste'), regenKnoepfe = $('.lz-regen-knoepfe'), regenWerteEl = $('.lz-regen-werte');
  // Am Handy: Tipp auf die Kennzahlen klappt sie auf die Zeit zusammen und wieder auf
  regenWerteEl.addEventListener('click', () => {
    if (desktop.matches) return;
    const knapp = regenWerteEl.classList.toggle('knapp');
    regenWerteEl.setAttribute('aria-expanded', String(!knapp));
  });
  regenWerteEl.setAttribute('role', 'button');
  regenWerteEl.setAttribute('aria-label', 'Kennzahlen ein- und ausklappen');
  function regenTafelZeigen(an) {
    if (desktop.matches) an = false;
    regenTafel.hidden = !an;
    regenKnopf.setAttribute('aria-expanded', String(an));
    regenKnopf.classList.toggle('is-on', an || regenLaeuft);
    // Bei offener Tafel zeigt die Leiste unten nur die Knöpfe (CSS) — sonst lägen Tafel und Kennzahlen übereinander
    wurzel.classList.toggle('regen-tafel-offen', an);
    regenLeisteZeigen();
    // Bei offener Tafel weg: der Einstellungsknopf oben links verwirrte nur (so gewünscht)
    einst.hidden = an;
    if (an) { tafelZeigen(false); menueZeigen(false); boxDialogWeg(); regenOeffnen(); }
  }
  regenKnopf.addEventListener('click', () => regenTafelZeigen(regenTafel.hidden));
  /* „Ansicht als PDF“ auch am Handy (01.12.2026 so gewünscht): Der übrige Export bleibt am Desktop; am Handy
   * steht der PDF-Teil als eigener Abschnitt am Ende der Tafel (Einstellungsknopf oben links), kein neuer Knopf. */
  const pdfTeil = $('.lz-pdf-teil');
  const pdfAbschnitt = document.createElement('details');
  pdfAbschnitt.className = 'sheet-sec';
  pdfAbschnitt.dataset.abschnitt = 'pdf';
  pdfAbschnitt.hidden = true;
  pdfAbschnitt.innerHTML = '<summary><svg class="sec-ikon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3h8l4 4v14h-12z"/><path d="M14.5 3v4h4M9 13h6M9 16.5h6"/></svg><h2>PDF</h2></summary>';
  tafel.appendChild(pdfAbschnitt);
  function anordnen() {
    if (desktop.matches) {
      seite.querySelector('[data-bereich="darstellung"]').appendChild(tafel);
      const m = seite.querySelector('[data-bereich="messen"]');
      m.appendChild(menue);
      m.appendChild(leiste);
      tafel.hidden = false;
      menue.hidden = false;
      if (pdfTeil) { seite.querySelector('[data-bereich="export"]').appendChild(pdfTeil); pdfAbschnitt.hidden = true; }
      seite.querySelector('[data-bereich="export"]').before(regenSektion);
      regenSektion.querySelector('.lz-regen-vorher').after(regenKnoepfe);
      regenSektion.querySelector('.lz-regen-stand').after(regenWerteEl);
      regenWerteEl.classList.remove('knapp');
      regenTafelZeigen(false);
    } else {
      for (const el of [tafel, menue, leiste]) wurzel.insertBefore(el, fussVor);
      if (pdfTeil) { pdfAbschnitt.appendChild(pdfTeil); pdfAbschnitt.hidden = false; }
      tafel.hidden = true;
      menue.hidden = true;
      einst.classList.remove('is-on');
      regenTafel.appendChild(regenSektion);
      regenSektion.hidden = false;
      regenLeiste.append(regenWerteEl, regenKnoepfe);
      regenTafelZeigen(false);
    }
    bereichZeigen();
  }
  const seiteGriff = $('.lz-seite-griff');
  function bereichZeigen() {
    wurzel.classList.toggle('seite-zu', seiteZu);
    const griffText = seiteZu ? 'Leiste aufklappen' : 'Leiste zuklappen';
    seiteGriff.setAttribute('aria-label', griffText); seiteGriff.title = griffText;
    seiteGriff.setAttribute('aria-expanded', String(!seiteZu));
    seite.querySelectorAll('[data-bereich]').forEach(sec => { sec.hidden = sec.dataset.bereich !== bereich; });
    if (bereich === 'regen') regenOeffnen();
    wurzel.querySelectorAll('.lz-schiene [data-lz]').forEach(b =>
      b.classList.toggle('is-on', !seiteZu && b.dataset.lz === bereich));
    groesseSetzen();
  }
  wurzel.querySelectorAll('.lz-schiene [data-lz]').forEach(b => b.addEventListener('click', () => {
    const was = b.dataset.lz;
    if (was === 'karte') return schliessen();
    if (was === 'heim') return heim();
    if (was === bereich && !seiteZu) seiteZu = true;
    else {
      // Weg vom Regen (Messen, Darstellung, Export): die Regenansicht endet gleich mit (30.11.2026 so gewünscht)
      if (bereich === 'regen' && was !== 'regen' && regenModus) regenBeenden();
      bereich = was; seiteZu = false;
    }
    bereichZeigen();
  }));
  seiteGriff.addEventListener('click', () => { seiteZu = !seiteZu; bereichZeigen(); });
  desktop.addEventListener('change', anordnen);
  $('.lz-seite-unter').textContent = info.unterzeile || `Kachel ${info.kachel} · ${info.seite} × ${info.seite} m`;

  /* ---------- Regen (regen.js, nur in der Leiste am Rechner) ----------
   * Das Raster entsteht erst beim ersten „Regen starten“. Gerechnet wird in
   * bild(), einige Dutzend Schritte je Bild; die Kennzahlen liest bilanz()
   * höchstens einmal je Sekunde von der Grafikkarte zurück (bremst, rund 10 MB). */
  const PFUETZE_CM = 2;
  let regenLetztesBild = 0, regenGrenze = 20;
  let regenAnsicht = 'punkte', regenMitGeb = true, regenBewuchsWeg = false, regenGebQuelle = '';
  let regen = null, regenLaeuft = false, regenTempo = 'normal', regenBilanzZeit = 0, regenLaedt = false;
  const regenTiefe = { p: new THREE.Vector3(), el: null, lage: 'translate(-50%, -125%)' };
  const regenAufl = { schilder: [] };
  const regenRegler = { menge: $('.lz-regen-menge'), dauer: $('.lz-regen-dauer'), sicker: $('.lz-regen-sicker'), hoch: $('.lz-regen-hoch') };
  const regenLos = $('.lz-regen-los'), regenNeu = $('.lz-regen-neu'), regenWerte = $('.lz-regen-werte');
  const stunden = h => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')} h`;
  const kubik = v => v < 10 ? `${zahl(v, 1)} m³` : `${Math.round(v).toLocaleString('de-DE')} m³`;
  /* KOSTRA-DWD-2020 (info.kostra, aus app.js): Mit einer Jährlichkeit läuft der
   * Dauer-Regler über die Dauerstufen des DWD, und der Regen ist Hn / Dauer —
   * ein Blockregen gleicher Stärke, kein Modellregen mit Spitze. „Frei“ wie vorher. */
  let kostra = null, kostraJahre = 0, kostraGeholt = false;
  const KOSTRA_START = { jahre: 100, dauer: 60 };      // so gewünscht: gleich das Hundertjährliche
  const dauerText = min => min < 60 ? `${min} min` : stunden(min / 60);
  async function kostraHolen() {
    if (kostraGeholt || !info.kostra || !d.mitte) return;
    kostraGeholt = true;
    $('.lz-regen-kostra').textContent = 'KOSTRA wird geladen …';
    try { kostra = await info.kostra(d.mitte[0], d.mitte[1]); } catch (err) { console.warn(err); kostra = null; }
    if (!laeuft) return;
    wurzel.querySelectorAll('[data-jahre]').forEach(b => { b.disabled = b.dataset.jahre !== '0' && !kostra; });
    if (kostra) {
      regenRegler.dauer.min = 0; regenRegler.dauer.max = kostra.dauern.length - 1; regenRegler.dauer.step = 1;
      regenRegler.dauer.value = String(Math.max(0, kostra.dauern.indexOf(KOSTRA_START.dauer)));
      kostraJahre = KOSTRA_START.jahre;
    } else $('.lz-regen-kostra').textContent = 'Für diese Stelle gibt es keine KOSTRA-Werte.';
    regenJahreZeigen();
  }
  function regenJahreZeigen() {
    wurzel.querySelectorAll('[data-jahre]').forEach(b => b.classList.toggle('is-on', +b.dataset.jahre === kostraJahre));
    regenRegler.menge.disabled = !!kostraJahre;
    regenReglerZeigen();
  }
  wurzel.querySelectorAll('[data-jahre]').forEach(b => b.addEventListener('click', () => {
    const vorher = kostraJahre;
    kostraJahre = +b.dataset.jahre;
    if (!kostra || vorher === kostraJahre) return regenJahreZeigen();
    // Zwischen frei (Stunden) und KOSTRA (Stufen) die Dauer so nah wie möglich halten
    const dv = regenRegler.dauer;
    if (!kostraJahre && vorher) {
      const h = kostra.dauern[+dv.value] / 60;
      dv.min = 0.25; dv.max = 24; dv.step = 0.25; dv.value = String(h);
    } else if (kostraJahre && !vorher) {
      const min = +dv.value * 60;
      let best = 0;
      kostra.dauern.forEach((m, i) => { if (Math.abs(m - min) < Math.abs(kostra.dauern[best] - min)) best = i; });
      dv.min = 0; dv.max = kostra.dauern.length - 1; dv.step = 1; dv.value = String(best);
    }
    regenJahreZeigen();
  }));
  /** Stärke (mm/h) und Dauer (h) — aus KOSTRA oder von den Reglern. */
  function regenWerteJetzt() {
    if (kostra && kostraJahre) {
      const di = +regenRegler.dauer.value, ji = kostra.jahre.indexOf(kostraJahre), min = kostra.dauern[di];
      return { mmH: kostra.hn[di][ji] / (min / 60), dauerH: min / 60, hn: kostra.hn[di][ji], min };
    }
    return { mmH: +regenRegler.menge.value, dauerH: +regenRegler.dauer.value };
  }
  function regenReglerZeigen() {
    const w = regenWerteJetzt();
    if (w.hn != null) regenRegler.menge.value = String(Math.min(200, Math.round(w.mmH / 5) * 5));
    $('.lz-regen-menge-wert').textContent = `${zahl(w.mmH, w.hn != null ? 1 : 0)} mm/h`;
    $('.lz-regen-dauer-wert').textContent = w.min != null ? dauerText(w.min) : stunden(w.dauerH);
    $('.lz-regen-sicker-wert').textContent = `${regenRegler.sicker.value} mm/h`;
    $('.lz-regen-hoch-wert').textContent = `${regenRegler.hoch.value} ×`;
    if (kostra) lizenzTextSetzen($('.lz-regen-kostra'), w.hn != null
      ? `${zahl(w.hn, 1)} mm in ${dauerText(w.min)}, im Mittel alle ${kostraJahre} ${kostraJahre === 1 ? 'Jahr' : 'Jahre'} erreicht oder überschritten · Rasterfeld ${kostra.zelle} · ${kostra.quelle}`
      : `Eigene Werte · KOSTRA hier: Rasterfeld ${kostra.zelle}, ${kostra.quelle}`);
    if (regen) Object.assign(regen.zustand, { regenMmH: w.mmH, dauerH: w.dauerH, versickernMmH: +regenRegler.sicker.value });
    ueberhoehungSetzen(+regenRegler.hoch.value);
  }
  Object.values(regenRegler).forEach(r => r.addEventListener('input', regenReglerZeigen));
  /* Es regnet immer auf den ganzen Ausschnitt — die Wahl „Gemessene Fläche“
   * brauchte der Nutzer nicht (06.11.2026, entfernt; regen.bereichSetzen bliebe dafür). */
  wurzel.querySelectorAll('[data-tempo]').forEach(b => b.addEventListener('click', () => {
    regenTempo = b.dataset.tempo;
    wurzel.querySelectorAll('[data-tempo]').forEach(x => x.classList.toggle('is-on', x === b));
  }));
  /** Raster und Simulation anlegen (einmal, oder neu nach dem Gebäude-Schalter). */
  async function regenVorbereiten() {
    if (regen) return true;
    if (regenLaedt) return false;
    {
      regenLaedt = true;
      regenLos.disabled = true;
      regenStand('Gelände wird vorbereitet …');
      // Erst zeichnen lassen, dann rechnen — sonst steht die Schrift nie da
      await new Promise(r => setTimeout(r, 30));
      try {
        const { regenAnlegen } = await import('./regen.js');
        if (!laeuft) return false;
        /* Hindernis aus dem LoD2 (geschlossene Grundrisse); nur ohne LoD2 die
         * Dachpunkte — die haben Lücken, durch die Wasser ins Haus liefe */
        let gebaeude = null;
        if (regenMitGeb) {
          gebaeude = 'punkte';
          if (info.gebaeude) {
            try {
              gebaeude = (await lod2Holen()).map(b => {
                let top = -Infinity;
                for (const r of b.d) for (const h of r.h) top = Math.max(top, h);
                return { top: top - d.zMin, ringe: b.d.map(r => r.p.map((v, i) => v - d.mitte[i % 2])) };
              });
              regenGebQuelle = 'lod2';
            } catch (err) {
              console.warn(err);
              hinweis('LoD2 ließ sich nicht laden — Gebäude aus den Dachpunkten.');
            }
          }
          if (gebaeude === 'punkte') regenGebQuelle = 'punkte';
          if (!laeuft) return false;
        }
        const r = regenAnlegen({ renderer, d, seite: info.seite, gebaeude, boden: [...BODEN], umriss: umrissLokal,
          lichtRichtung: material.uniforms.lichtRichtung, tiefeUniforms: { tiefe: edl.uniforms.tiefe, nah: edl.uniforms.nah, fern: edl.uniforms.fern, ortho: edl.uniforms.ortho } });
        if (r.fehler) { hinweis(r.fehler); return false; }
        regen = r;
        regen.szene.scale.z = ueber;
        szene.add(regen.gelaende);
        regenAnsichtZeigen();
        if (!regenTiefe.el) regenTiefe.el = schild(regenTiefe.p, '', 'gross').el;
        regenTiefe.el.hidden = true;
        regenAufl.schilder = [];
        regenReglerZeigen();
      } catch (err) {
        console.warn(err);
        hinweis('Regen ließ sich nicht starten.');
        return false;
      } finally {
        regenLaedt = false;
        regenLos.disabled = false;
        regenStand('');
      }
    }
    return true;
  }
  /* Leiste unten (nur am Handy): da, solange die Tafel offen ist oder ein Regen
   * läuft oder steht — so lässt er sich anhalten, ohne die Tafel zu öffnen. */
  function regenLeisteZeigen() {
    regenLeiste.hidden = desktop.matches || !regenModus;
    /* Im Regen-Modus am Handy: Startansicht, Messen und Einstellungen weg (so gewünscht),
     * die Leiste unten nimmt die ganze Breite (CSS .regen-modus) */
    wurzel.classList.toggle('regen-modus', !regenLeiste.hidden);
    // Eine offene Messung beenden: ihre Leiste verdrängt die Regenleiste (CSS), und Messen ist hier aus
    if (!regenLeiste.hidden) { tafelZeigen(false); menueZeigen(false); if (messArt) messArtSetzen(null); }
  }
  /* Regen-Modus: beginnt beim ersten Öffnen (Knopf am Handy, Abschnitt in der Leiste)
   * und endet erst mit „Beenden“. So lange steht am Handy die Leiste unten — sie
   * verschwand vorher mit der Tafel, und den Startknopf fand man nicht wieder.
   * Beim Öffnen gleich das Geländemodell (so gewünscht). */
  let regenModus = false;
  async function regenOeffnen() {
    kostraHolen();
    if (regenModus) return;
    regenModus = true;
    regenLeisteZeigen();
    regenKnoepfeZeigen();
    regenAnsicht = 'gelaende';
    if (regen) regenAnsichtZeigen();
    else if (!(await regenVorbereiten())) { regenAnsicht = 'punkte'; regenAnsichtZeigen(); }
  }
  function regenStand(text) {
    const el = $('.lz-regen-stand');
    el.textContent = text;
    el.hidden = !text;
  }
  /** Start-/Pausenknopf: Symbol und Beschriftung nach dem Zustand. */
  function regenKnoepfeZeigen() {
    const name = regenLaeuft ? 'Anhalten' : regen && regen.zustand.zeit > 0 ? 'Weiter' : 'Regen starten';
    regenLos.classList.toggle('laeuft', regenLaeuft);
    regenKnopf.classList.toggle('is-on', regenLaeuft || !regenTafel.hidden);
    regenLeisteZeigen();
    regenLos.setAttribute('aria-label', name);
    regenLos.title = name;
    const da = !!regen && (regen.zustand.zeit > 0 || regenLaeuft);
    regenNeu.disabled = !da;
    $('.lz-regen-ende').disabled = !regenModus;
  }
  /* Bewuchs und Sonstiges verdecken das Wasser (im Wald sah man nichts): beim
   * Start aus, Boden und Gebäude bleiben. „Beenden“ schaltet genau die wieder an. */
  let regenBewuchsAus = [];
  function bewuchsAus() {
    if (regenBewuchsWeg) return;
    regenBewuchsWeg = true;
    wurzel.querySelectorAll('.lz-klassenliste [data-klasse].is-on').forEach(b => {
      const k = Number(b.dataset.klasse);
      if (!BODEN.has(k) && k !== 6) { b.click(); regenBewuchsAus.push(b); }
    });
    // Ohne Meldung (so gewünscht) — „Beenden“ schaltet ihn wieder ein
  }
  async function regenUmschalten() {
    if (!(await regenVorbereiten())) return;
    regenLaeuft = !regenLaeuft;
    regenLetztesBild = 0;
    if (regenLaeuft) bewuchsAus();
    regenWerte.hidden = false;
    // Am Handy deckt die Tafel fast alles: beim Start zu, der Knopf leuchtet weiter
    if (regenLaeuft && !desktop.matches) regenTafelZeigen(false);
    regenKnoepfeZeigen();
    neu = true;
  }
  /* Beenden: Wasser weg, Punkte, keine Überhöhung, ausgeblendete Klassen wieder
   * an — die Ansicht wie vor dem Regen. Raster und Einstellungen bleiben. */
  function regenBeenden() {
    regenZuruecksetzen();
    regenAnsicht = 'punkte';
    regenAnsichtZeigen();
    regenRegler.hoch.value = '1';
    regenReglerZeigen();
    for (const b of regenBewuchsAus) if (!b.classList.contains('is-on')) b.click();
    regenBewuchsAus = [];
    regenBewuchsWeg = false;
    regenModus = false;
    regenTafelZeigen(false);
    regenKnoepfeZeigen();
    neu = true;
  }
  $('.lz-regen-ende').addEventListener('click', regenBeenden);
  regenLos.addEventListener('click', regenUmschalten);
  /* Zeigen: Punkte oder das Geländemodell, auf dem das Wasser läuft — dort
   * sieht man, was als Boden zählt und was aufgefüllt ist. */
  function regenAnsichtZeigen() {
    wurzel.querySelectorAll('[data-regen-ansicht]').forEach(b => b.classList.toggle('is-on', b.dataset.regenAnsicht === regenAnsicht));
    const gel = regenAnsicht !== 'punkte' && !!regen;
    if (regen) {
      regen.gelaende.visible = gel;
      regen.luftbildSetzen(regenAnsicht === 'luftbild' ? luftbildFlaeche : null);
    }
    wolke.visible = !gel;
    if (gelaende) gelaende.visible = !gel && darstellung === 'gelaende';
    // Die Legende (gemessen/aufgefüllt/Gebäude) gilt nur für das graue Modell
    $('.lz-regen-legende').hidden = !gel || regenAnsicht === 'luftbild';
    $('.lz-legende-geb').hidden = !regenMitGeb;
    $('.lz-legende-geb b').textContent = regenGebQuelle === 'lod2' ? 'Gebäude (LoD2)' : 'Gebäude (Dachpunkte)';
    regenKnoepfeZeigen();
    neu = true;
  }
  wurzel.querySelectorAll('[data-regen-ansicht]').forEach(b => b.addEventListener('click', async () => {
    regenAnsicht = b.dataset.regenAnsicht;
    if (regenAnsicht !== 'punkte' && !(await regenVorbereiten())) regenAnsicht = 'punkte';
    if (regenAnsicht === 'luftbild' && !luftbildFlaeche) {
      // Schon für die Punkte geholt, aber ohne Bild (schmales Fenster): noch einmal
      if (luftbild && !luftbildLaeuft) luftbild = null;
      if (!(await luftbildLaden(b)) || !luftbildFlaeche) regenAnsicht = 'gelaende';
      if (!laeuft) return;
    }
    regenAnsichtZeigen();
  }));
  /* Gebäude als Hindernis oder weglassen: baut das Raster neu, der Regen fängt von vorn an */
  wurzel.querySelectorAll('[data-regen-geb]').forEach(b => b.addEventListener('click', async () => {
    const mit = b.dataset.regenGeb === '1';
    if (mit === regenMitGeb || regenLaedt) return;
    regenMitGeb = mit;
    wurzel.querySelectorAll('[data-regen-geb]').forEach(x => x.classList.toggle('is-on', x === b));
    if (!regen) return;
    regenZuruecksetzen();
    regen.entsorgen();
    regen = null;
    await regenVorbereiten();
  }));
  // Als Funktion, nicht über regenNeu.click(): Auf einen gesperrten Knopf wirkt click() nicht
  regenNeu.addEventListener('click', () => regenZuruecksetzen());
  function regenZuruecksetzen() {
    if (!regen) return;
    regen.zuruecksetzen();
    regenLaeuft = false;
    regenWerte.hidden = true;
    regenTiefe.el.hidden = true;
    // Leer, nicht [regenTiefe]: bild() blendet jedes Schild der Liste wieder ein
    regenAufl.schilder = [];
    regenKnoepfeZeigen();
    neu = true;
  }
  function regenBilanzZeigen() {
    const b = regen.bilanz(), z = regen.zustand;
    const zeile = (name, wert) => `<span>${name}</span><b>${wert}</b>`;
    const regnet = z.zeit < z.dauerH * 3600;
    regenWerte.innerHTML = [
      // Pfeil nur am Handy sichtbar (CSS): Tipp auf die Kennzahlen klappt sie auf die Zeit zusammen
      zeile('Zeit', `${stunden(z.zeit / 3600)}${regnet ? ` von ${stunden(z.dauerH)}` : ' · Regen vorbei'}<svg class="lz-klapp" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>`),
      zeile('Gefallen', kubik(b.gefallen)),
      zeile('Steht noch', kubik(b.steht)),
      zeile(`Wasser über ${PFUETZE_CM} cm`, `${Math.round(b.nassFlaeche).toLocaleString('de-DE')} m²`),
      zeile('Tiefste Stelle', `${zahl(b.tiefst * 100, 0)} cm`),
      zeile('Abgeflossen', kubik(b.abgeflossen)),
      zeile('Versickert', kubik(b.versickert))
    ].join('');
    // Schild an der tiefsten Stelle, sobald dort mehr als eine Pfütze steht
    if (b.tiefOrt && b.tiefst >= 0.05) {
      regenTiefe.p.copy(b.tiefOrt);
      regenTiefe.el.innerHTML = `<b>${zahl(b.tiefst * 100, 0)} cm</b>`;
      regenAufl.schilder = [regenTiefe];
    } else regenAufl.schilder = [];
    regenTiefe.el.hidden = !regenAufl.schilder.length;
  }
  regenReglerZeigen();

  /* Überhöhung: alle Szenen in z gestreckt. Gemessen wird weiter in echten
   * Metern — punktAn rechnet die Streckung beim Suchen mit ein, die Punkte
   * selbst bleiben unverändert. */
  function ueberhoehungSetzen(k) {
    if (k === ueber) return;
    // Der Drehpunkt geht mit, sonst rutscht das Gelände aus dem Bild
    steuerung.target.z *= k / ueber;
    ueber = k;
    for (const s of [szene, gebSzene, linienSzene, auflSzene, messSzene]) s.scale.z = k;
    gebSzene.updateMatrixWorld();         // mit Luftbild auf den Dächern wird nur gebFlaeche gezeichnet, nicht die Szene
    if (gelaende) gelaende.material.uniforms.ueber.value = k;
    if (box.an) boxEbenenSetzen();
    if (regen) regen.szene.scale.z = k;
    if (typeof regenKnoepfeZeigen === 'function') regenKnoepfeZeigen();
    neu = true;
  }

  /* ---------- Zeichnen ---------- */
  let neu = true, laeuft = true;
  steuerung.addEventListener('change', () => { neu = true; });
  function groesseSetzen() {
    const w = wurzel.clientWidth, h = wurzel.clientHeight;
    renderer.setSize(w, h, false);
    perspektive.aspect = w / h;
    if (kamera === orthoKamera) orthoRahmen();
    // Die Mitte des Bildes in die Mitte der freien Fläche rechts der Leiste
    const links = freiLinks();
    if (links) kamera.setViewOffset(w, h, -links / 2, 0, w, h);
    else kamera.clearViewOffset();
    kamera.updateProjectionMatrix();
    const pr = renderer.getPixelRatio();
    // Das Ziel genau so groß wie die Zeichenfläche — Bildpunkt für Bildpunkt
    const flaecheGr = renderer.getDrawingBufferSize(new THREE.Vector2());
    ziel.setSize(flaecheGr.x, flaecheGr.y);
    edl.uniforms.groesse.value = [flaecheGr.x, flaecheGr.y];   // ivec2: als Liste, nicht als Vector2
    // Bei hoher Pixeldichte (Handy) die Nachbarn zwei Bildpunkte weit: sonst wirken die Kanten haarfein
    edl.uniforms.radius.value = pr >= 2 ? 2 : 1;
    edl.uniforms.pr.value = pr;
    material.uniforms.skala.value = h * pr / (2 * Math.tan(perspektive.fov * Math.PI / 360));
    material.uniforms.maxPx.value = 24 * pr;
    neu = true;
  }
  const beobachter = new ResizeObserver(groesseSetzen);
  beobachter.observe(wurzel);
  anordnen();

  const v = new THREE.Vector3();
  /* Nah- und Fernebene eng um die Wolke: Die Genauigkeit der Tiefe verteilt
   * sich auf diesen Bereich, und 0,5 m bis 5 km verschenkte fast alles. */
  const kugelWolke = geo.boundingSphere;
  function tiefeAnpassen() {
    const mitte = v.copy(kugelWolke.center).setZ(kugelWolke.center.z * ueber);
    const abstand = kamera.position.distanceTo(mitte), r = Math.hypot(kugelWolke.radius, hoch * (ueber - 1));
    kamera.near = Math.max(0.1, (abstand - r) * 0.9, abstand * 0.002);
    kamera.far = abstand + r * 1.1;
    kamera.updateProjectionMatrix();
    if (kamera === orthoKamera) {
      // Bildpunkte je Meter für die Punktgröße
      const hoehePx = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
      material.uniforms.orthoSkala.value = hoehePx * orthoKamera.zoom / (orthoKamera.top - orthoKamera.bottom);
    }
    edl.uniforms.nah.value = kamera.near;
    edl.uniforms.fern.value = kamera.far;
  }

  function bild() {
    if (!laeuft) return;
    requestAnimationFrame(bild);
    fahrtSchritt();
    nordDrehSchritt();
    steuerung.update();
    if (regen && regenLaeuft) {
      const jetztB = performance.now(), abstand = regenLetztesBild ? jetztB - regenLetztesBild : 16;
      regenLetztesBild = jetztB;
      // Über 55 ms je Bild (unter rund 18 Bildern je Sekunde) weniger Schritte, unter 35 ms wieder mehr
      if (abstand > 55) regenGrenze = Math.max(2, regenGrenze * 0.8);
      else if (abstand < 35) regenGrenze = Math.min(400, regenGrenze * 1.1 + 1);
      const soll = TEMPO_RAFFUNG[regenTempo] * Math.min(abstand, 60) / 1000 / regen.dt;
      regen.rechnen(Math.max(1, Math.round(Math.min(soll, regenGrenze))));
      neu = true;
      const jetzt = performance.now();
      if (jetzt - regenBilanzZeit > 1000) { regenBilanzZeit = jetzt; regenBilanzZeigen(); }
    }
    if (!neu) return;
    neu = false;
    tiefeAnpassen();
    nordSetzen();
    if (box.an) pfeileSetzen();
    // Messkugeln bleiben auf dem Schirm gleich groß
    for (const k of [...kugeln, ...auflKugeln]) k.scale.setScalar((k.userData.faktor || 1) * (kamera === orthoKamera
      ? (orthoKamera.top - orthoKamera.bottom) / orthoKamera.zoom * 0.0045
      : kamera.position.distanceTo(k.position) * 0.006));
    for (const k of [...kugeln, ...auflKugeln]) k.scale.z /= ueber;
    if (ortGruppe.visible) {
      const s = kamera === orthoKamera ? (orthoKamera.top - orthoKamera.bottom) / orthoKamera.zoom * 0.007
        : kamera.position.distanceTo(ortGruppe.position) * 0.009;
      ortKern.scale.setScalar(s); ortRand.scale.setScalar(s * 1.4);
      ortKern.scale.z /= ueber; ortRand.scale.z /= ueber;
    }
    /* Die Geländefläche verdeckt die Auflagen (GPX, KML, Straßen …) hinter einem Hang
     * (12.11.2026, so gewünscht) — in der Darstellung „Gelände“ und auch bei den Punkten, dort
     * unsichtbar, nur als Tiefe. Nur die Fläche, nicht die Bäume: sonst verschwände ein Weg im
     * Wald. Zeigt der Regen sein eigenes Geländemodell, bleibt es dabei. */
    const regenGelaende = regen && regenAnsicht !== 'punkte';
    const gelTiefe = !!gelaende && !regenGelaende;
    auflSzene.traverse(o => { if (o.material) o.material.depthTest = gelTiefe; });
    /* Gebäude mit Dach im Luftbild gehen mit ins Bild der Punkte (gebZielMat): Kanten und
     * Verdeckung wirken dann auch an ihnen. Die Linien der Kanten bleiben dann weg. */
    const gebImZiel = !!(geb && geb.gruppe.visible && dachBild && dachTextur);
    const [gebFlaeche, gebKante] = geb ? geb.gruppe.children : [];
    renderer.setRenderTarget(ziel);
    renderer.clear();
    renderer.render(szene, kamera);
    if (gebImZiel) {
      renderer.autoClear = false;
      gebFlaeche.material = gebZielMat;
      gebZielMat.colorWrite = true;
      renderer.render(gebFlaeche, kamera);
      renderer.autoClear = true;
    }
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(schirmSzene, schirmKamera);
    renderer.autoClear = false;
    if (gelTiefe) {
      // Nur in die Tiefe des Schirms, ohne Farbe (GEL_VS, zurueck)
      const gu = gelaende.material.uniforms, sichtbar = gelaende.visible;
      gelaende.visible = true;
      gelaende.material.colorWrite = false;
      gu.zurueck.value = 1;
      renderer.render(gelaende, kamera);
      gu.zurueck.value = 0;
      gelaende.material.colorWrite = true;
      gelaende.visible = sichtbar;
    }
    if (regen) renderer.render(regen.szene, kamera);
    if (gebImZiel) {
      // Schon im Bild — hier nur noch die Tiefe, damit die Auflagen hinter Häusern verschwinden
      gebZielMat.colorWrite = false;
      renderer.render(gebFlaeche, kamera);
      gebZielMat.colorWrite = true;
      geb.gruppe.visible = false;
    }
    if ((geb && geb.gruppe.visible) || (baeume && baeume.gruppe.visible) || (sockel && sockel.visible)) renderer.render(gebSzene, kamera);
    if (geb) { geb.gruppe.visible = gebImZiel || geb.gruppe.visible; gebFlaeche.material = gebFlaecheMat; }
    if (effekte.linien) renderer.render(linienSzene, kamera);
    boxKlippen();
    /* Fürs PDF ohne die KML-Symbole der Szene: das PDF zeichnet sie selbst (kleiner) — sonst standen sie doppelt da */
    const pdfOhneSym = !!(pdfFang && kmlAufl);
    if (pdfOhneSym) kmlAufl.symGruppe.visible = false;
    /* KML-Punkte hinter oder unter der Geländefläche (30.11.2026 gewünscht): erst blass ohne Tiefentest,
     * darüber wie gewohnt — so sieht man, dass da etwas liegt, und was frei liegt, bleibt kräftig. */
    if (gelTiefe && kmlAufl && kmlAufl.gruppe.visible && kmlAufl.punkte) {
      const mats = kmlAufl.symGruppe.children.map(o => o.material);
      kmlTiefe.bildH.value = renderer.getDrawingBufferSize(kmlTiefe.groesse).y;
      kmlTiefe.halb.value = KML_SYM_PX * renderer.getPixelRatio() * 0.6;
      for (const m of mats) { m.depthTest = false; m.opacity = 0.35; }
      renderer.render(kmlAufl.symGruppe, kamera);
      for (const m of mats) { m.depthTest = true; m.opacity = 1; }
    }
    renderer.render(auflSzene, kamera);
    renderer.render(messSzene, kamera);
    renderer.autoClear = true;
    if (pdfOhneSym) kmlAufl.symGruppe.visible = true;
    // „Ansicht als PDF“: gleich nach dem Zeichnen abgreifen, solange der Puffer noch steht
    if (pdfFang) { const f = pdfFang; pdfFang = null; f(); }
    // Beschriftungen der Messungen an ihre Stelle im Bild
    const r = flaeche.getBoundingClientRect();
    // Griffe der Limitbox: an ihre Stelle, die Doppelpfeile in die Richtung ihrer Achse im Bild
    const griffeDa = box.an > 0 && box.griffe;
    const imBild = p => { v.set(p.x, p.y, p.z * ueber).project(kamera); return { x: (v.x + 1) / 2 * r.width, y: (1 - v.y) / 2 * r.height, sicht: v.z < 1 }; };
    /* Lagen im Bild, fest an der Box (04.12.2026): Seitenpfeile sind 3D (pfeileSetzen), hier nur ihre Mitte fürs
     * Treffen. Verschieben in der Mitte, Drehen am Ring um den Hochpfeil. Gezogen wird ab dem Punkt,
     * an dem man greift (boxZug.t0). */
    for (const g of boxGriffe) {
      const { art } = g.userData;
      let a = null;
      if (griffeDa) {
        if (g.pfeil) { v.copy(g.mitteW).project(kamera); a = { x: (v.x + 1) / 2 * r.width, y: (1 - v.y) / 2 * r.height, sicht: v.z < 1 }; }
        else a = imBild(g.position);
        if (art === 'drehen' && a.sicht) {
          // Ring im Bild abtasten; Wertanzeige rechts am Ring
          const c = welt(g.position);
          g.ringPx = [];
          for (let i = 0; i < RING_TEILE; i++) {
            const t = i / RING_TEILE * Math.PI * 2;
            v.set(c.x + Math.cos(t) * g.ringR, c.y + Math.sin(t) * g.ringR, c.z).project(kamera);
            g.ringPx.push({ x: (v.x + 1) / 2 * r.width, y: (1 - v.y) / 2 * r.height });
          }
          const rechts = g.ringPx.reduce((m, q) => q.x > m.x ? q : m);
          a = { x: rechts.x, y: rechts.y, sicht: true };
        }
      }
      g.el.hidden = !a || !a.sicht;
      if (g.pfeil && g.el.hidden) g.pfeil.visible = false;
      if (g.ring && g.el.hidden) { g.ring.visible = false; g.ringPx = null; }
      if (g.el.hidden) continue;
      g.sx = a.x; g.sy = a.y;
      g.el.style.transform = `translate(${a.x}px, ${a.y}px)`;
    }
    if (boxZug) {
      const { art } = boxZug.g.userData, a = { x: boxZug.g.sx, y: boxZug.g.sy, sicht: !boxZug.g.el.hidden };
      const text = art === 'drehen' ? `${zahl(((box.winkel * 180 / Math.PI) % 360 + 360) % 360, 0)}°`
        : art === 'mitte' ? '' : `${zahl(box.halb[art] * 2, 1)} m`;
      griffWert.hidden = !text || !a.sicht;
      if (!griffWert.hidden) {
        griffWert.textContent = text;
        griffWert.style.transform = `translate(${a.x + 24}px, ${a.y}px) translate(0, -50%)`;
      }
    }
    const mitOrt = ortSchild && ortGruppe.visible ? [{ schilder: [ortSchild] }] : [];
    const katVektor = kataster && kataster.vektor ? kataster : null;
    const aufl = [achsen, strassen, kmlAufl, gipfelAufl, zielAufl, linienAufl, katVektor].filter(a => a && a.gruppe.visible);
    const auflSet = new Set(aufl);
    for (const m of [...aufl.filter(a => a !== strassen && a !== kmlAufl && a !== katVektor), regenAufl, ...messungen, ...(offen ? [offen] : []), ...mitOrt]) {
      // Schilder der Auflagen schneidet die Limitbox mit, Messungen nicht
      const geschnitten = box.an && auflSet.has(m);
      for (const sch of m.schilder) {
        v.copy(sch.p);
        v.z *= ueber;
        v.project(kamera);
        const sicht = v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2 && (!geschnitten || boxZeigt(sch.p.x, sch.p.y, sch.p.z))
          && !(gelTiefe && auflSet.has(m) && hinterHang(sch.p));
        sch.el.hidden = !sicht;
        if (sicht) sch.el.style.transform = `translate(${(v.x + 1) / 2 * r.width}px, ${(1 - v.y) / 2 * r.height}px) ${sch.lage}`;
      }
    }
    if (kmlAufl && auflSet.has(kmlAufl)) kmlNamenSetzen(r, gelTiefe);
    /* Bei schmalen Flächen lagen die Seitenlängen unter der Fläche in der Mitte:
     * Ein kleines Schild, das ein großes (Fläche, Σ, Δh, gesuchte Stelle) berührt,
     * tritt zurück — über alle Messungen und Auflagen hinweg. */
    // Straßennamen ohne Überdeckung; was schon steht (Gipfel, KML, Messungen …), hat Vorrang
    const strFrei = [];
    if (strassen && auflSet.has(strassen)) {
      for (const m of [...aufl, regenAufl, ...messungen, ...(offen ? [offen] : []), ...mitOrt]) {
        if (m === strassen || m === linienAufl || m === katVektor) continue;
        for (const sch of m.schilder) {
          if (sch.el.hidden) continue;
          const k = sch.el.getBoundingClientRect();
          strFrei.push({ left: k.left - r.left, right: k.right - r.left, top: k.top - r.top, bottom: k.bottom - r.top });
        }
      }
      strNamenSetzen(r, strFrei, gelTiefe);
    }
    // Flurstücksnummern zuletzt unter den Namen: Straßen, Gipfel, KML gehen vor
    if (katVektor && auflSet.has(katVektor)) {
      if (!(strassen && auflSet.has(strassen))) {
        for (const m of [...aufl, regenAufl, ...messungen, ...(offen ? [offen] : []), ...mitOrt]) {
          if (m === linienAufl || m === katVektor) continue;
          for (const sch of m.schilder) {
            if (sch.el.hidden) continue;
            const k = sch.el.getBoundingClientRect();
            strFrei.push({ left: k.left - r.left, right: k.right - r.left, top: k.top - r.top, bottom: k.bottom - r.top });
          }
        }
      }
      katNamenSetzen(r, gelTiefe, strFrei);
    }
    // Höhenzahlen, die sich am Schirm berühren: nur die erste bleibt; Straßennamen gehen vor
    if (linienSzene.visible) {
      const frei = strFrei.map(k => ({ left: k.left + r.left, right: k.right + r.left, top: k.top + r.top, bottom: k.bottom + r.top }));
      for (const sch of linienAufl.schilder) {
        if (sch.el.hidden) continue;
        const k = sch.el.getBoundingClientRect();
        if (k.left < 0 || k.right > r.width || k.top < 0 || k.bottom > r.height) continue;
        if (frei.some(g => k.left < g.right + 4 && k.right + 4 > g.left && k.top < g.bottom && k.bottom > g.top)) sch.el.hidden = true;
        else frei.push(k);
      }
    }
    const alle = [...aufl, regenAufl, ...messungen, ...(offen ? [offen] : []), ...mitOrt].flatMap(m => m.schilder).filter(s => !s.el.hidden);
    const gross = alle.filter(s => s.el.classList.contains('gross')).map(s => s.el.getBoundingClientRect());
    if (gross.length) {
      for (const sch of alle) {
        if (sch.el.classList.contains('gross')) continue;
        const k = sch.el.getBoundingClientRect();
        if (gross.some(g => k.left < g.right && k.right > g.left && k.top < g.bottom && k.bottom > g.top)) sch.el.hidden = true;
      }
    }
  }

  /** KML-Namen: je nach kmlNamen aus, nur nah oder immer — nie übereinander (der erste gewinnt).
   *  Die Größe jedes Schilds wird einmal gemessen; danach kein getBoundingClientRect je Bild. */
  function kmlNamenSetzen(r, gelTiefe) {
    const frei = [], ortho = kamera === orthoKamera;
    const mProPxOrtho = ortho ? (orthoKamera.top - orthoKamera.bottom) / orthoKamera.zoom / r.height : 0;
    const tanH = ortho ? 0 : 2 * Math.tan(kamera.fov * Math.PI / 360) / r.height;
    for (const sch of kmlAufl.schilder) {
      sch.el.hidden = true;
      if (kmlNamen === 'aus') continue;
      v.copy(sch.p);
      v.z *= ueber;
      if (kmlNamen === 'nah' && (ortho ? mProPxOrtho : kamera.position.distanceTo(v) * tanH) > KML_NAH_MPX) continue;
      v.project(kamera);
      if (!(v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2)) continue;
      if (box.an && !boxZeigt(sch.p.x, sch.p.y, sch.p.z)) continue;
      if (gelTiefe && hinterHang(sch.p)) continue;
      if (!sch.w) { sch.el.hidden = false; sch.w = sch.el.offsetWidth; sch.h = sch.el.offsetHeight; sch.el.hidden = true; }
      const x = (v.x + 1) / 2 * r.width, y = (1 - v.y) / 2 * r.height;
      // Lage „rechts“: translate(12px, -50%)
      const k = { left: x + 10, right: x + 14 + sch.w, top: y - sch.h / 2 - 1, bottom: y + sch.h / 2 + 1 };
      if (frei.some(g => k.left < g.right && k.right > g.left && k.top < g.bottom && k.bottom > g.top)) continue;
      frei.push(k);
      sch.el.hidden = false;
      sch.el.style.transform = `translate(${x}px, ${y}px) ${sch.lage}`;
    }
  }

  /** Straßennamen entzerren: in der Reihenfolge der Schilder (Vorrang) je die erste Stelle aus
   *  sch.wahl, die im Bild liegt und kein schon gesetztes Schild berührt; sonst bleibt der Name weg.
   *  Die Größe jedes Schilds wird einmal gemessen — sein Text ändert sich nicht. */
  function strNamenSetzen(r, frei, gelTiefe) {
    const box0 = box.an;
    for (const sch of strassen.schilder) {
      sch.el.hidden = true;
      for (const p of sch.wahl) {
        v.copy(p);
        v.z *= ueber;
        v.project(kamera);
        if (!(v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05)) continue;
        if (box0 && !boxZeigt(p.x, p.y, p.z)) continue;
        if (gelTiefe && hinterHang(p)) continue;
        if (!sch.w) { sch.el.hidden = false; sch.w = sch.el.offsetWidth; sch.h = sch.el.offsetHeight; sch.el.hidden = true; }
        const x = (v.x + 1) / 2 * r.width, y = (1 - v.y) / 2 * r.height;
        // Lage „oben“: translate(-50%, -125%) — dazu ein paar Pixel Luft
        const k = { left: x - sch.w / 2 - 3, right: x + sch.w / 2 + 3, top: y - 1.25 * sch.h - 2, bottom: y - 0.25 * sch.h + 2 };
        if (frei.some(g => k.left < g.right && k.right > g.left && k.top < g.bottom && k.bottom > g.top)) continue;
        frei.push(k);
        sch.el.hidden = false;
        sch.el.style.transform = `translate(${x}px, ${y}px) ${sch.lage}`;
        break;
      }
    }
  }

  /* Unten steht nur die Pflichtangabe (CC BY 4.0). Bedienung, Kachel, Punkte
   * und Zeiten stehen in der Tafel unter „Ausschnitt"; die Bedienung zeigt sich
   * beim Öffnen einige Sekunden über der Fußzeile — alles zusammen waren unten
   * fünf Zeilen (so nicht gewollt, 04.11.2026). */
  const finger = window.matchMedia('(pointer: coarse)').matches;
  const bedienung = finger ? 'Ein Finger drehen · zwei Finger schieben und zoomen · Doppeltipp: Drehpunkt'
    : 'Ziehen: drehen · rechte Taste oder Shift: schieben · Rad: zoomen · Doppelklick: Drehpunkt';
  quellenNeu();
  $('.lz-info').innerHTML = [
    info.kachel ? `Kachel ${info.kachel}` : '',
    `${d.anzahl.toLocaleString('de-DE')} Punkte${d.schritt > 1 ? `, jeder ${d.schritt}.` : ''} · ${info.unterzeile || `${info.seite} × ${info.seite} m`}`,
    // ausDatei: so viele Kacheln kamen schon entpackt vom Gerät (<kachel>.pts) — gelesen, nicht entpackt
    d.zeiten ? [d.zeiten.megabyte ? `Laden ${zahl(d.zeiten.laden, 0)} s (${zahl(d.zeiten.megabyte, 0)} MB)`
      : d.zeiten.ausDatei && d.zeiten.ausDatei === d.zeiten.kacheln ? 'Entpackt vom Gerät' : 'Kacheln aus dem Speicher',
      `${d.zeiten.ausDatei === d.zeiten.kacheln ? 'Lesen' : d.zeiten.ausDatei ? 'Lesen und Entpacken' : 'Entpacken'} ${zahl(d.zeiten.lesen, 0)} s`, d.normalen ? `Normalen ${zahl(d.zeiten.normalen, 0)} s` : 'Normalen im Hintergrund'].join(' · ') : '',
    bedienung
  ].filter(Boolean).map(z => `<p class="fine">${z}</p>`).join('');
  const tipp = $('.lz-tipp');
  tipp.textContent = bedienung;
  setTimeout(() => tipp.classList.add('weg'), 6000);
  reglerZeigen();
  faerben();
  zielBauen();
  kmlBauen();
  gipfelLaden();
  achsenLaden();

  /* ---------- Einstellungen merken ----------
   * Beim nächsten Öffnen wieder so wie zuletzt (so gewünscht, 07.11.2026): Färbung,
   * Regler, Effekte, Klassen, Auflagen samt Dächern, Kamera, Hintergrund, offene
   * Abschnitte der Tafel. Nicht: Blickrichtung (anderer Ausschnitt), Messungen,
   * Regen, Export. Gespeichert beim Schließen und wenn die App in den Hintergrund
   * geht — wird sie dort beendet, kommt schliessen nicht mehr. */
  function einstStand() {
    const hier = new Set(d.klassen.map(([k]) => k));
    const klassenAus = [...wurzel.querySelectorAll('[data-klasse]')].filter(b => !b.classList.contains('is-on')).map(b => Number(b.dataset.klasse));
    return {
      faerbung: faerbungWahl, groesseRel: groesse.value / 100 / abstandPunkte, edl: Number(edlRegler.value),
      licht: lichtRegler.disabled ? gemerkt.licht : Number(lichtRegler.value),
      effekte: { ...effekte },
      // Klassen, die es hier nicht gibt, bleiben, wie sie zuletzt waren
      klassenAus: [...(gemerkt.klassenAus || []).filter(k => !hier.has(k)), ...klassenAus],
      geb: geb ? geb.gruppe.visible : gebLaeuft || false, dach: gebArt, sockel: !!(sockel && sockel.visible),
      achsen: achsen ? achsen.gruppe.visible : gemerkt.achsen,
      strassen: strassen ? strassen.gruppe.visible : strLaedt || false, strBreite: strBreite(),
      kataster: kataster ? kataster.gruppe.visible : katLaedt || false, katVerdeckt,
      baeume: !!(baeume && baeume.gruppe.visible),
      kmlBreite: kmlAufl && kmlAufl.linien.length ? kmlBreite() : gemerkt.kmlBreite,
      kml: kmlAufl && kmlAufl.anzahl ? kmlAufl.gruppe.visible : gemerkt.kml, kmlNamen,
      gipfel: gipfelAufl ? gipfelAufl.gruppe.visible : gemerkt.gipfel,
      kamera: kamera === orthoKamera ? 'ortho' : 'perspektive',
      darstellung: gelaende ? darstellung : gemerkt.darstellung,
      grund: wurzel.dataset.grund,
      // Nach Schlüssel (data-abschnitt), nicht nach Stelle — seit dem Umbau am 19.11.2026
      offen: Object.fromEntries([...tafel.querySelectorAll('details[data-abschnitt]')].map(x => [x.dataset.abschnitt, x.open])),
      stil: typeof stilAktiv === 'string' ? stilAktiv : undefined
    };
  }
  function einstSpeichern() {
    try { localStorage.setItem(EINST_SCHLUESSEL, JSON.stringify(einstStand())); } catch { /* privates Fenster o. Ä. */ }
  }
  function einstAnwenden(g) {
    const klick = sel => { const b = $(sel); if (b && !b.hidden && !b.disabled) b.click(); return b; };
    // Erst die Färbung: „Normalen“ und „Intensität“ stellen den Schatten selbst, die Regler danach
    if (g.faerbung && g.faerbung !== faerbung) klick(`[data-faerbung="${g.faerbung}"]`);
    const regler = (el, w) => { if (Number.isFinite(w) && !el.disabled) el.value = String(w); };
    if (Number.isFinite(g.groesseRel) && g.groesseRel > 0) groesse.value = groesseAus(g.groesseRel);
    regler(edlRegler, g.edl); regler(lichtRegler, g.licht);
    reglerZeigen();
    for (const [art, an] of Object.entries(g.effekte || {})) if (an && !effekte[art]) klick(`[data-effekt="${art}"]`);
    for (const k of g.klassenAus || []) { const b = $(`[data-klasse="${k}"]`); if (b && b.classList.contains('is-on')) b.click(); }
    if (g.geb && info.gebaeude) gebKnopf.click();
    if (g.darstellung === 'gelaende') darstellungSetzen('gelaende');
    if (g.dach && g.dach !== 'grau' && g.dach !== 'glas' && info.gebaeude && (g.dach !== 'luftbild' || info.luftbild)) dachSetzen(g.dach);
    if (g.sockel && !sockelKnopf.hidden) sockelSetzen(true);
    if (g.strassen && strKnopf && info.strassen) strKnopf.click();
    if (g.kataster && katKnopf && (info.kataster || info.flurstuecke)) katKnopf.click();
    if (g.baeume && baumKnopf && !baumKnopf.hidden) baeumeZeigen(true);
    if (g.kamera === 'ortho') klick('[data-kamera="ortho"]');
    if (g.grund && g.grund !== wurzel.dataset.grund) klick(`.lz-tafel [data-grund="${g.grund}"]`);
    if (g.offen && !Array.isArray(g.offen)) tafel.querySelectorAll('details[data-abschnitt]').forEach(x => {
      if (typeof g.offen[x.dataset.abschnitt] === 'boolean') x.open = g.offen[x.dataset.abschnitt];
    });
  }
  einstAnwenden(gemerkt);

  /* ---------- Stile ----------
   * Drei feste Zusammenstellungen (18.11.2026: „mach diese 3 Presets mal fest“ — von seinem
   * Tablet abgelesen). Anders als einstAnwenden schalten sie auch aus. groesse in Metern;
   * fehlt sie, bleibt die Punktgröße. klassenAus: diese Klassen aus, alle anderen an; nurBoden: nur BODEN an. */
  const STILE = {
    // 30.11.2026: etwas Schatten, Kanten und Verdeckung dazu (vorher 0 / 0 / aus) — das Luftbild allein wirkte flach
    realismus: { darstellung: 'gelaende', groesse: 0.4, faerbung: 'luftbild', licht: 35, edl: 15,
      effekte: { verdeckung: true, kugeln: true, linien: false }, klassenAus: [6, 18],
      geb: true, dach: 'luftbild', sockel: false, achsen: true, strassen: true, kataster: false, kamera: 'perspektive', grund: 'verlauf' },
    hoehe: { darstellung: 'gelaende', groesse: 0.4, faerbung: 'hoehe', licht: 55, edl: 20,
      effekte: { verdeckung: true, kugeln: true, linien: true }, klassenAus: [6, 18],
      geb: true, dach: 'glas', sockel: false, achsen: true, strassen: false, kataster: false, kamera: 'perspektive', grund: 'verlauf' },
    // Geländeanalyse (18.11.2026 statt „Neigung“ mit Bewuchs): nur Boden, als Fläche, wo es ein Bodenraster gibt
    gelaende: { darstellung: 'gelaende', faerbung: 'neigung', licht: 100, edl: 10,
      effekte: { verdeckung: false, kugeln: false, linien: true }, nurBoden: true,
      geb: false, sockel: false, achsen: true, strassen: false, kataster: false, kamera: 'perspektive', grund: 'verlauf' },
    // Modell (18.11.2026, nach dem Video zu STEP Topo): weißes Massenmodell, Bäume aus den Laserpunkten, Sockel
    modell: { darstellung: 'gelaende', faerbung: 'weiss', licht: 80, edl: 35,
      effekte: { verdeckung: false, kugeln: false, linien: false }, nurBoden: true,
      geb: true, dach: 'weiss', sockel: true, baeume: true, achsen: false, strassen: false, kataster: false, kamera: 'perspektive', grund: 'verlauf' }
  };
  const stilKnoepfe = wurzel.querySelectorAll('[data-stil]');
  let stilAktiv = null, stilWendet = false;
  const stilMarkieren = art => {
    stilAktiv = art;
    stilKnoepfe.forEach(b => b.classList.toggle('is-on', b.dataset.stil === art));
  };
  function stilAnwenden(art) {
    const g = STILE[art];
    if (!g) return;
    stilWendet = true;
    try {
      const klick = sel => { const b = typeof sel === 'string' ? $(sel) : sel; if (b && !b.hidden && !b.disabled) b.click(); };
      if (g.darstellung && gelaende && g.darstellung !== darstellung) darstellungSetzen(g.darstellung);
      // Färbung vor den Reglern: „Normalen“ und „Intensität“ stellen den Schatten selbst
      /* Ohne Luftbild (PW-Viewer, Drohnenwolken) zeigt Realismus die eigenen Farben der Wolke —
       * sonst blieb die vorige Färbung stehen, nach „Modell“ also Weiß (30.11.2026) */
      const fWahl = g.faerbung === 'luftbild' && !info.luftbild ? (d.rgb ? 'rgb' : 'hoehe') : g.faerbung;
      if (fWahl && fWahl !== faerbungWahl) klick(`[data-faerbung="${fWahl}"]`);
      if (Number.isFinite(g.groesse)) groesse.value = String(Math.min(400, Math.max(5, Math.round(g.groesse * 20) * 5)));
      edlRegler.value = String(g.edl);
      if (!lichtRegler.disabled) lichtRegler.value = String(g.licht);
      reglerZeigen();
      for (const e of Object.keys(effekte)) if (!!g.effekte[e] !== effekte[e]) klick(`[data-effekt="${e}"]`);
      wurzel.querySelectorAll('.lz-klassenliste [data-klasse]').forEach(b => {
        const k = Number(b.dataset.klasse), soll = g.nurBoden ? BODEN.has(k) : !g.klassenAus.includes(k);
        if (soll !== b.classList.contains('is-on')) b.click();
      });
      if (info.gebaeude) {
        const gebAn = geb ? geb.gruppe.visible : gebLaeuft;
        if (g.geb !== gebAn) klick(gebKnopf);
        if (g.geb && g.dach && g.dach !== gebArt && (g.dach !== 'luftbild' || info.luftbild)) dachSetzen(g.dach);
      }
      if (!sockelKnopf.hidden && !!g.sockel !== !!(sockel && sockel.visible)) sockelSetzen(!!g.sockel);
      if (baumKnopf && !baumKnopf.hidden && !!g.baeume !== !!(baeume && baeume.gruppe.visible)) baeumeZeigen(!!g.baeume);
      if (info.achsen) {
        if (achsen) { if (g.achsen !== achsen.gruppe.visible) klick(achsKnopf); }
        else gemerkt.achsen = g.achsen;        // lädt noch — achsenLaden schaut nach gemerkt.achsen
      }
      if (info.strassen && strKnopf) {
        const strAn = strassen ? strassen.gruppe.visible : strLaedt;
        if (g.strassen !== strAn) klick(strKnopf);
      }
      if ((info.kataster || info.flurstuecke) && katKnopf) {
        const katAn = kataster ? kataster.gruppe.visible : katLaedt;
        if (g.kataster !== katAn) klick(katKnopf);
      }
      if (g.kamera && (g.kamera === 'ortho') !== (kamera === orthoKamera)) klick(`[data-kamera="${g.kamera}"]`);
      if (g.grund && g.grund !== wurzel.dataset.grund) klick(`.lz-tafel [data-grund="${g.grund}"]`);
    } finally { stilWendet = false; }
    stilMarkieren(art);
  }
  stilKnoepfe.forEach(b => b.addEventListener('click', () => stilAnwenden(b.dataset.stil)));
  // Wer danach selbst etwas verstellt, ist nicht mehr in diesem Stil
  const stilVerlassen = ev => {
    if (stilWendet || !stilAktiv || ev.target.closest('.lz-stil, summary')) return;
    if (!ev.target.closest('button, input')) return;
    stilMarkieren(null);
  };
  tafel.addEventListener('click', stilVerlassen);
  tafel.addEventListener('input', stilVerlassen);
  // Der zuletzt gewählte Stil bleibt markiert, solange die gemerkte Einstellung ihm noch entspricht
  if (STILE[gemerkt.stil]) {
    const g = STILE[gemerkt.stil];
    if (g.faerbung === gemerkt.faerbung && g.edl === gemerkt.edl && g.grund === gemerkt.grund) stilMarkieren(gemerkt.stil);
  }

  const imHintergrund = () => { if (document.visibilityState === 'hidden') einstSpeichern(); };
  document.addEventListener('visibilitychange', imHintergrund);
  bild();

  function schliessen() {
    if (!laeuft) return;
    einstSpeichern();
    document.removeEventListener('visibilitychange', imHintergrund);
    laeuft = false;
    beobachter.disconnect();
    desktop.removeEventListener('change', anordnen);
    steuerung.stopListenToKeyEvents();
    steuerung.dispose();
    for (const m of offen ? [...messungen, offen] : messungen) wegNehmen(m);
    ortAus();
    clearTimeout(hinweisUhr); clearTimeout(bedientUhr);
    ortRand.geometry.dispose(); ortRandMat.dispose(); ortMat.dispose(); ortFlaecheGeo.dispose(); ortFlaecheMat.dispose();
    ortRing.geometry.dispose(); ortRingMat.dispose();
    if (geb) geb.gruppe.children.forEach(c => c.geometry.dispose());
    auflSzene.traverse(o => { if (o.geometry && o.geometry !== kugelGeo) o.geometry.dispose(); });
    strMats.forEach(m => m.dispose());
    achsMat.dispose(); zielMat.dispose(); zielLinieMat.dispose(); kmlMats.forEach(m => m.dispose()); kmlSymTex.forEach(t => t.dispose());
    if (kmlAufl) kmlAufl.symGruppe.traverse(o => { if (o.isPoints) { o.geometry.dispose(); o.material.dispose(); } });
    gebFlaecheMat.dispose(); gebKanteMat.dispose(); gebZielMat.dispose(); if (dachTextur) dachTextur.dispose(); linienMat.dispose(); linienHauptMat.dispose();
    linienSzene.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    if (regen) regen.entsorgen();
    geo.dispose(); material.dispose(); edl.dispose(); ziel.dispose(); schirm.geometry.dispose();
    kugelGeo.dispose(); kugelMat.dispose(); linieMat.dispose(); strichMat.dispose();
    /* dispose() gibt den WebGL-Kontext nicht frei: Browser halten nur rund 16, danach
     * verliert der älteste — womöglich der von MapLibre oder dem Radar. */
    renderer.dispose();
    renderer.forceContextLoss();
    nordEntsorgen();
    document.removeEventListener('keydown', taste);
    wurzel.remove();
    if (beimSchliessen) beimSchliessen();
  }
  const taste = ev => { if (ev.key === 'Escape') schliessen(); };
  document.addEventListener('keydown', taste);
  $('.lz-zu').addEventListener('click', schliessen);
  // Für die Zurück-Geste in app.js: erst ein Hinweis in der Ansicht, beim zweiten Mal zu
  schliessen.hinweis = hinweis;
  return schliessen;
}
