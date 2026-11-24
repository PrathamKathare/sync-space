import type { Metadata, Viewport } from 'next';
import { Providers } from '@/components/app/providers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'SyncSpace', template: '%s · SyncSpace' },
  description: 'Real-time collaborative docs, whiteboards and boards for teams.',
};

export const viewport: Viewport = { themeColor: '#4f46e5' };

// Applies the saved theme before paint (no flash). Static string — no user input.
const themeScript = `try{var t=localStorage.getItem('ss-theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
