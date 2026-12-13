import React from 'react';
import { Award, Globe, GraduationCap, Sparkles, TrendingUp, Zap } from 'lucide-react';
import { ExercisesHub } from '../components/ExercisesHub';
import { PageEntrance } from '../components/ui/MotionPrimitives';

export default function HomePage(): React.ReactElement {
  return (
    <div className="max-w-6xl px-4 py-8 mx-auto sm:px-6">
      <PageEntrance>
        <section className="relative px-5 py-8 mb-10 overflow-hidden glass-panel-strong sm:px-10 sm:py-12">
          <div
            aria-hidden="true"
            className="absolute rounded-full pointer-events-none -right-24 -top-24 h-72 w-72 bg-gradient-to-br from-white via-zinc-200/60 to-transparent blur-2xl"
          />
          <div
            aria-hidden="true"
            className="absolute w-64 h-64 rounded-full pointer-events-none -bottom-28 left-1/4 bg-zinc-300/30 blur-3xl"
          />
          <div className="relative max-w-3xl">
            <div className="glass-pill">
              <Sparkles className="h-3.5 w-3.5 text-brand-gold" />
              Multiple Subjects. One Intelligent Platform.
            </div>
            <h1 className="mt-5 text-3xl font-extrabold leading-[1.1] tracking-tight text-brand-navy sm:text-5xl">
              EdumenAI –
              <br />
              <span className="text-transparent bg-gradient-to-r from-brand-navy via-brand-navyHover to-brand-gold bg-clip-text">
                The Future of Smart Assessment
              </span>
            </h1>
            <p className="max-w-2xl mt-4 text-base leading-relaxed text-zinc-600 sm:text-lg">
              Get instant examiner-style feedback, detailed corrections and personalised guidance
              across multiple subjects.
            </p>
            <div className="flex flex-wrap gap-2 mt-6">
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
          </div>
        </section>
      </PageEntrance>

      <ExercisesHub />
    </div>
  );
}
