// Подписи прототипа на языке страницы. Статусы, жалобы и названия зубов — те же, что в
// просмотрщике (общий словарь), чтобы отметка «Беспокоит» называлась одинаково везде.
import { t } from '../shared/i18n';
import type { Diagnosis, MarkStatus, Symptom, Urgency } from './store';

export type Stage = 'invited' | 'joined' | 'waiting' | 'answered' | 'diagnosed';
export const status = (s: MarkStatus) => t(`ts.${s}`);
export const symptom = (s: Symptom) => t(`sym.${s}`);
export const dx = (d: Diagnosis) => t(`pl.dx.${d}`);
export const urgency = (u: Urgency) => t(`pl.urg.${u}`);
export const stage = (s: Stage) => t(`pl.stage.${s}`);

const kind = (fdi: number) => t(`fdiN.${fdi % 10}`);
const where = (fdi: number) => t(`tn.where.${Math.floor(fdi / 10)}`);
/** 36 → «36 — первый моляр, внизу слева» */
export const toothName = (fdi: number) => t('pl.toothName', { n: fdi, kind: kind(fdi), where: where(fdi) });
export const toothShort = (fdi: number) => `${kind(fdi)}, ${where(fdi)}`;
