/**
 * LEGACY data migration for upstream #1397 (first bot build without aliases: 2687db6, 2026-11-14): the bot no longer
 * accepts deprecated category aliases, so ad files naming one of the 145 aliases
 * fail at publish with CategoryResolutionError. Every alias is rewritten to the ID of its category. No capability check:
 * the rewrite runs for every bot version; targets with four levels (161/227/nintendo/dsi, 161/227/playstation/psp,
 * 161/227/nintendo/wii) may not resolve on bots that still accepted aliases. Aliases whose old target is gone from the
 * catalog point to the closest existing category.
 *
 * Call sites: lib/ads/ad-list.ts (the import and two `LEGACY` lines in buildAdList, which serves GET /api/ads). Its notes
 * reach the user via `legacy_notes` (useAds AdsResponse → toast in (app)/ads/page.tsx).
 * Remove after 2027-02-21: delete this file + its test and the call site; drop `legacy_notes` too if no other shim uses it.
 */
import path from 'path';
import { computeContentHash } from '@/lib/ads/content-hash';
import { readConfig } from '@/lib/yaml/config';

const LEGACY_CATEGORY_ALIASES: Record<string, string> = {
  'Elektronik': '161/168',
  'Audio_und_Hifi': '161/172/sonstiges',
  'CD_Player': '161/172/cd_player',
  'Kopfhörer': '161/172/lautsprecher_kopfhoerer',
  'Lautsprecher': '161/172/lautsprecher_kopfhoerer',
  'MP3_Player': '161/172/mp3_player',
  'Radio': '161/172/radio_receiver',
  'Reciver': '161/172/radio_receiver',
  'Stereoanlagen': '161/172/stereoanlagen',
  'Dienstleistungen_Elektronik': '161/226',
  'Foto': '161/245/other',
  'Kameras': '161/245/camera',
  'Objektive': '161/245/lens',
  'Foto_Zubehör': '161/245/equipment',
  'Kamera_Equipment': '161/245/camera_and_equipment',
  'Handys': '161/173/sonstige',
  'Handy_Apple': '161/173/apple',
  'Handy_HTC': '161/173/htc_handy',
  'Handy_LG': '161/173/lg_handy',
  'Handy_Motorola': '161/173/motorola_handy',
  'Handy_Nokia': '161/173/nokia_handy',
  'Handy_Samsung': '161/173/samsung_handy',
  'Handy_Siemens': '161/173/siemens_handy',
  'Handy_Sony': '161/173/sony_handy',
  'Faxgeräte': '161/407',
  'Telefone': '161/407',
  'Haushaltsgeräte': '161/176/sonstige',
  'Haushaltkleingeräte': '161/176/haushaltskleingeraete',
  'Herde': '161/176/herde_backoefen',
  'Backöfen': '161/176/herde_backoefen',
  'Kaffemaschinen': '161/176/kaffee_espressomaschinen',
  'Espressomaschinen': '161/176/kaffee_espressomaschinen',
  'Kühlschränke': '161/176/kuehlschraenke_gefriergeraete',
  'Gefriergeräte': '161/176/kuehlschraenke_gefriergeraete',
  'Spülmaschinen': '161/176/spuelmaschinen',
  'Staubsauger': '161/176/staubsauger',
  'Waschmaschinen': '161/176/waschmaschinen_trockner',
  'Trockner': '161/176/waschmaschinen_trockner',
  'Konsolen': '161/279/weitere',
  'Pocket_Konsolen': '161/279/weitere',
  'Playstation': '161/279/playstation',
  'XBox': '161/279/xbox',
  'Wii': '161/279/nintendo',
  'Notebooks': '161/278',
  'PCs': '161/228',
  'PC-Zubehör': '161/225/sonstiges',
  'Drucker': '161/225/drucker_scanner',
  'Scanner': '161/225/drucker_scanner',
  'Festplatten': '161/225/festplatten_laufwerke',
  'Laufwerke': '161/225/festplatten_laufwerke',
  'Gehäuse': '161/225/gehaeuse',
  'Grafikkarten': '161/225/grafikkarten',
  'Kabel': '161/225/kabel_adapter',
  'Adapter': '161/225/kabel_adapter',
  'Mainboards': '161/225/mainboards',
  'Monitore': '161/225/monitore',
  'Multimedia': '161/225/multimedia',
  'Netzwerk': '161/225/netzwerk_modem',
  'CPUs': '161/225/prozessor_cpu',
  'Prozessoren': '161/225/prozessor_cpu',
  'Speicher': '161/225/speicher',
  'Software': '161/225/software',
  'Mäuse': '161/225/tastatur_maus',
  'Tastaturen': '161/225/tastatur_maus',
  'Tablets_Reader': '161/285/weitere',
  'iPad': '161/285/ipad',
  'Kindle': '161/285/kindle',
  'Tablets_Samsung': '161/285/samsung_tablets',
  'TV_Video': '161/175/weitere',
  'DVD-Player': '161/175/dvdplayer_recorder',
  'Recorder': '161/175/dvdplayer_recorder',
  'Fernseher': '161/175/fernseher',
  'Reciever': '161/175/tv_receiver',
  'Videospiele': '161/227/sonstige',
  'Videospiele_DS': '161/227/nintendo/dsi',
  'Videospiele_PSP': '161/227/playstation/psp',
  'Videospiele_Nintendo': '161/227/nintendo',
  'Videospiele_Playstation': '161/227/playstation',
  'Videospiele_XBox': '161/227/xbox',
  'Videospiele_Wii': '161/227/nintendo/wii',
  'Videospiele_PC': '161/227/pc_spiele',
  'Autoreifen': '210/223/reifen_felgen',
  'Sammeln': '185/234/sonstige',
  'Beauty': '153/224/sonstiges',
  'Gesundheit': '153/224/gesundheit',
  'Mode': '153/155',
  'Damenschuhe': '153/159/sonstiges',
  'Damen_Ballerinas': '153/159/ballerinas',
  'Damen_Halbschuhe': '153/159/halb_schnuerschuhe',
  'Damen_Hausschuhe': '153/159/hausschuhe',
  'Damen_High_Heels': '153/159/pumps',
  'Damen_Pumps': '153/159/pumps',
  'Damen_Sandalen': '153/159/sandalen',
  'Damen_Schnürschuhe': '153/159/halb_schnuerschuhe',
  'Damen_Sportschuche': '153/159/sneaker_sportschuhe',
  'Damen_Sneaker': '153/159/sneaker_sportschuhe',
  'Damen_Stiefel': '153/159/stiefel',
  'Damen_Stiefeletten': '153/159/stiefel',
  'Damen_Outdoorschuhe': '153/159/outdoor_wanderschuhe',
  'Damen_Wanderschuhe': '153/159/outdoor_wanderschuhe',
  'Herrenschuhe': '153/158/sonstiges',
  'Herren_Halbschuhe': '153/158/halb_schnuerschuhe',
  'Herren_Hausschuhe': '153/158/hausschuhe',
  'Herren_Sandalen': '153/158/sandalen',
  'Herren_Schnürschuhe': '153/158/halb_schnuerschuhe',
  'Herren_Sportschuche': '153/158/sneaker_sportschuhe',
  'Herren_Sneaker': '153/158/sneaker_sportschuhe',
  'Herren_Stiefel': '153/158/stiefel',
  'Herren_Stiefeletten': '153/158/stiefel',
  'Herren_Outdoorschuhe': '153/158/outdoor_wanderschuhe',
  'Herren_Wanderschuhe': '153/158/outdoor_wanderschuhe',
  'Familie_Kind_Baby': '17/18',
  'Altenpflege': '17/236',
  'Babysitter': '17/237',
  'Buggys': '17/25',
  'Babyschalen': '17/21',
  'Baby-Ausstattung': '17/258',
  'Kinderbetreuung': '17/237',
  'Kindersitze': '17/21',
  'Kinderwagen': '17/25',
  'Spielzeug': '17/23/sonstiges',
  'Actionfiguren': '17/23/actionfiguren',
  'Babyspielzeug': '17/23/babyspielzeug',
  'Barbie': '17/23/puppen',
  'Dreirad': '17/23/dreirad',
  'Gesellschaftsspiele': '17/23/gesellschaftsspiele',
  'Holzspielzeug': '17/23/sonstiges',
  'Duplo': '17/23/bausteine_konstruktion',
  'LEGO': '17/23/bausteine_konstruktion',
  'Lernspielzeug': '17/23/lernspielzeug',
  'Playmobil': '17/23/actionfiguren',
  'Puppen': '17/23/puppen',
  'Spielzeugautos': '17/23/spielzeug_autos',
  'Spielzeug_draussen': '17/23/spielzeug_draussen',
  'Stofftiere': '17/23/stofftiere',
  'Wohnzimmer_Regale': '80/88/regale',
  'Wohnzimmer_Schraenke': '80/88/schraenke',
  'Wohnzimmer_Sitzmoebel': '80/88/sitzmoebel',
  'Wohnzimmer_Sofas_Sitzgarnituren': '80/88/sofas_sitzgarnituren',
  'Wohnzimmer_Tische': '80/88/tische',
  'Wohnzimmer_TV_Moebel': '80/88/tv_moebel',
  'Wohnzimmer_Sonstiges': '80/88/sonstiges',
  'Tauschen': '272/273',
  'Verleihen': '272/274',
  'Verschenken': '272/192',
};

