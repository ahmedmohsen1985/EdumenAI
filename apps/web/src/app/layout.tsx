import type { Metadata } from 'next';
import '@fontsource-variable/plus-jakarta-sans';
import './globals.css';
import { Navbar } from '../components/Navbar';
import { SiteFooter } from '../components/SiteFooter';
import { AskEdumenAiWidget } from '../components/assistant/AskEdumenAiWidget';
import { AuthProvider } from '../components/auth/AuthProvider';
import { MotionProvider } from '../components/ui/MotionPrimitives';

export const metadata: Metadata = {
  title: 'EdumenAI – The Future of Smart Assessment',
  description:
    'Get instant examiner-style feedback, detailed corrections and personalised guidance across multiple subjects. Multiple Subjects. One Intelligent Platform. Anytime. Anywhere.',
  openGraph: {
    title: 'EdumenAI – The Future of Smart Assessment',
    description:
      'Get instant examiner-style feedback, detailed corrections and personalised guidance across multiple subjects. Practise smarter. Track your progress. Maximise your potential. Achieve academic excellence.',
    siteName: 'EdumenAI',
    type: 'website'
  },
  twitter: {
    card: 'summary',
    title: 'EdumenAI – The Future of Smart Assessment',
    description:
      'Get instant examiner-style feedback, detailed corrections and personalised guidance across multiple subjects. Multiple Subjects. One Intelligent Platform. Anytime. Anywhere.'
  }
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
            <main className="min-w-0 flex-1">{children}</main>
            <AskEdumenAiWidget />
            <SiteFooter />
          </AuthProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
