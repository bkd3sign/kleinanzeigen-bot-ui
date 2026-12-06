import type { MetadataRoute } from 'next';
import { THEME_COLORS } from '@/lib/pwa/theme-color';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Kleinanzeigen Bot UI',
    short_name: 'Kleinanzeigen Bot UI',
    description: 'Anzeigen bei Kleinanzeigen verwalten, veröffentlichen und Nachrichten beantworten.',
    lang: 'de',
    start_url: '/ads',
    scope: '/',
    display: 'standalone',
    // The manifest cannot read CSS variables: the dark theme background as a literal.
    background_color: THEME_COLORS.dark,
    theme_color: THEME_COLORS.dark,
    categories: ['business', 'productivity'],
    // An open window is reused (and navigated) instead of opening a second one.
    launch_handler: { client_mode: ['navigate-existing', 'auto'] },
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    screenshots: [
      { src: '/screenshots/mobile-1.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Dashboard' },
      { src: '/screenshots/mobile-2.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Anzeigenliste' },
      { src: '/screenshots/desktop-1.png', sizes: '1440x900', type: 'image/png', form_factor: 'wide', label: 'Dashboard' },
    ],
    shortcuts: [
      { name: 'Neue Anzeige', url: '/ads/new' },
      { name: 'Nachrichten', url: '/messages' },
      { name: 'Jobs', url: '/jobs' },
    ],
    // Text, links and photos shared to the app (handled by the service worker, Task 6).
    share_target: {
      action: '/share-target',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'images', accept: ['image/*'] }] },
    },
  };
}
