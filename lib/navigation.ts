import { router, type Href } from 'expo-router';

export function backOrReplace(fallback: Href) {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

export function stackPredecessor(state: { routes: readonly { key?: string; name: string }[] } | undefined,
  key: string | undefined, signedIn: boolean, publicDetail: boolean) {
  if (!key) return undefined;
  const index = state?.routes.findIndex(route => route.key === key) ?? -1;
  const previous = index > 0 ? state?.routes[index - 1] : undefined;
  if (!previous || (previous.name === '(tabs)' && !signedIn) ||
    (previous.name === 'auth/login' && (signedIn || publicDetail))) return undefined;
  return previous;
}

const backDestinations: Partial<Record<string, Href>> = {
  'auth/role': '/auth/login', 'auth/register': '/auth/login', 'auth/forgot-password': '/auth/login',
  'landlord/[id]': '/find-room', 'listing/[id]': '/find-room', 'advertisement/[id]': '/find-room', 'public-property/[id]': '/find-room',
  'contract/[id]': '/contracts', 'contract/new': '/contracts',
  'invoice/[id]': '/invoices', 'invoice/new': '/invoices',
  'room/new': '/rooms', 'tenant/[id]': '/tenants', 'tenant/new': '/tenants',
  'admin/moderation': '/admin', account: '/profile', payments: '/profile', referrals: '/profile',
  properties: '/management', 'landlord-listings': '/management', 'landlord-public-profile': '/profile',
  'landlord-campaigns': '/management', 'landlord-referrals': '/management',
  management: '/(tabs)', tenants: '/management', admin: '/profile',
  notifications: '/(tabs)', requests: '/(tabs)', repairs: '/(tabs)', viewings: '/(tabs)',
  'advertisement-contact/[id]': '/notifications',
};

export function stackBackDestination(screen: string, role: string | undefined, marketplace: boolean): Href | undefined {
  const home = role ? '/(tabs)' : '/auth/login';
  if (screen === 'room/[id]') return role === 'host' ? '/rooms' : home;
  if (screen === 'inquiry-request') return marketplace ? '/find-room' : home;
  if (screen === 'auth/reset-password' || screen === 'auth/verify-email') return role ? '/account' : '/auth/login';
  if (screen === 'auth/invitation' || screen === 'find-room' || screen === '+not-found') return home;
  return Object.prototype.hasOwnProperty.call(backDestinations, screen) ? backDestinations[screen] : undefined;
}

const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const listingDestination = new RegExp('^/listing/(' + uuid + ')$', 'i');
const noticeDetails = /^\/(invoice|contract|room)\/([a-z0-9_-]{1,100})$/i;
const advertisementContact = new RegExp('^/advertisement-contact/(' + uuid + ')$', 'i');
const noticeScreens = ['/account', '/contracts', '/find-room', '/landlord-campaigns', '/landlord-listings',
  '/landlord-referrals', '/payments', '/referrals', '/repairs', '/requests', '/rooms', '/viewings', '/admin/moderation'] as const;

export function notificationDestination(value: unknown): Href | undefined {
  if (typeof value !== 'string') return;
  const contact = advertisementContact.exec(value);
  if (contact) return { pathname: '/advertisement-contact/[id]', params: { id: contact[1] } };
  const screen = noticeScreens.find(path => path === value);
  if (screen) return screen;
  const match = noticeDetails.exec(value);
  if (!match) return;
  const id = match[2];
  if (match[1] === 'invoice') return { pathname: '/invoice/[id]', params: { id } };
  if (match[1] === 'contract') return { pathname: '/contract/[id]', params: { id } };
  if (match[1] === 'room') return { pathname: '/room/[id]', params: { id } };
}

export function signInDestination(returnTo: unknown, role: string): Href {
  if (returnTo === '/auth/invitation' && role === 'tenant') return '/auth/invitation';
  if (typeof returnTo === 'string') {
    const match = listingDestination.exec(returnTo);
    if (match) return { pathname: '/listing/[id]', params: { id: match[1] } };
  }
  return '/(tabs)';
}