/**
 * Names the user maps in `categories:` of the workspace or root config.yaml — the bot resolves
 * them itself, so they must never be rewritten (a user alias may reuse a legacy name).
 */
export function userCategoryNames(workspace: string): Set<string> {
  const botDir = process.env.BOT_DIR || process.cwd();
  const names = new Set<string>();
  for (const dir of new Set([path.resolve(workspace), path.resolve(botDir)])) {
    try {
      const categories = (readConfig(dir) as { categories?: unknown }).categories;
      if (categories && typeof categories === 'object') for (const name of Object.keys(categories)) names.add(name.trim());
    } catch { /* unreadable config: no user aliases from it */ }
  }
  return names;
}

/**
 * Replace a deprecated category alias with its ID in place, unless the user defines that name in config.yaml. The content hash
 * is refreshed only when the ad was unchanged before (no false "Geändert"). Returns the replaced alias, or null when nothing changed.
 */
export function migrateLegacyCategoryAlias(ad: Record<string, unknown>, wasChanged: boolean, userNames: Set<string>): string | null {
  const alias = typeof ad.category === 'string' ? ad.category.trim() : '';
  if (!Object.hasOwn(LEGACY_CATEGORY_ALIASES, alias) || userNames.has(alias)) return null;
  ad.category = LEGACY_CATEGORY_ALIASES[alias];
  if (ad.content_hash && !wasChanged) ad.content_hash = computeContentHash(ad);
  return alias;
}
