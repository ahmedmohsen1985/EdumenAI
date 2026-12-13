import React from 'react';
import { Award, Globe, GraduationCap, Sparkles, TrendingUp, Zap } from 'lucide-react';
import { ExercisesHub } from '../components/ExercisesHub';
import { PageEntrance } from '../components/ui/MotionPrimitives';

export default function HomePage(): React.ReactElement {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <PageEntrance>
        <section className="glass-panel-strong relative mb-10 overflow-hidden px-5 py-8 sm:px-10 sm:py-12">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-gradient-to-br from-white via-zinc-200/60 to-transparent blur-2xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-28 left-1/4 h-64 w-64 rounded-full bg-zinc-300/30 blur-3xl"
          />
          <div className="relative max-w-3xl">
            <div className="glass-pill">
              <Sparkles className="h-3.5 w-3.5 text-brand-gold" />
              Multiple Subjects. One Intelligent Platform.
            </div>
            <h1 className="mt-5 text-3xl font-extrabold leading-[1.1] tracking-tight text-brand-navy sm:text-5xl">
              EdumenAI –
              <br />
              <span className="bg-gradient-to-r from-brand-navy via-brand-navyHover to-brand-gold bg-clip-text text-transparent">
                The Future of Smart Assessment
              </span>
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-zinc-600 sm:text-lg">
              Get instant examiner-style feedback, detailed corrections and personalised guidance
              across multiple subjects.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <span className="glass-pill">
                <Zap className="h-3.5 w-3.5 text-brand-gold" />
                Practise smarter.
              </span>
              <span className="glass-pill">
                <TrendingUp className="h-3.5 w-3.5 text-brand-gold" />
                Track your progress.
              </span>
              <span className="glass-pill">
                <GraduationCap className="h-3.5 w-3.5 text-brand-gold" />
                Maximise your potential.
              </span>
              <span className="glass-pill">
                <Award className="h-3.5 w-3.5 text-brand-gold" />
                Achieve academic excellence.
              </span>
            </div>
            <p className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-navy/80">
              <Globe className="h-3.5 w-3.5 text-brand-gold" />
              Anytime. Anywhere.
            </p>
          </div>
        </section>
      </PageEntrance>

      <ExercisesHub />
    </div>
  );
}
