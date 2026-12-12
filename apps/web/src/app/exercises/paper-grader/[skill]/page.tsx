'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PaperGraderRunner } from '../../../../components/paper-grader/PaperGraderRunner';

export default function PaperGraderSkillPage(): React.ReactElement {
  const params = useParams<{ skill: string }>();
  const rawSkill = typeof params.skill === 'string' ? params.skill.trim().toUpperCase() : '';

  if (rawSkill !== 'WRITING' && rawSkill !== 'READING' && rawSkill !== 'LISTENING') {
    return (
      <div className="mx-auto max-w-3xl px-4 py-14 text-center">
        <h1 className="text-xl font-bold text-zinc-950">Unsupported Paper Grader Skill</h1>
        <p className="mt-2 text-sm text-zinc-600">
          Universal Full-Paper Grading supports Writing (`writing`), Reading (`reading`), and Listening (`listening`).
        </p>
        <Link href="/exercises" className="glass-btn-secondary mt-5 inline-flex">
          Back to Exercises
        </Link>
      </div>
    );
  }

  return <PaperGraderRunner skill={rawSkill} />;
}
