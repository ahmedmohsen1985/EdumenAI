import { appCache } from '../lib/cache.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { seedDefaultKnowledgeForProfile } from '../services/assistant-knowledge.service.js';
import {
  DEFAULT_ASSISTANT_QUICK_QUESTIONS,
  DEFAULT_ASSISTANT_SCOPE_NOTICE,
  DEFAULT_ASSISTANT_SUBTITLE,
  DEFAULT_ASSISTANT_SYSTEM_PROMPT,
  DEFAULT_ASSISTANT_TITLE,
  DEFAULT_ASSISTANT_WELCOME_MESSAGE,
  DEFAULT_READING_LISTENING_HIGHLIGHT_TAGS,
  DEFAULT_READING_LISTENING_QUICK_QUESTIONS,
  DEFAULT_READING_LISTENING_SCOPE_NOTICE,
  DEFAULT_READING_LISTENING_SUBTITLE,
  DEFAULT_READING_LISTENING_SYSTEM_PROMPT,
  DEFAULT_READING_LISTENING_TITLE,
  DEFAULT_READING_LISTENING_WELCOME,
  DEFAULT_WRITING_HIGHLIGHT_TAGS
} from '../services/assistant.service.js';

async function main(): Promise<void> {
  // 1. Update global AssistantConfig defaults safely
  await prisma.assistantConfig.upsert({
    where: { key: 'default' },
    create: {
      key: 'default',
      isEnabled: true,
      title: DEFAULT_ASSISTANT_TITLE,
      subtitle: DEFAULT_ASSISTANT_SUBTITLE,
      scopeNotice: DEFAULT_ASSISTANT_SCOPE_NOTICE,
      welcomeMessage: DEFAULT_ASSISTANT_WELCOME_MESSAGE,
      systemPrompt: DEFAULT_ASSISTANT_SYSTEM_PROMPT,
      quickQuestions: [...DEFAULT_ASSISTANT_QUICK_QUESTIONS],
      maxHistoryMessages: 16
    },
    update: {
      title: DEFAULT_ASSISTANT_TITLE,
      subtitle: DEFAULT_ASSISTANT_SUBTITLE,
      scopeNotice: DEFAULT_ASSISTANT_SCOPE_NOTICE,
      welcomeMessage: DEFAULT_ASSISTANT_WELCOME_MESSAGE,
      systemPrompt: DEFAULT_ASSISTANT_SYSTEM_PROMPT,
      quickQuestions: [...DEFAULT_ASSISTANT_QUICK_QUESTIONS]
    }
  });

  // 2. Sync Writing and Reading & Listening profiles while preserving admin model overrides & enable toggles
  const [writingProfile, rlProfile] = await prisma.$transaction(async (tx) => {
    const w = await tx.assistantProfile.upsert({
      where: { slug: 'writing' },
      create: {
        slug: 'writing',
        name: 'Writing',
        skill: 'WRITING',
        title: DEFAULT_ASSISTANT_TITLE,
        subtitle: DEFAULT_ASSISTANT_SUBTITLE,
        scopeNotice: DEFAULT_ASSISTANT_SCOPE_NOTICE,
        welcomeMessage: DEFAULT_ASSISTANT_WELCOME_MESSAGE,
        systemPrompt: DEFAULT_ASSISTANT_SYSTEM_PROMPT,
        quickQuestions: [...DEFAULT_ASSISTANT_QUICK_QUESTIONS],
        highlightTags: [...DEFAULT_WRITING_HIGHLIGHT_TAGS],
        isEnabled: true,
        isDefault: true,
        sortOrder: 0
      },
      update: {
        title: DEFAULT_ASSISTANT_TITLE,
        subtitle: DEFAULT_ASSISTANT_SUBTITLE,
        scopeNotice: DEFAULT_ASSISTANT_SCOPE_NOTICE,
        welcomeMessage: DEFAULT_ASSISTANT_WELCOME_MESSAGE,
        systemPrompt: DEFAULT_ASSISTANT_SYSTEM_PROMPT,
        quickQuestions: [...DEFAULT_ASSISTANT_QUICK_QUESTIONS],
        highlightTags: [...DEFAULT_WRITING_HIGHLIGHT_TAGS]
      }
    });

    const rl = await tx.assistantProfile.upsert({
      where: { slug: 'reading-listening' },
      create: {
        slug: 'reading-listening',
        name: 'Reading & Listening',
        skill: 'READING',
        title: DEFAULT_READING_LISTENING_TITLE,
        subtitle: DEFAULT_READING_LISTENING_SUBTITLE,
        scopeNotice: DEFAULT_READING_LISTENING_SCOPE_NOTICE,
        welcomeMessage: DEFAULT_READING_LISTENING_WELCOME,
        systemPrompt: DEFAULT_READING_LISTENING_SYSTEM_PROMPT,
        quickQuestions: [...DEFAULT_READING_LISTENING_QUICK_QUESTIONS],
        highlightTags: [...DEFAULT_READING_LISTENING_HIGHLIGHT_TAGS],
        isEnabled: true,
        isDefault: false,
        sortOrder: 1
      },
      update: {
        title: DEFAULT_READING_LISTENING_TITLE,
        subtitle: DEFAULT_READING_LISTENING_SUBTITLE,
        scopeNotice: DEFAULT_READING_LISTENING_SCOPE_NOTICE,
        welcomeMessage: DEFAULT_READING_LISTENING_WELCOME,
        systemPrompt: DEFAULT_READING_LISTENING_SYSTEM_PROMPT,
        quickQuestions: [...DEFAULT_READING_LISTENING_QUICK_QUESTIONS],
        highlightTags: [...DEFAULT_READING_LISTENING_HIGHLIGHT_TAGS]
      }
    });

    return [w, rl] as const;
  }, TX_OPTIONS);

  // 3. Upsert Knowledge Base entries for both Writing and Reading & Listening (preserving custom admin entries)
  const [seededWritingCount, seededRlCount] = await Promise.all([
    seedDefaultKnowledgeForProfile(writingProfile.id, 'writing', { upsertExisting: true }),
    seedDefaultKnowledgeForProfile(rlProfile.id, 'reading-listening', { upsertExisting: true })
  ]);
  const [totalWritingKb, totalRlKb] = await Promise.all([
    prisma.assistantKnowledgeEntry.count({ where: { profileId: writingProfile.id } }),
    prisma.assistantKnowledgeEntry.count({ where: { profileId: rlProfile.id } })
  ]);

  appCache.delPrefix('assistant:');

  console.log('=== Ask EdumenAI Sync Complete ===');
  console.log(
    `Writing (${writingProfile.id}): ${writingProfile.systemPrompt.length} chars, KB upserted=${seededWritingCount}, total=${totalWritingKb}`
  );
  console.log(
    `Reading & Listening (${rlProfile.id}): ${rlProfile.systemPrompt.length} chars, KB upserted=${seededRlCount}, total=${totalRlKb}`
  );
}

main()
  .catch((err) => {
    console.error('Failed syncing Ask EdumenAI defaults:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
