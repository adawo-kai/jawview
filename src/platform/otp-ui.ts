// Шаг «код из SMS» — общий для входа пациента, входа сотрудника и регистрации клиники.
// Настоящих SMS прототип не отправляет: то, что пришло бы на телефон, показано рядом в рамке
// «Телефон (прототип)». Правила кода — в auth.ts: 6 цифр, 5 минут, три попытки.
import { t } from '../shared/i18n';
import { checkOtp, newOtp, OTP_TRIES, type Otp } from './auth';
import { $, h } from './dom';
import { icon } from './icons';
import { fmtPhone, maskPhone, type Store } from './store';
import { clearDrafts, clearErr, draft, drafts, errBox, field, input, showErr } from './ui';

export const RESEND_MS = 30_000;
export interface SmsStep { phone: string; otp: Otp; sentAt: number }

const val = (id: string) => ($(id) as HTMLInputElement | null)?.value ?? draft(id);

/** «Телефон» прототипа: что пришло бы по SMS. Для чужого номера SMS нет — none объясняет почему */
function phoneBubble(s: SmsStep, none: string) {
  return h('div', { class: 'sms', role: 'status' },
    h('p', { class: 'sms-k' }, icon('phone'), t('pl.sms.proto', { p: fmtPhone(s.phone) })),
    s.otp.valid ? h('p', { class: 'sms-t' }, t('pl.sms.text'), ' ', h('b', { class: 'mono' }, s.otp.code)) : h('p', { class: 'sms-t' }, none));
}

/**
 * Экран ввода кода. onRestart — код больше не годится или человек хочет назад (msg — почему);
 * back — подпись этой ссылки («Изменить номер», «Назад»).
 */
export function codeStep(o: {
  s: SmsStep; id: string; title: string; back: string; none?: string;
  onOk: () => void; onRestart: (msg?: string) => void; resend: () => void;
}): Node[] {
  const submit = (e: Event) => {
    e.preventDefault();
    clearErr(`${o.id}-err`);
    const r = checkOtp(o.s.otp, val(o.id), Date.now());
    if (r === 'ok') { clearDrafts(o.id); o.onOk(); return; }
    if (r === 'wrong') {
      showErr(`${o.id}-err`, t('pl.code.wrong', { n: OTP_TRIES - o.s.otp.tries }));
      drafts.set(o.id, '');
      const el = $(o.id) as HTMLInputElement | null;
      if (el) { el.value = ''; el.focus(); }
      return;
    }
    // код больше не годится — назад, с объяснением там
    o.onRestart(t(r === 'expired' ? 'pl.code.expired' : 'pl.code.spent'));
  };
  const wait = Math.ceil((o.s.sentAt + RESEND_MS - Date.now()) / 1000);
  return [
    h('h1', { tabindex: -1 }, o.title),
    h('p', { class: 'lead' }, t('pl.code.sent', { p: maskPhone(o.s.phone) })),
    phoneBubble(o.s, o.none ?? ''),
    h('form', { class: 'form', onsubmit: submit, novalidate: true },
      field(t('pl.code.label'), input(o.id, { required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, pattern: '[0-9 ]*', class: 'otp-in', placeholder: '••••••' })),
      errBox(`${o.id}-err`),
      h('button', { class: 'btn btn-primary btn-lg', id: `${o.id}-submit`, type: 'submit' }, t('pl.code.submit'))),
    h('div', { class: 'code-links' },
      h('button', { type: 'button', class: 'btn btn-text', onclick: () => o.onRestart() }, o.back),
      wait > 0 ? h('span', { class: 'muted' }, t('pl.code.resendIn', { s: wait })) : h('button', { type: 'button', class: 'btn btn-text', onclick: o.resend }, t('pl.code.resend'))),
    h('p', { class: 'muted small' }, t('pl.code.tries', { n: OTP_TRIES })),
  ];
}

/** Запросить SMS: не больше трёх за 10 минут на номер. Нельзя — ошибка в errId и null */
export function requestSms(store: Store, phone: string, errId: string): Otp | null {
  const r = store.smsRequest(phone);
  if (!r.ok) { showErr(errId, t('pl.err.sms', { m: Math.ceil(r.wait / 60) })); return null; }
  return newOtp(true, Date.now());
}
