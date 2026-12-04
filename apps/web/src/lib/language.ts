// Copy deck (§12.8). Advisory language only (P8); `npm test` scans all UI strings for banned terms.
import type { Category, Certainty, Strength } from '../data/case.ts'
import type { Bucket, Status } from '../api.ts'

export const ADVISORY =
  'TruStory is an advisory tool. Findings are leads for investigator review, not conclusions about truthfulness.'
export const PRIORITY_TIP = 'Review priority is an ordering aid, not a likelihood of truth or deception.'

export const CATEGORY: Record<Category, string> = {
  TEMPORAL_OVERLAP: 'Potential timeline conflict',
  TEMPORAL_DISCREPANCY: 'Accounts differ on timing',
  EXPLICIT: 'One account affirms, another denies',
  OBJECT_ATTRIBUTE: 'Accounts differ on a description',
  NUMERIC: 'Accounts differ on a count',
  SEMANTIC: 'Possible inconsistency in meaning',
  LOCATION: 'Accounts differ on a place',
  CORROBORATION: 'Corroborated',
}

export const STRENGTH: Record<Strength, { label: string; hint: string }> = {
  DEFINITE: { label: 'Definite', hint: 'Fixed logic: the times, places or values cannot both hold as stated.' },
  POSSIBLE: { label: 'Possible', hint: 'Fixed logic: they might not both hold, depending on how vague wording is read.' },
  SEMANTIC_HIGH: { label: 'AI-assessed (high)', hint: 'Flagged by the AI check with high confidence, not by fixed logic. Weigh it against the quotes.' },
  SEMANTIC_MEDIUM: { label: 'AI-assessed', hint: 'Flagged by the AI check, not by fixed logic. Weigh it against the quotes.' },
}

// `chip` is the status marker: hollow ring = to do, dashed = in progress, filled green = reviewed, struck = dismissed.
export const STATUS: Record<Status, { chip: string; conflict: string; corroboration: string }> = {
  OPEN: { chip: '', conflict: 'Not reviewed yet', corroboration: 'Not reviewed yet' },
  CONFIRMED_DISCREPANCY: { chip: 'done', conflict: 'Confirmed discrepancy', corroboration: 'Confirmed' },
  NEEDS_FOLLOW_UP: { chip: 'progress', conflict: 'Needs follow-up', corroboration: 'Needs follow-up' },
  BENIGN_RECONCILABLE: { chip: 'done', conflict: 'Benign / reconcilable', corroboration: 'Not the same event' },
  DISMISSED: { chip: 'struck', conflict: 'Dismissed', corroboration: 'Dismissed' },
}

// The detent on the centre rail between two accounts: a glyph and words, never colour alone.
export const RELATION = {
  conflict: { glyph: '≠', word: 'Accounts differ' },
  unresolved: { glyph: '?', word: 'Needs a closer look' },
  corroboration: { glyph: '=', word: 'Accounts agree' },
  stale: { glyph: '–', word: 'Set aside' },
} as const
export type Relation = keyof typeof RELATION

export const DECISIONS: Status[] = ['CONFIRMED_DISCREPANCY', 'NEEDS_FOLLOW_UP', 'BENIGN_RECONCILABLE', 'DISMISSED']

export const ERROR_SOURCES = [
  ['ASR', 'Transcription error'],
  ['SPEAKER', 'Wrong speaker'],
  ['EXTRACTION', 'Claim misread'],
  ['ENTITY', 'Wrong person / place matched'],
  ['TIME_NORMALIZATION', 'Time misread'],
  ['RULE', 'Rule misfired'],
  ['LLM_JUDGMENT', 'AI check wrong'],
  ['NONE', 'No error, just not relevant'],
  ['OTHER', 'Other'],
] as const

export const CERTAINTY: Record<Certainty, string> = {
  CERTAIN: 'Certain',
  HEDGED: 'Hedged',
  UNSURE: 'Unsure',
  NO_RECALL: "Doesn't recall",
}

export const BUCKET: Record<Bucket, { label: string; hint: string }> = {
  CONFLICTED: { label: 'In potential conflicts', hint: 'Cited by at least one open conflict lead' },
  UNRESOLVED: { label: 'Unresolved', hint: 'Who or when is unclear, or the speaker does not recall' },
  CORROBORATED: { label: 'Corroborated', hint: 'Backed by another person\'s account' },
  SINGLE_SOURCE: { label: 'Single-source', hint: 'Only one account mentions it so far' },
}

export const ROLE = { SUBJECT: 'Subject', WITNESS: 'Witness' }

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`
// Case map (Map tab).
export const MAP = {
  title: 'Case map',
  intro: 'Who gave a statement, who and what it is about, and where. Select anything to trace it.',
  heads: { account: 'WHO GAVE A STATEMENT', about: 'WHO OR WHAT IT IS ABOUT', place: 'WHERE' },
  unknown: 'Not identified yet',
  once: (k: number) => `Mentioned once · ${k}`,
  onceMeta: 'one claim each, no leads',
  claims: (k: number) => n(k, 'claim'),
  claimsFrom: (k: number, a: number) => `${n(k, 'claim')} from ${n(a, 'account')}`,
  sameTime: 'same time, two places',
  saysNotAt: 'says not at',
  saysNotHere: 'says not here',
  count: { conflict: (k: number) => `${k} differ`, unresolved: (k: number) => `${k} closer look`, corroboration: (k: number) => `${k} agree` },
  // "4 leads where accounts differ, 1 that needs a closer look": the first clause carries the noun.
  countSentence: (c: { conflict: number; unresolved: number; corroboration: number }) =>
    ([[c.conflict, 'where accounts differ'], [c.unresolved, c.unresolved === 1 ? 'that needs a closer look' : 'that need a closer look'], [c.corroboration, 'where they agree']] as const)
      .filter(([k]) => k > 0).map(([k, t], i) => `${i === 0 ? n(k, 'lead') : k} ${t}`).join(', ') || 'no leads',
  empty: 'Select anyone or anything on the map to see the exact words and the leads behind it.',
  noStatements: 'No statements yet. Once a statement is added and its transcript is checked, the map draws who said what about whom, and where.',
  noClaims: 'No claims have been read from these statements yet, so only the accounts are drawn.',
  pending: (label: string) => `${label} is waiting for a transcript check, so it isn't on the map yet.`,
  asList: 'Read the map as a list',
}
