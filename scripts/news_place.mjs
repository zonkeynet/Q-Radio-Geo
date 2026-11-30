/**
 * Where a headline is and what it is about: the place named in it (a town or hotspot, else a country), and a topic.
 * Kept apart from build_news.mjs so that it is tested (tests/news/place.test.mjs) on the headlines it got wrong.
 *
 * A place is the earliest one named, as before, but no longer any match:
 * - a name that is also a person, another place or a word (Victoria, Hamilton, Kingston, Sofia, Valencia) counts only when
 *   the text also names its country: "Victoria premier" is Australian, "Lewis Hamilton" a driver;
 * - a name two countries share is the one meant unless the text names the other (Santiago is Chile's).
 */

// Topics, tried in this order; English and Italian words, matched at word starts.
export const TOPICS = [
    ['conflict', /\b(war|wars|attack|airstrike|air strike|strikes?\b|missile|drone|shelling|troops|army|military|killed|bomb|ceasefire|hostage|invasion|offensive|fighting|militant|insurgent|massacre|guerra|attacc|missil|bombard|esercit|uccis|tregua|ostagg|raid)/i],
    ['disaster', /\b(earthquake|quake|flood|storm|hurricane|typhoon|cyclone|wildfire|bushfire|drought|heatwave|heat wave|landslide|volcan|eruption|tsunami|climate|emission|terremot|sisma|alluvion|uragan|incendi|siccit|frana|clima)/i],
    ['migration', /\b(migrant|refugee|asylum|deport|smuggl|shipwreck|capsiz|people on the move|migranti|rifugiat|profughi|naufrag|sbarc|rimpatri)/i],
    ['humanitarian', /\b(famine|hunger|humanitarian|malnutrition|aid convoy|food aid|displaced|carestia|fame\b|umanitari|sfollat)/i],
    ['rights', /\b(protest|demonstrat|rally|riot|crackdown|arrest|detain|human rights|activist|dissident|repression|torture|execution|death penalty|death sentence|prisoner|protest|manifestazion|corteo|arrest|diritti umani|attivist)/i],
    ['press', /\b(journalist|reporter|press freedom|media outlet|newspaper|broadcaster|internet shutdown|censorship|surveillance|spyware|hack|cyber|disinformation|giornalist|censura|sorveglianz)/i],
    ['health', /\b(outbreak|cholera|ebola|mpox|measles|virus|pandemic|epidemic|vaccine|disease|epidemi|vaccin|malatti)/i],
    ['politics', /\b(election|vote|voters|parliament|president|prime minister|government|minister|coup|sanction|summit|talks|diplomat|treaty|referendum|elezion|govern|parlament|ministr|sanzion|vertice|president)/i],
    ['economy', /\b(economy|economic|inflation|tariff|trade|market|stocks|oil price|gdp|debt|bank|budget|economi|inflazion|dazi|borsa|mercat)/i]
];

/** A labour strike, said as one: the economy's, not a conflict's ("strikes" alone is military in the news read). */
const LABOUR = /\b(on strike|general strike|strike action|walkout|workers|union|unions|sciopero|scioperi|scioperano|sindacat)/i;
const MILITARY = /\b(air|drone|missile|military|army|troops|kill|bomb|shell|raid|attack|militar|esercit|uccis|bombard)/i;

export const topicOf = (title, summary = '') => {
    const text = `${title} ${summary}`;
    if (LABOUR.test(title) && !MILITARY.test(text)) return 'economy';
    return (TOPICS.find(([, re]) => re.test(title)) || TOPICS.find(([, re]) => re.test(summary)) || ['other'])[0];
};

