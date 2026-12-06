import { QueryProvider } from '@/contexts/QueryProvider';
import { AuthProvider } from '@/contexts/AuthContext';
import { ToastProvider } from '@/components/ui/Toast/ToastProvider';
import { ThemeScript } from '@/components/layout/ThemeScript';
import { ServiceWorkerRegistration } from '@/components/pwa/ServiceWorkerRegistration';
import '@/styles/globals.css';

import type { Metadata, Viewport } from 'next';

/** Portrait launch images of the current iPhones (`public/splash`): iOS shows one while the installed app starts. */
const IPHONE_LAUNCH_SIZES: ReadonlyArray<readonly [width: number, height: number, ratio: number]> = [
  [440, 956, 3], [402, 874, 3], [430, 932, 3], [393, 852, 3], [390, 844, 3], [375, 812, 3],
  [428, 926, 3], [414, 896, 3], [414, 896, 2], [414, 736, 3], [375, 667, 2],
];

export const metadata: Metadata = {
  title: 'Kleinanzeigen Bot UI',
  applicationName: 'Kleinanzeigen Bot UI',
  icons: {
    // The tab icon is set by ThemeScript from the in-app theme
    apple: '/icons/icon-180.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Kleinanzeigen Bot UI',
    startupImage: IPHONE_LAUNCH_SIZES.map(([width, height, ratio]) => ({
      url: `/splash/iphone-${width}x${height}@${ratio}x.png`,
      media: `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait)`,
    })),
  },
  // Next emits only the unprefixed mobile-web-app-capable; iOS Safari before 17 reads the prefixed one.
  other: { 'apple-mobile-web-app-capable': 'yes' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // No auto-zoom into focused fields below 16px (iOS); user decision so inputs can use smaller text.
  // Side effect: Android disables pinch zoom with this, iOS still allows it.
  maximumScale: 1,
  // Content runs under the notch; the header and body pad with env(safe-area-inset-*).
  viewportFit: 'cover',
  // Android: the on-screen keyboard shrinks the page instead of covering the chat input.
  interactiveWidget: 'resizes-content',
  // No themeColor here: Next re-renders that meta on every navigation and would restore the dark default.
  // ThemeScript creates it from the theme the user chose, useTheme updates it on a switch.
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="de" data-theme="dark" suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        <QueryProvider>
          <AuthProvider>
            <ToastProvider>
              <ServiceWorkerRegistration />
              {children}
            </ToastProvider>
          </AuthProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
