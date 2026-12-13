#!/usr/bin/env node
/*
 * Build SEO des pages arabesque.life
 * ----------------------------------
 * Source unique : index.html (version anglaise, avec la table de traduction T).
 * Ce script :
 *   1. pré-remplit le texte de chaque élément data-i18n (Google et les robots IA
 *      lisent le texte sans exécuter le JavaScript) ;
 *   2. génère /fr/index.html et /ar/index.html, chacun avec son titre, sa
 *      description, son canonical, ses balises hreflang et ses données structurées ;
 *   3. régénère sitemap.xml.
 *
 * Après toute modification de index.html :   node scripts/build-seo.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SITE = 'https://www.arabesque.life';
const LANGS = ['en', 'fr', 'ar'];
const URLS = { en: SITE + '/', fr: SITE + '/fr/', ar: SITE + '/ar/' };
const OG_LOCALE = { en: 'en_US', fr: 'fr_FR', ar: 'ar_MA' };
const OG_IMAGE = 'https://res.cloudinary.com/dlidh4fdt/image/upload/f_auto,q_auto,w_1200,h_630,c_fill/IMG-20260504-WA0022_h9b8lm';
const LOGO = 'https://res.cloudinary.com/dlidh4fdt/image/upload/img_00_uxsu6j';

const META = {
  en: {
    title: 'Luxury Villas for Sale in Marrakech — Zaytoun | Arabesque Residences',
    description: 'Zaytoun: 20 private villas (4–5 suites) on 4.4 ha of olive groves, Route de Tahannaout, Marrakech. Gated estate, 5 min from golf, private wellness centre. Delivery 2027–28.',
    social: '20 private villas with their own wellness and sports centre, Marrakech. By invitation.',
    community: 'A private, gated estate of 20 villas on 4.4 hectares of olive groves on Route de Tahannaout, Marrakech, with a private wellness and sports centre.',
  },
  fr: {
    title: 'Villas de luxe à vendre à Marrakech — Zaytoun | Arabesque Residences',
    description: "Zaytoun : 20 villas privées de 4 à 5 suites sur 4,4 ha d'oliveraie, route de Tahannaout, Marrakech. Domaine sécurisé, golf à 5 min, centre bien-être privé. Livraison 2027–28.",
    social: '20 villas privées avec leur propre centre de bien-être et de sport, Marrakech. Sur invitation.',
    community: "Un domaine privé et sécurisé de 20 villas sur 4,4 hectares d'oliveraie, route de Tahannaout à Marrakech, avec un centre privé de bien-être et de sport.",
  },
  ar: {
    title: 'فيلات فاخرة للبيع في مراكش — زيتون | Arabesque Residences',
    description: 'زيتون: 20 فيلا خاصة من 4 إلى 5 أجنحة على 4.4 هكتار من أشجار الزيتون، طريق تحناوت، مراكش. إقامة مؤمّنة، 5 دقائق من الغولف، مركز عافية خاص. التسليم 2027–2028.',
    social: '20 فيلا خاصة مع مركز خاص للعافية والرياضة، مراكش. بدعوة خاصة.',
    community: 'ضيعة خاصة ومسيّجة من 20 فيلا على 4.4 هكتار من أشجار الزيتون، طريق تحناوت، مراكش، مع مركز خاص للعافية والرياضة.',
  },
};

const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// --- translation table -------------------------------------------------------
const tStart = src.indexOf('const T = {');
const tEnd = src.indexOf('const SHEET_API_URL');
if (tStart < 0 || tEnd < 0) throw new Error('Translation table T not found');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(src.slice(tStart, tEnd).replace('const T =', 'T =') + ';', ctx);
const T = ctx.T;

// --- helpers -------------------------------------------------------------------
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = s => esc(s).replace(/"/g, '&quot;');

function endOfOpenTag(html, from) {
  let q = null;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (q) { if (c === q) q = null; }
    else if (c === '"' || c === "'") q = c;
    else if (c === '>') return i;
  }
  throw new Error('Unclosed tag at ' + from);
}

function closingTagIndex(html, tag, from) {
  const re = new RegExp('<(/?)' + tag + '\\b', 'gi');
  re.lastIndex = from;
  let depth = 1, m;
  while ((m = re.exec(html))) {
    if (m[1]) { if (--depth === 0) return m.index; }
    else depth++;
  }
  throw new Error('No closing </' + tag + '>');
}

// Replace the content of every element carrying data-i18n, as setLang() does.
function fillI18n(html, dict) {
  const re = /data-i18n="([^"]+)"/g;
  const hits = [];
  let m;
  while ((m = re.exec(html))) hits.push({ key: m[1], at: m.index });
  for (let k = hits.length - 1; k >= 0; k--) {
    const { key, at } = hits[k];
    if (!(key in dict)) continue;
    const open = html.lastIndexOf('<', at);
    const tag = /^<([a-zA-Z0-9]+)/.exec(html.slice(open))[1];
    const contentStart = endOfOpenTag(html, open) + 1;
    const contentEnd = closingTagIndex(html, tag, contentStart);
    const value = key === 'plan_contact_note' ? dict[key] : esc(dict[key]);
    html = html.slice(0, contentStart) + value + html.slice(contentEnd);
  }
  return html.replace(/(data-i18n-placeholder="([^"]+)"[^>]*?placeholder=")([^"]*)"/g,
    (all, pre, key, old) => (dict[key] ? pre + escAttr(dict[key]) + '"' : all))
    .replace(/(placeholder=")([^"]*)("[^>]*?data-i18n-placeholder="([^"]+)")/g,
    (all, pre, old, post, key) => (dict[key] ? pre + escAttr(dict[key]) + post : all));
}

function jsonLd(lang) {
  const t = T[lang], m = META[lang];
  const faq = [];
  for (let n = 1; t['faq_q' + n]; n++) {
    faq.push({ '@type': 'Question', name: t['faq_q' + n],
      acceptedAnswer: { '@type': 'Answer', text: t['faq_a' + n] } });
  }
  const graph = [
    {
      '@type': ['Organization', 'RealEstateAgent'],
      '@id': SITE + '/#organization',
      name: 'Arabesque Residences',
      legalName: 'M PROPERTIES DEV SARL',
      url: SITE + '/',
      logo: LOGO,
      image: OG_IMAGE,
      email: 'sales@arabesque.life',
      telephone: '+212777474747',
      address: { '@type': 'PostalAddress', streetAddress: '57 rue de Mauritanie',
        addressLocality: 'Marrakech', addressCountry: 'MA' },
      areaServed: ['MA', 'FR', 'BE', 'AE', 'GB'],
    },
    {
      '@type': 'WebSite', '@id': SITE + '/#website', url: SITE + '/',
      name: 'Arabesque Residences — Zaytoun Marrakech',
      publisher: { '@id': SITE + '/#organization' },
      inLanguage: ['en', 'fr', 'ar'],
    },
    {
      '@type': 'WebPage', '@id': URLS[lang] + '#webpage', url: URLS[lang],
      name: m.title, description: m.description, inLanguage: lang,
      isPartOf: { '@id': SITE + '/#website' },
      about: { '@id': SITE + '/#zaytoun' },
      primaryImageOfPage: OG_IMAGE,
    },
    {
      '@type': 'GatedResidenceCommunity', '@id': SITE + '/#zaytoun',
      name: 'Zaytoun Marrakech', alternateName: ['Zaytoun', 'زيتون'],
      description: m.community, url: URLS[lang], image: OG_IMAGE,
      address: { '@type': 'PostalAddress', streetAddress: 'Route de Tahannaout',
        addressLocality: 'Marrakech', addressRegion: 'Marrakech-Safi', addressCountry: 'MA' },
      geo: { '@type': 'GeoCoordinates', latitude: 31.542921, longitude: -8.009908 },
      hasMap: 'https://www.google.com/maps/search/?api=1&query=31.542921,-8.009908',
      amenityFeature: [
        '20 private villas', 'Villa Arbea — 5 suites', 'Villa Ziria — 4 suites',
        'Staff room in every villa', 'Gated estate, single entrance, 24/7 security and CCTV',
        'Private wellness and sports centre (4,000 m² plot)', 'Spa & hammam',
        '4.4 hectares of olive groves', 'Atlas Mountains view',
      ].map(name => ({ '@type': 'LocationFeatureSpecification', name, value: true })),
      containedInPlace: { '@type': 'City', name: 'Marrakech' },
      provider: { '@id': SITE + '/#organization' },
    },
  ];
  if (faq.length) graph.push({ '@type': 'FAQPage', '@id': URLS[lang] + '#faq',
    inLanguage: lang, mainEntity: faq });
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2)
    .replace(/</g, '\\u003c');
}

function seoHead(lang) {
  const m = META[lang];
  const alt = LANGS.map(l => `<link rel="alternate" hreflang="${l}" href="${URLS[l]}">`).join('\n')
    + `\n<link rel="alternate" hreflang="x-default" href="${URLS.en}">`;
  const ogAlt = LANGS.filter(l => l !== lang)
    .map(l => `<meta property="og:locale:alternate" content="${OG_LOCALE[l]}">`).join('\n');
  return `<!-- SEO:START (généré par scripts/build-seo.js — ne pas modifier à la main) -->
<title>${esc(m.title)}</title>
<meta name="description" content="${escAttr(m.description)}">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<meta name="google-site-verification" content="OcaH9tA6ckl8G5fUbkg2eqjmuKJp7AVL2GDjHu9ppkU">
<link rel="canonical" href="${URLS[lang]}">
${alt}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Arabesque Residences">
<meta property="og:locale" content="${OG_LOCALE[lang]}">
${ogAlt}
<meta property="og:url" content="${URLS[lang]}">
<meta property="og:title" content="${escAttr(m.title)}">
<meta property="og:description" content="${escAttr(m.description)}">
<meta property="og:image" content="${OG_IMAGE}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escAttr(m.title)}">
<meta name="twitter:description" content="${escAttr(m.social)}">
<meta name="twitter:image" content="${OG_IMAGE}">
<script type="application/ld+json">
${jsonLd(lang)}
</script>
<!-- SEO:END -->`;
}

function build(lang) {
  let html = src;
  const a = html.indexOf('<!-- SEO:START'), b = html.indexOf('<!-- SEO:END -->');
  if (a < 0 || b < 0) throw new Error('SEO markers missing in index.html');
  html = html.slice(0, a) + seoHead(lang) + html.slice(b + '<!-- SEO:END -->'.length);
  html = fillI18n(html, T[lang]);
  html = html.replace(/<html lang="[^"]*" dir="[^"]*">/,
    `<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">`);
  html = html.replace(/<body class="lang-[a-z]+">/, `<body class="lang-${lang}">`);
  html = html.replace(/const PAGE_LANG = '[a-z]+';/, `const PAGE_LANG = '${lang}';`);
  html = html.replace(/<a class="(lang-btn[^"]*)" data-lang="([a-z]+)"/g, (all, cls, l) =>
    `<a class="${cls.replace(/\s+active\b/g, '') + (l === lang ? ' active' : '')}" data-lang="${l}"`);
  return html;
}

const out = { en: 'index.html', fr: 'fr/index.html', ar: 'ar/index.html' };
for (const lang of LANGS) {
  const file = path.join(ROOT, out[lang]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, build(lang));
  console.log('écrit', out[lang]);
}

const today = new Date().toISOString().slice(0, 10);
const links = LANGS.map(l => `    <xhtml:link rel="alternate" hreflang="${l}" href="${URLS[l]}"/>`).join('\n')
  + `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${URLS.en}"/>`;
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${LANGS.map(l => `  <url>
    <loc>${URLS[l]}</loc>
    <lastmod>${today}</lastmod>
${links}
  </url>`).join('\n')}
</urlset>
`;
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), sitemap);
console.log('écrit sitemap.xml');
