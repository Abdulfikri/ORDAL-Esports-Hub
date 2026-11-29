export type PublicPage =
  | 'home'
  | 'turnamen'
  | 'scrim'
  | 'kalender'
  | 'casters'
  | 'berita';

export const PUBLIC_PAGE_PATHS: Record<PublicPage, string> = {
  home: '/',
  turnamen: '/turnamen',
  scrim: '/scrim',
  kalender: '/kalender',
  casters: '/casters',
  berita: '/berita',
};

export const PUBLIC_PAGE_TITLES: Record<PublicPage, string> = {
  home: 'ORDAL Esports Hub — Home & Layanan Platform',
  turnamen: 'Turnamen Kompetitif — ORDAL Esports Hub',
  scrim: 'Scrim Arena — ORDAL Esports Hub',
  kalender: 'Kalender & Jadwal — ORDAL Esports Hub',
  casters: 'Official Shoutcasters — ORDAL Esports Hub',
  berita: 'Berita & Analisis — ORDAL Esports Hub',
};

export const PUBLIC_PAGE_LABELS: Record<PublicPage, string> = {
  home: 'Home',
  turnamen: 'Turnamen',
  scrim: 'Scrim Arena',
  kalender: 'Kalender & Jadwal',
  casters: 'Official Casters',
  berita: 'Berita & Analisis',
};

export function sectionIdToPublicPage(sectionId?: string | null): PublicPage {
  const clean = String(sectionId || '')
    .trim()
    .replace(/^[#/]+/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (clean === 'turnamen') return 'turnamen';
  if (clean === 'scrim') return 'scrim';
  if (clean === 'kalender') return 'kalender';
  if (clean === 'casters') return 'casters';
  if (clean === 'berita' || clean === 'news') return 'berita';
  return 'home';
}

export function resolvePublicPageFromLocation(
  pathname = window.location.pathname,
  search = window.location.search,
  hash = window.location.hash
): PublicPage {
  const normalizedPath = (pathname.replace(/\/+$/, '') || '/').toLowerCase();
  if (normalizedPath === '/layanan') return 'home';
  if (normalizedPath === '/turnamen') return 'turnamen';
  if (normalizedPath === '/scrim') return 'scrim';
  if (normalizedPath === '/kalender') return 'kalender';
  if (normalizedPath === '/casters') return 'casters';
  if (normalizedPath === '/berita' || normalizedPath === '/news') return 'berita';

  const params = new URLSearchParams(search);
  const hubParam = params.get('hub');
  if (hubParam === 'scrim' || hubParam === 'kalender' || hubParam === 'casters') {
    return hubParam;
  }
  if (params.get('trn')) return 'turnamen';
  if (params.get('news')) return 'berita';

  const normalizedHash = hash.toLowerCase();
  if (normalizedHash === '#layanan') return 'home';
  if (normalizedHash === '#turnamen') return 'turnamen';
  if (normalizedHash === '#scrim') return 'scrim';
  if (normalizedHash === '#kalender') return 'kalender';
  if (normalizedHash === '#casters') return 'casters';
  if (normalizedHash === '#news' || normalizedHash === '#berita') return 'berita';

  return 'home';
}