// Demonyms and actors that point to a country (English and Italian). Places come from the gazetteer.
export const DEMONYMS = {
    UA: 'Ukrainian|Ukrainians|ucrain[oaie]', RU: 'Russian|Russians|Kremlin|russ[oaie]', IL: 'Israeli|Israelis|israelian[oaie]', PS: 'Palestinian|Palestinians|Hamas|Gazan|palestines[ei]',
    IR: 'Iranian|Iranians|iranian[oaie]', CN: 'Chinese|Beijing\'s|cines[ei]', US: 'U\\.S\\.|US|USA|American|Americans|White House|Pentagon|statunitens[ei]|americano|americani',
    GB: 'UK|Britain|British|Downing Street|britannic[oaie]', FR: 'French|Elysee|Élysée|frances[ei]', DE: 'German|Germans|Bundestag|tedesc[oh][ie]?', IT: 'Italian|Italians|italian[oaie]',
    ES: 'Spanish|spagnol[oaie]', SY: 'Syrian|Syrians|siriano|siriani', LB: 'Lebanese|Hezbollah|libanes[ei]', SD: 'Sudanese|sudanes[ei]', YE: 'Yemeni|Houthi|Houthis|yemenit[ai]',
    AF: 'Afghan|Afghans|Taliban|afghan[oiae]', PK: 'Pakistani|pakistan[oiae]', IN: 'Indian|indian[oiae]', JP: 'Japanese|giappones[ei]', KP: 'North Korean|Pyongyang',
    KR: 'South Korean|Seoul', TR: 'Turkish|Turkey|Türkiye|turc[oaih]', VE: 'Venezuelan|venezuelan[oaie]', MX: 'Mexican|messican[oaie]', BR: 'Brazilian|brasilian[oaie]',
    CO: 'Colombian', NG: 'Nigerian|nigerian[oaie]', ET: 'Ethiopian|etiop[ei]', KE: 'Kenyan', SO: 'Somali', CD: 'Congolese|DR Congo|DRC', HT: 'Haitian', CU: 'Cuban|cuban[oaie]',
    MM: 'Burmese|Myanmar', TH: 'Thai', PH: 'Philippine|Filipino', ID: 'Indonesian', AU: 'Australian', CA: 'Canadian', PL: 'Polish', HU: 'Hungarian', RS: 'Serbian', GR: 'Greek|grec[oaih]',
    PT: 'Portuguese', EG: 'Egyptian|egizian[oaie]', LY: 'Libyan|libic[oaih]', TN: 'Tunisian|tunisin[oaie]', DZ: 'Algerian', MA: 'Moroccan', SA: 'Saudi', AE: 'Emirati|UAE', QA: 'Qatari',
    IQ: 'Iraqi|iraken[oaie]', GE: 'Georgian', AM: 'Armenian', AZ: 'Azerbaijani', BY: 'Belarusian', TW: 'Taiwanese|Taipei', EU: 'EU|European Union|European Commission|Brussels|Ue|Unione europea'
};

// Hotspots missing from Natural Earth's large-city list: [name, lat, lng, country].
export const HOTSPOTS = [
    ['Gaza', 31.50, 34.47, 'PS'], ['Rafah', 31.28, 34.25, 'PS'], ['Khan Younis', 31.34, 34.30, 'PS'], ['West Bank', 31.90, 35.20, 'PS'], ['Ramallah', 31.90, 35.20, 'PS'],
    ['Jenin', 32.46, 35.30, 'PS'], ['Darfur', 13.63, 25.35, 'SD'], ['El Fasher', 13.63, 25.35, 'SD'], ['Tigray', 13.49, 39.47, 'ET'], ['Donbas', 48.00, 37.80, 'UA'],
    ['Donetsk', 48.00, 37.80, 'UA'], ['Crimea', 44.95, 34.10, 'UA'], ['Zaporizhzhia', 47.84, 35.14, 'UA'], ['Kharkiv', 49.99, 36.23, 'UA'], ['Odesa', 46.48, 30.73, 'UA'],
    ['Kherson', 46.64, 32.62, 'UA'], ['Kursk', 51.73, 36.19, 'RU'], ['Belgorod', 50.60, 36.59, 'RU'], ['Kashmir', 34.08, 74.80, 'IN'], ['Goma', -1.68, 29.22, 'CD'],
    ['Aleppo', 36.20, 37.16, 'SY'], ['Idlib', 35.93, 36.63, 'SY'], ['Mosul', 36.34, 43.13, 'IQ'], ['Aden', 12.79, 45.03, 'YE'], ['Hodeidah', 14.80, 42.95, 'YE'],
    ['Benghazi', 32.12, 20.09, 'LY'], ['Lampedusa', 35.50, 12.60, 'IT'], ['Calais', 50.95, 1.86, 'FR'], ['Lesbos', 39.10, 26.33, 'GR'], ['Red Sea', 20.0, 38.5, ''],
    ['Strait of Hormuz', 26.57, 56.25, ''], ['Taiwan Strait', 24.5, 119.5, ''], ['South China Sea', 12.0, 114.0, ''], ['Black Sea', 43.4, 34.0, ''], ['Sahel', 15.0, 2.0, ''],
    ['Brussels', 50.85, 4.35, 'EU'], ['Washington', 38.90, -77.04, 'US']
];

