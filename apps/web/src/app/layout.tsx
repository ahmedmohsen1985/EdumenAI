import type { Metadata } from 'next';
import '@fontsource-variable/plus-jakarta-sans';
import './globals.css';
import { Navbar } from '../components/Navbar';
import { AskEdumenAiWidget } from '../components/assistant/AskEdumenAiWidget';
import { AuthProvider } from '../components/auth/AuthProvider';
import { MotionProvider } from '../components/ui/MotionPrimitives';

export const metadata: Metadata = {
  title: 'EdumenAI — Oxford AQA Writing & Assessment Platform',
  description:
    'Multi-skill AI-powered practice, OCR transcription, and examiner feedback for Oxford AQA IGCSE ESL.'
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className="relative flex flex-col min-h-screen font-sans antialiased text-zinc-900"
      >
        <div
          aria-hidden="true"
          className="fixed inset-0 overflow-hidden pointer-events-none -z-10 print:hidden"
        >
          <div className="absolute -left-40 -top-40 h-[560px] w-[560px] rounded-full bg-white/70 blur-3xl" />
          <div className="absolute -right-32 top-1/4 h-[480px] w-[480px] rounded-full bg-zinc-300/30 blur-3xl" />
          <div className="absolute -bottom-48 left-1/3 h-[520px] w-[520px] rounded-full bg-slate-300/30 blur-3xl" />
        </div>
        <MotionProvider>
          <AuthProvider>
            <Navbar />
            <main className="flex-1">{children}</main>
            <AskEdumenAiWidget />
            <footer className="px-4 pt-2 pb-6 text-xs text-center text-zinc-500 print:hidden">
              <div className="mx-auto max-w-6xl rounded-full border border-white/70 bg-white/50 px-4 py-2.5 backdrop-blur-xl ring-1 ring-zinc-900/[0.04]">
                <span className="font-semibold text-zinc-800">EdumenAI</span> powered by EDUMENIA ·
                Oxford AQA Writing &amp; Assessment Platform
              </div>
            </footer>
          </AuthProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
