// Подписи прототипа. Прототип пока только на русском: кыргызский и английский — после того,
// как форма продукта устоится (новые кыргызские строки Илим проверяет сам).
import type { Diagnosis, MarkStatus, Symptom, Urgency } from './store';

export const STATUS: Record<MarkStatus, string> = {
  pain: 'Болит', question: 'Вопрос', planned: 'Лечить', treated: 'Вылечен', missing: 'Нет зуба', note: 'Заметка',
};
export const SYMPTOM: Record<Symptom, string> = {
  cold: 'от холодного', hot: 'от горячего', bite: 'когда жую', ache: 'ноет сам', gum: 'кровит десна', loose: 'шатается',
};
export const DX: Record<Diagnosis, string> = {
  caries: 'Кариес', pulpitis: 'Пульпит', periodontitis: 'Периодонтит', impacted: 'Ретинированный зуб',
  gingivitis: 'Гингивит', healthy: 'Здоров, лечение не нужно', other: 'Другое — см. план',
};
export const URGENCY: Record<Urgency, string> = { urgent: 'Срочно', soon: 'В ближайшие недели', planned: 'Планово' };
export const STAGE = {
  invited: 'Ждём входа', joined: 'Вошёл', waiting: 'Ждёт ответа', answered: 'Врач ответил', diagnosed: 'Диагноз поставлен',
} as const;

const KIND = ['', 'центральный резец', 'боковой резец', 'клык', 'первый премоляр', 'второй премоляр', 'первый моляр', 'второй моляр', 'зуб мудрости'];
const SIDE = ['', 'верхний правый', 'верхний левый', 'нижний левый', 'нижний правый'];
/** 36 → «36 — первый моляр, нижний левый» */
export const toothName = (fdi: number) => `${fdi} — ${KIND[fdi % 10]}, ${SIDE[Math.floor(fdi / 10)]}`;
export const toothShort = (fdi: number) => `${KIND[fdi % 10]}, ${SIDE[Math.floor(fdi / 10)]}`;
