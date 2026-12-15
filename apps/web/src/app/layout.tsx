import type { Metadata } from "next";
import { LocaleProvider } from "@/components/locale-provider";
import { PwaRegistrar } from "@/components/pwa-registrar";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: "RestaurantOS — Complete Restaurant Operating System",
  description: "Commercial multi-tenant offline-first Restaurant Management SaaS",
  manifest: "/manifest.webmanifest",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="theme-color" content="#ea580c" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Noto+Sans+Devanagari:wght@400;500;600;700&family=Noto+Sans+Telugu:wght@400;500;600;700&display=swap"
        />
      </head>
      <body className="min-h-screen font-sans antialiased">
        <ThemeProvider>
          <LocaleProvider>
            <PwaRegistrar />
            {children}
          </LocaleProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
