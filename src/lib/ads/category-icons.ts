// Icons of the category picker's rows: one 24×24 outline icon (stroke 1.7) per top-level category, keyed by the
// first part of the category ID (IDs checked against public/data/category_attributes.json). Deeper rows take their
// top-level icon unless a keyword in their name gives a better one. Paths are `d` values, an icon may need several.

const PHONE = ['M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z'];
const MUSIC = ['M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2z'];
const CAMERA = [
  'M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z',
  'M15 13a3 3 0 11-6 0 3 3 0 016 0z',
];
const MONITOR = ['M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z'];
const BOLT = ['M13 10V3L4 14h7v7l9-11h-7z'];
const TICKET = ['M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z'];
const TV = ['M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z'];
const CLOCK = ['M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z'];
const COG = [
  'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z',
  'M15 12a3 3 0 11-6 0 3 3 0 016 0z',
];
const HEART = ['M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z'];
const TAG = ['M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z'];

/** Icon of a top-level category by its ID; the 15 areas of the catalog. */
const TOP_LEVEL_ICONS: Record<string, string[]> = {
  // Auto, Rad & Boot
  '210': ['M8 17h.01M16 17h.01M5 11l1.5-4.5A2 2 0 018.4 5h7.2a2 2 0 011.9 1.5L19 11m-14 0h14m-14 0v5a1 1 0 001 1h1a1 1 0 001-1v-1h8v1a1 1 0 001 1h1a1 1 0 001-1v-5'],
  // Dienstleistungen
  '297': ['M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z'],
  // Eintrittskarten & Tickets
  '231': TICKET,
  // Elektronik
  '161': PHONE,
  // Familie, Kind & Baby
  '17': ['M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2m8-10a4 4 0 100-8 4 4 0 000 8zm11 10v-2a4 4 0 00-3-3.87m-4-12a4 4 0 010 7.75'],
  // Freizeit, Hobby & Nachbarschaft
  '185': ['M12 2a10 10 0 100 20 10 10 0 000-20zm0 0v20M2 12h20'],
  // Haus & Garten
  '80': ['M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6'],
  // Haustiere
  '130': ['M12 14c-2.5 0-4.5 1.8-4.5 4 0 1.2 1 2 2.2 2h4.6c1.2 0 2.2-.8 2.2-2 0-2.2-2-4-4.5-4zM7.5 10.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3zm9 0a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM12 7.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z'],
  // Immobilien
  '195': ['M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4'],
  // Jobs
  '102': ['M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v2m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z'],
  // Mode & Beauty
  '153': ['M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z'],
  // Musik, Filme & Bücher
  '73': MUSIC,
  // Nachbarschaftshilfe
  '400': HEART,
  // Unterricht & Kurse
  '235': [
    'M12 14l9-5-9-5-9 5 9 5z',
    'M12 14l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z',
  ],
  // Verschenken & Tauschen
  '272': ['M12 8v13m0-13V6a2 2 0 112 2h-2zm0 0V5.5A2.5 2.5 0 109.5 8H12zm-7 4h14M5 12a2 2 0 110-4h14a2 2 0 110 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7'],
};

/** Deeper rows: the first keyword found in the name wins. */
const KEYWORD_ICONS: Array<[string[], string[]]> = [
  [['audio', 'hifi'], MUSIC],
  [['foto', 'kamera'], CAMERA],
  [['handy', 'handys', 'smartphone'], PHONE],
  [['notebook', 'tablet', 'computer'], MONITOR],
  [['haushaltsgerät'], BOLT],
  [['videospiel', 'konsole'], TICKET],
  [['tv'], TV],
  [['smartwatch', 'wearable'], CLOCK],
  [['fitness'], HEART],
  [['zubehör', 'ladekabel'], BOLT],
  [['ersatzteil', 'reparatur'], COG],
  [['armband', 'case'], TAG],
];

/** Icon for anything the map does not know. */
export const FALLBACK_CATEGORY_ICON = TAG;

/** The `d` values of the icon for a category row: `id` is the row's ID prefix (or leaf ID), `label` its name. */
export function categoryIconPaths(id: string, label: string): string[] {
  if (id.includes('/')) {
    const words = label.toLowerCase().split(/[^a-zäöüß]+/).filter(Boolean);
    const hit = KEYWORD_ICONS.find(([keywords]) => keywords.some((k) => words.some((w) => w.startsWith(k))));
    if (hit) return hit[1];
  }
  return TOP_LEVEL_ICONS[id.split('/')[0]] ?? FALLBACK_CATEGORY_ICON;
}

/** IDs of the top-level categories the map covers. */
export const TOP_LEVEL_ICON_IDS = Object.keys(TOP_LEVEL_ICONS);
