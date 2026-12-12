// Подписи на языке страницы. Статусы, жалобы и названия зубов — те же, что в просмотрщике
// (общий словарь), чтобы отметка «Беспокоит» называлась одинаково везде.
import { t } from '../shared/i18n';
import type { Area, Diagnosis, MarkStatus, Stage, Staff, Symptom, Urgency, VisitStatus } from './store';

export type { Stage };
export const status = (s: MarkStatus) => t(`ts.${s}`);
export const symptom = (s: Symptom) => t(`sym.${s}`);
export const dx = (d: Diagnosis) => t(`pl.dx.${d}`);
export const urgency = (u: Urgency) => t(`pl.urg.${u}`);
export const stage = (s: Stage) => t(`pl.stage.${s}`);
export const visitStatus = (s: VisitStatus) => t(`pl.vs.${s}`);
/** Специальность врача: «Хирург», «Ортодонт»… */
export const areaName = (a: Area) => t(`pl.area.${a}`);
/** Кем работает: специальность из списка, иначе то, что врач написал сам */
export const specOf = (d: { area?: Area; spec?: string }) => (d.area ? areaName(d.area) : d.spec ?? '');
/** «Врач и администратор», «Врач», «Администратор» */
export const role = (s: Pick<Staff, 'doctor' | 'admin'>) => t(s.doctor && s.admin ? 'pl.role.both' : s.doctor ? 'pl.role.doctor' : 'pl.role.admin');

const kind = (fdi: number) => t(`fdiN.${fdi % 10}`);
const where = (fdi: number) => t(`tn.where.${Math.floor(fdi / 10)}`);
/** 36 → «36 — первый моляр, внизу слева» */
export const toothName = (fdi: number) => t('pl.toothName', { n: fdi, kind: kind(fdi), where: where(fdi) });
export const toothShort = (fdi: number) => `${kind(fdi)}, ${where(fdi)}`;
