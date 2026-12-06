import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type { ExerciseSkill } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { createExerciseAdmin } from '../services/exercise.service.js';
import { importLegacyHtmlIntoExercise } from '../services/legacy-html-importer.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

interface SampleDefinition {
  code: string;
  filePath: string;
  fallbackSkill: ExerciseSkill;
  fallbackTitle: string;
  fallbackMarks: number;
}

const SAMPLES: SampleDefinition[] = [
  {
    code: 'reading-nov-2025',
    filePath:
      process.env.READING_SAMPLE_HTML ||
      'C:\\Users\\pc\\Desktop\\EdumenAI_Reading_November_2025.html',
    fallbackSkill: 'READING',
    fallbackTitle: 'Reading Paper: November 2025',
    fallbackMarks: 60
  },
  {
    code: 'listening-jun-2026',
    filePath:
      process.env.LISTENING_SAMPLE_HTML ||
      'C:\\Users\\pc\\Desktop\\EdumenAI_Listening_June_2026.html',
    fallbackSkill: 'LISTENING',
    fallbackTitle: 'Listening Paper: June 2026',
    fallbackMarks: 40
  }
];

async function seedSample(sample: SampleDefinition): Promise<void> {
  const html = await fs.readFile(sample.filePath, 'utf8');

  const existing = await prisma.exercise.findUnique({
    where: { code: sample.code },
    select: { id: true, ownerId: true }
  });

  if (!existing) {
    await createExerciseAdmin({
      code: sample.code,
      skill: sample.fallbackSkill,
      title: sample.fallbackTitle,
      totalMarks: sample.fallbackMarks,
      integrityEnabled: true
    });
  } else if (existing.ownerId !== null) {
    throw new Error(
      `Exercise "${sample.code}" already exists with ownerId="${existing.ownerId}"; refusing to overwrite non-official exercise.`
    );
  }

  const imported = await importLegacyHtmlIntoExercise(sample.code, html, {
    createdById: null,
    publish: true
  });

  console.log(
    `[Seed] "${sample.code}" published -> skill=${imported.stats.skill}, totalMarks=${imported.stats.totalMarks}, sections=${imported.stats.sectionCount}, questions=${imported.stats.questionCount}, cues=${imported.stats.cuesCount}, audioAssetId=${imported.stats.audioAssetId ?? 'none'}`
  );
}

async function main(): Promise<void> {
  for (const sample of SAMPLES) {
    await seedSample(sample);
  }
  console.log('=== Reading & Listening Sample Exercises Seeded ===');
}

main()
  .catch((err: unknown) => {
    console.error('Failed seeding Reading & Listening sample exercises:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
