import type { ReactNode } from 'react';
import { ThemeProvider } from '@/contexts/ThemeContext';

export const metadata = {
  title: 'tto — Terminal Task Orchestrator',
  description: 'Native desktop command center for managing AI agent terminals',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      </head>
      <body style={{ margin: 0, padding: 0 }}>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