/** Places that are also people, other places or words: a place only when the text names this country too. */
// Valencia is Venezuela's in the gazetteer, where the news's Valencia is mostly Spain's (MotoGP, the floods).
export const AMBIGUOUS = { Victoria: 'SC', Hamilton: 'BM', Kingston: 'JM', Male: 'MV', Sofia: 'BG', Georgetown: 'GY', Valencia: 'VE' };

/** Names two countries' places share: the one meant unless the text names the other's country. */
export const PREFERRED = { Santiago: 'CL' };

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The locator over a gazetteer ({countries: {cc: {n, p: [lat, lng], names}}, places: [[name, lat, lng, cc]]}):
 * locate(text) gives {lat, lng, cc, pl, loc: 'place'|'country'} or null; home(cc) the outlet's country.
 */
export function createLocator(gaz) {
    const countryRe = Object.fromEntries(Object.entries(gaz.countries).map(([cc, c]) => [cc, [
        ...c.names.map(n => new RegExp(`(^|[^\\p{L}])${escape(n)}(?![\\p{L}])`, 'u')),
        ...(DEMONYMS[cc] ? [new RegExp(`(^|[^\\p{L}])(${DEMONYMS[cc]})(?![\\p{L}])`, 'u')] : [])
    ]]));
    const names = cc => countryRe[cc] || [];
    const named = (cc, text) => names(cc).some(re => re.test(text));

    // Duplicate names: the preferred country's entry first, so that the earliest-match rule picks it.
    const all = [...HOTSPOTS, ...gaz.places.filter(([name]) => name.length > 3)];
    const places = all.sort((a, b) => (PREFERRED[a[0]] === a[3] ? -1 : 0) - (PREFERRED[b[0]] === b[3] ? -1 : 0))
        .map(([name, lat, lng, cc]) => ({ re: new RegExp(`(^|[^\\p{L}])${escape(name)}(?![\\p{L}])`, 'gu'), name, lat, lng, cc }));
    const countries = Object.keys(countryRe).flatMap(cc => names(cc).map(re => ({ re, cc })));

    /** Where [place] is first named in [text], or -1: an ambiguous name without its country, or another country's place of the name. */
    function placeAt(place, text) {
        if (AMBIGUOUS[place.name] && !named(AMBIGUOUS[place.name], text)) return -1;
        // Another country's place of this name is meant when the text names that country.
        const preferred = PREFERRED[place.name];
        if (preferred && place.cc !== preferred && !named(place.cc, text)) return -1;
        if (preferred && place.cc === preferred && all.some(([n, , , cc]) => n === place.name && cc !== preferred && named(cc, text))) return -1;
        place.re.lastIndex = 0;
        const m = place.re.exec(text);
        return m ? m.index + m[1].length : -1;
    }

    const earliest = (list, at) => list.map(x => ({ x, at: at(x) })).filter(m => m.at >= 0).sort((a, b) => a.at - b.at)[0]?.x;

    function locate(text) {
        if (!text) return null;
        const place = earliest(places, p => placeAt(p, text));
        if (place) return { lat: place.lat, lng: place.lng, cc: place.cc || undefined, pl: place.name, loc: 'place' };
        const c = earliest(countries, x => text.search(x.re)), info = c && gaz.countries[c.cc];
        return info ? { lat: info.p[0], lng: info.p[1], cc: c.cc, pl: info.n, loc: 'country' } : null;
    }

    const home = cc => { const info = gaz.countries[cc]; return info ? { lat: info.p[0], lng: info.p[1], cc, pl: info.n, loc: 'source' } : null; };
    return { locate, home };
}
