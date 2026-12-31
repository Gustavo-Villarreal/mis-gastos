export const CATEGORIES = [
  "groceries", "restaurants", "fuel", "transport", "utilities", "subscriptions", "shopping",
  "health", "travel", "entertainment", "education", "home", "housing", "family", "taxes", "cash",
  "loans", "cards", "deferred", "fees", "other",
  "uncategorised",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** Categories a person can choose; the rest are assigned from the kind of charge. */
export const CHOOSABLE = CATEGORIES.filter((c) => !["loans", "cards", "deferred", "fees", "uncategorised"].includes(c));

/** Common merchants and words in Mexico. Order matters: the first match wins. */
const RULES: [Category, RegExp][] = [
  ["fuel", /\b(OXXO GAS|GAS(OLINERA|OLINERIA)?|PEMEX|SHELL|BP|MOBIL|G500|HIDROSINA|PETRO ?7|REPSOL)\b/],
  ["subscriptions", /NETFLIX|SPOTIFY|DISNEY|HBO|PRIME ?(SUB|VIDEO)|YOUTUBE|GOOGLE ?ONE|ICLOUD|APPLE\.COM|MICROSOFT|CRUNCHYROLL|DROPBOX|ADOBE|OPENAI|CLAUDE|PATREON|VIX\b/],
  ["restaurants", /\b(UBER ?EATS|RAPPI|DIDI ?FOOD|REST|RESTAURANTE?|TACOS?|TAQUERIA|CAFE|CAFETERIA|STARBUCKS|SUSHI|PIZZA|PIZZERIA|BURGER|CARLS JR|MCDONALDS?|KFC|DOMINOS|VIPS|TOKS|SANBORNS CAFE|CHILIS|WINGSTOP|LITTLE CAESARS|SUBWAY|ALITAS|MARISCOS|COCINA|TH|TIM HORTONS|FIREHOUSE|BAR|CANTINA|NIEVES|HELADOS)\b/],
  ["groceries", /\b(HEB|H-E-B|SORIANA|WALMART|WAL ?MART|BODEGA AURRERA|AURRERA|CHEDRAUI|COSTCO|SAMS?|LA COMER|CITY MARKET|FRESKO|SUPERAMA|ALSUPER|S-?MART|CASA LEY|MERCO|OXXO|7 ?ELEVEN|SEVEN|CIRCLE K|TIENDAS 3B|ABARROTES|SUPER|CARNES|CARNICERIA|FRUTERIA|PANADERIA|TORTILLERIA|ALIMENTOS)\b/],
  ["travel", /VIVA ?AEROBUS|VOLARIS|AEROMEXICO|AIRBNB|BOOKING|EXPEDIA|DESPEGAR|HOTEL|TRIVAGO|\bAEREOS?\b|\bADO\b/],
  ["transport", /\b(UBER|DIDI|CABIFY|INDRIVE|TAG|IAVE|PASE|CAPUFE|ESTACIONAMIENTO|PARKING|PARKIMOVIL|METRO|ECOBICI)\b/],
  ["utilities", /\b(CFE|TELCEL|TELMEX|ATT|AT&T|MOVISTAR|TOTAL ?PLAY|IZZI|MEGACABLE|SKY|NATURGY|AGUA|BAIT)\b/],
  ["health", /FARMACIA|\bFARM\b|BENAVIDES|GUADALAJARA|SAN PABLO|DEL AHORRO|HOSPITAL|CLINICA|DENTAL|DENTISTA|LABORATORIO|MEDIC[AO]|OPTICA|\bGYM\b|SMART ?FIT/],
  ["entertainment", /STEAM|EPIC GAMES|PLAYSTATION|NINTENDO|XBOX|NVIDIA|CINEPOLIS|CINEMEX|TICKETMASTER|\bBOLETIA\b/],
  ["housing", /\bRENTA\b(?! (DE )?AUTO)|HIPOTECA/],
  ["taxes", /\bSAT\b|\bPREDIAL\b|TENENCIA/],
  ["home", /HOME DEPOT|IKEA|SODIMAC|FERRETERIA|MUEBLE|CONSTRURAMA/],
  ["education", /UNIVERSIDAD|COLEGIO|ESCUELA|UDEMY|COURSERA|PLATZI|LIBRERIA|GANDHI/],
  ["shopping", /AMAZON|MERCADO ?(LIBRE|PAGO)|LIVERPOOL|PALACIO DE HIERRO|SEARS|SUBURBIA|COPPEL|ELEKTRA|SHEIN|TEMU|ALIEXPRESS|ZARA|H&M|C ?& ?A|MINISO|BEST BUY|SANBORNS|\bBOUT(IQUE)?\b|DECATHLON|INNOVASPORT|EBAY/],
];

/** Payment processors that print their own name before the merchant's. */
const PROCESSOR = /^(PAY ?PAL|MERPAGO|CLIP( MX)?|STR(IPE)?|WL|TTO PAY|D ?LOCAL|PAYU(MEX)?|OPLINEA|CONEKTA|OPENPAY|KSK|MITPOLO|SQ|EBANX|ZETTLE|BILLPOCKET)\s*\*\s*/i;

/** The name used to group purchases and to remember corrections. */
export function merchantName(description: string): string {
  const base = description
    .replace(/^\d{2} DE \d{2} /i, "")
    .replace(/ A \d{1,2} MESES.*$/i, "")
    .replace(/ A MESES$/i, "")
    .trim();
  const name = base.replace(PROCESSOR, "").replace(/\*+$/, "").trim();
  return (name || base).toUpperCase();
}

export function guessCategory(merchant: string): Category {
  return RULES.find(([, pattern]) => pattern.test(merchant))?.[0] ?? "uncategorised";
}
