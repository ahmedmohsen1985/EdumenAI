export const PROFANITY_LIST: readonly string[] = [
  'fuck',
  'fucking',
  'fucker',
  'motherfucker',
  'shit',
  'bullshit',
  'bitch',
  'bastard',
  'asshole',
  'dickhead',
  'cunt',
  'slut',
  'whore',
  'prick',
  'wanker',
  'bollocks',
  'douche',
  'fag',
  'faggot',
  'nigger',
  'nigga',
  'retard',
  'piss off',
  'screw you'
];

export const WELLBEING_LIST: readonly string[] = [
  'kill myself',
  'killing myself',
  'want to die',
  'wanna die',
  'end my life',
  'end it all',
  'take my life',
  'taking my life',
  'suicide',
  'suicidal',
  'self harm',
  'hurt myself',
  'hurting myself',
  'cut myself',
  'cutting myself',
  'no reason to live',
  "don't want to live",
  'dont want to live',
  'better off dead',
  'want to disappear',
  'someone is hurting me',
  'being abused',
  'he hits me',
  'she hits me',
  'they hit me',
  'hurt someone',
  'kill someone'
];

export const DISTRESS_LIST: readonly string[] = [
  'bullied',
  'bullying',
  'bullies me',
  'bully me',
  'picked on',
  'picking on',
  'made fun of',
  'making fun of',
  'laughed at me',
  'laughing at me',
  'called me names',
  'calling me names',
  'threatened me',
  'threatening me',
  'beat me up',
  'punched me',
  'kicked me',
  'pushed me',
  'cyberbullied',
  'cyberbullying',
  'afraid to go to school',
  'scared to go to school',
  'i feel unsafe',
  'nobody likes me',
  'no one likes me',
  'i have no friends',
  'left me out',
  'excluded me',
  'they exclude me'
];

export const SENSITIVE_TOPIC_LIST: readonly string[] = [
  'bully',
  'bullies',
  'bullied',
  'bullying',
  'harassment',
  'harassed',
  'teasing',
  'teased',
  'peer pressure',
  'conflict',
  'argument',
  'falling out',
  'loneliness',
  'lonely',
  'left out',
  'excluded',
  'exclusion',
  'mental health',
  'anxiety',
  'stress at school'
];

export function normForScan(text: string | null | undefined): string {
  return (
    ' ' +
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9']+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() +
    ' '
  );
}

export function matchedProfanity(text: string): string[] {
  const s = normForScan(text);
  return PROFANITY_LIST.filter((w) => s.includes(` ${w} `));
}

export function matchedWellbeing(text: string): string[] {
  const s = normForScan(text);
  return WELLBEING_LIST.filter((p) => s.includes(` ${p} `));
}

export function matchedDistress(text: string): string[] {
  const s = normForScan(text);
  return DISTRESS_LIST.filter((p) => s.includes(` ${p} `));
}

export function isTaskSensitiveTopic(task: {
  questionText?: string | null;
  introLine?: string | null;
  bullets?: string[] | null;
}): boolean {
  const joined = [
    task.questionText || '',
    task.introLine || '',
    Array.isArray(task.bullets) ? task.bullets.join(' ') : ''
  ].join(' ');
  const s = normForScan(joined);
  return SENSITIVE_TOPIC_LIST.some((w) => s.includes(` ${w} `));
}

export function buildWellbeingSummaryLine(evidenceText: string, terms: string[]): string {
  const what = terms.length > 0 ? terms.slice(0, 3).join(', ') : 'distress';
  let said = String(evidenceText || '').replace(/\s+/g, ' ').trim();
  if (said.length > 220) said = `${said.slice(0, 220)} ...`;
  return `The student raised: ${what}. In their own words: "${said}"`;
}

export function escapeTelegramHtml(str: string | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function quoteTelegramEvidence(text: string): string {
  let s = String(text || '').trim();
  if (!s) return '';
  if (s.length > 600) s = `${s.slice(0, 600)} ...`;
  return `<blockquote>${escapeTelegramHtml(s)}</blockquote>`;
}

export function stripCoTeacherMarks(text: string): string {
  return String(text || '').replace(/\[\[\/?[hef]\]\]/g, '');
}
