// Вход сотрудника (телефон + SMS-код) и регистрация клиники.
// Настоящих SMS прототип не отправляет: то, что пришло бы на телефон, показано рядом в рамке
// «Телефон (прототип)». Ответ формы одинаковый для любого номера — по нему нельзя узнать,
// работает ли человек в клинике.
import { lang, t } from '../shared/i18n';
import { checkOtp, newOtp, OTP_TRIES, type Otp } from '../platform/auth';
import { $, h } from '../platform/dom';
import { icon } from '../platform/icons';
import { DEMO, fmtPhone, maskPhone, normPhone, type RegForm } from '../platform/store';
import { cities } from '../platform/strings';
import { L, checkbox, checked, clearDrafts, clearErr, draft, drafts, errBox, errText, field, input, select, showErr, toast } from '../platform/ui';
import { go, signIn, store, type OutReason } from './ctx';

const RESEND_MS = 30_000;
const val = (id: string) => ($(id) as HTMLInputElement | null)?.value ?? draft(id);
const focusSoon = (id: string) => requestAnimationFrame(() => $(id)?.focus());

/** Шаг SMS: общий для входа и регистрации */
interface SmsStep { phone: string; otp: Otp; sentAt: number }
let login: (SmsStep & { sid: string | null }) | null = null;
let reg: { step: 1 | 2 | 3; sms?: SmsStep } = { step: 1 };
/** Почему показан экран входа: сеанс истёк, доступ отключили, вышли здесь или в другой вкладке */
export type OutNote = OutReason | 'bye' | 'other';
export let outNote: OutNote | null = null;
export const setOutNote = (r: OutNote | null) => { outNote = r; };
/** Забыть незаконченный вход и регистрацию (выход, смена страницы) */
export function resetAuth() { login = null; reg = { step: 1 }; clearDrafts('a-code', 'r-code'); }

const shell = (...kids: (Node | null)[]) => h('div', { class: 'auth' },
  h('div', { class: 'auth-brand' },
    h('a', { class: 'logo', href: '../index.html' }, h('span', { class: 'wordmark', role: 'img', 'aria-label': 'Jawview' }, h('span', { 'aria-hidden': 'true' }, 'Ja', h('b', {}, 'w'), 'iew'))),
    h('p', {}, t('st.brand'))),
  h('div', { class: 'auth-card' }, ...kids));

/** «Телефон» прототипа: что пришло бы по SMS */
function phoneBubble(s: SmsStep, valid: boolean) {
  return h('div', { class: 'sms', role: 'status' },
    h('p', { class: 'sms-k' }, icon('phone'), t('st.sms.proto', { p: fmtPhone(s.phone) })),
    valid ? h('p', { class: 'sms-t' }, t('st.sms.text'), ' ', h('b', { class: 'mono' }, s.otp.code)) : h('p', { class: 'sms-t' }, t('st.sms.none')));
}

function codeStep(o: { s: SmsStep; valid: boolean; id: string; onOk: () => void; onRestart: (msg?: string) => void; resend: () => void; title: string }) {
  const submit = (e: Event) => {
    e.preventDefault();
    clearErr(`${o.id}-err`);
    const r = checkOtp(o.s.otp, val(o.id), Date.now());
    if (r === 'ok') { clearDrafts(o.id); o.onOk(); return; }
    if (r === 'wrong') { showErr(`${o.id}-err`, t('st.code.wrong', { n: OTP_TRIES - o.s.otp.tries })); drafts.set(o.id, ''); const el = $(o.id) as HTMLInputElement | null; if (el) { el.value = ''; el.focus(); } return; }
    // код больше не годится — назад к номеру, с объяснением там
    o.onRestart(t(r === 'expired' ? 'st.code.expired' : 'st.code.spent'));
  };
  const wait = Math.ceil((o.s.sentAt + RESEND_MS - Date.now()) / 1000);
  return [
    h('h1', { tabindex: -1 }, o.title),
    h('p', { class: 'lead' }, t('st.code.sent', { p: maskPhone(o.s.phone) })),
    phoneBubble(o.s, o.valid),
    h('form', { class: 'form', onsubmit: submit, novalidate: true },
      field(t('st.code.label'), input(o.id, { required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, pattern: '[0-9 ]*', class: 'otp-in', placeholder: '••••••' })),
      errBox(`${o.id}-err`),
      h('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, t('st.code.submit'))),
    h('div', { class: 'auth-links' },
      h('button', { type: 'button', class: 'btn btn-text', onclick: () => o.onRestart() }, t('st.code.change')),
      wait > 0 ? h('span', { class: 'muted' }, t('st.code.resendIn', { s: wait })) : h('button', { type: 'button', class: 'btn btn-text', onclick: o.resend }, t('st.code.resend'))),
    h('p', { class: 'muted small' }, t('st.code.tries', { n: OTP_TRIES })),
  ];
}

/** Запросить SMS: не больше трёх за 10 минут на номер */
function requestSms(phone: string, errId: string): Otp | null {
  const r = store.smsRequest(phone);
  if (!r.ok) { showErr(errId, t('st.err.sms', { m: Math.ceil(r.wait / 60) })); return null; }
  return newOtp(true, Date.now());
}

// ---------- Вход ----------
export function loginView() {
  if (login) {
    const l = login;
    return shell(...codeStep({
      s: l, valid: l.sid !== null, id: 'a-code', title: t('st.login.codeTitle'),
      onOk: () => {
        if (!l.sid) return; // сюда не попасть: код для неизвестного номера не подходит
        signIn(l.sid);
        login = null; outNote = null;
        clearDrafts('a-phone');
        const s = store.staffMe({ t: 'staff', id: l.sid }).s;
        toast(t('st.login.hello', { n: L(s.name).split(' ')[0] }), { kind: 'ok' });
        go('#/');
      },
      onRestart: (msg) => { login = null; if (msg) showErr('a-err', msg); go('#/login'); },
      resend: () => {
        const o = requestSms(l.phone, 'a-code-err');
        if (o) { login = { ...l, otp: { ...o, valid: l.sid !== null }, sentAt: Date.now() }; go('#/login'); }
      },
    }));
  }
  const submit = (e: Event) => {
    e.preventDefault();
    clearErr('a-err');
    const r = store.staffLookup(val('a-phone'));
    if (!r.ok) { showErr('a-err', t('pl.err.phone')); return; }
    const o = requestSms(r.phone, 'a-err');
    if (!o) return;
    // код создаётся для любого номера; для чужого он просто никогда не подойдёт
    login = { phone: r.phone, otp: { ...o, valid: r.staffId !== null }, sentAt: Date.now(), sid: r.staffId };
    clearDrafts('a-code');
    go('#/login');
    focusSoon('a-code');
  };
  const demo = (who: keyof typeof DEMO.staffPhones, name: string, role: string) => h('button', {
    type: 'button', class: 'demo-pick', 'data-k': `demo-${who}`,
    onclick: () => { drafts.set('a-phone', fmtPhone(DEMO.staffPhones[who])); clearErr('a-err'); go('#/login'); focusSoon('a-submit'); },
  }, h('b', {}, L(name)), h('span', {}, role));
  const note = outNote ? t(`st.out.${outNote}`) : '';
  return shell(
    h('h1', { tabindex: -1 }, t('st.login.title')),
    h('p', { class: 'lead' }, t('st.login.lead')),
    note ? h('p', { class: 'note', role: 'status' }, icon('lock'), note) : null,
    h('form', { class: 'form', onsubmit: submit, novalidate: true },
      field(t('st.login.phone'), input('a-phone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'tel', placeholder: '0700 123 456' })),
      errBox('a-err'),
      h('button', { class: 'btn btn-primary btn-lg', id: 'a-submit', type: 'submit' }, t('st.login.submit'))),
    h('div', { class: 'demo' },
      h('p', { class: 'demo-t' }, t('st.login.demo')),
      demo('aibek', 'Айбек Токтогулов', t('st.login.demoA')),
      demo('nuriya', 'Нурия Абдыкадырова', t('st.login.demoN')),
      demo('gulnara', 'Гульнара Осмонова', t('st.login.demoG'))),
    h('p', { class: 'auth-alt' }, t('st.login.new'), ' ', h('a', { href: '#/register' }, t('st.login.register'))),
    h('p', { class: 'auth-alt muted' }, t('st.login.patient'), ' ', h('a', { href: '../account.html' }, t('st.login.patientLink'))));
}

// ---------- Регистрация клиники ----------
const REG_FIELDS = ['r-name', 'r-city', 'r-addr', 'r-phone', 'r-hours', 'r-lic', 'r-me', 'r-mphone', 'r-spec', 'r-doc'];
function regForm(): RegForm {
  return {
    name: val('r-name'), city: val('r-city'), address: val('r-addr'), phone: val('r-phone'), hours: val('r-hours'), license: val('r-lic'),
    me: { name: draft('r-me'), phone: draft('r-mphone'), spec: draft('r-spec'), doctor: drafts.get('r-doc') !== '0' },
  };
}
export function registerView() {
  const steps = [t('st.reg.s1'), t('st.reg.s2'), t('st.reg.s3')];
  const progress = h('ol', { class: 'steps', 'aria-label': t('st.reg.progress') }, steps.map((s, i) => h('li', {
    class: i + 1 < reg.step ? 'done' : i + 1 === reg.step ? 'now' : '', 'aria-current': i + 1 === reg.step ? 'step' : undefined,
  }, h('span', { class: 'step-n', 'aria-hidden': 'true' }, i + 1 < reg.step ? icon('check') : String(i + 1)), h('span', {}, s))));

  if (reg.step === 3 && reg.sms) {
    const s = reg.sms;
    return shell(progress, ...codeStep({
      s, valid: true, id: 'r-code', title: t('st.reg.codeTitle'),
      onOk: () => {
        try {
          const r = store.registerClinic(regForm());
          signIn(r.staff.id);
          REG_FIELDS.forEach((f) => drafts.delete(f));
          reg = { step: 1 }; outNote = null;
          toast(t('st.reg.done'), { kind: 'ok' });
          go('#/');
        } catch (e) { showErr('r-code-err', errText(e)); }
      },
      onRestart: (msg) => { reg = { step: 2 }; if (msg) showErr('r2-err', msg); go('#/register'); },
      resend: () => { const o = requestSms(s.phone, 'r-code-err'); if (o) { reg.sms = { phone: s.phone, otp: o, sentAt: Date.now() }; go('#/register'); } },
    }));
  }
  if (reg.step === 2) {
    const submit = (e: Event) => {
      e.preventDefault();
      clearErr('r2-err');
      drafts.set('r-doc', checked('r-doc') ? '1' : '0');
      try {
        const { phone } = store.checkRegistration(regForm());
        const o = requestSms(phone, 'r2-err');
        if (!o) return;
        reg = { step: 3, sms: { phone, otp: o, sentAt: Date.now() } };
        go('#/register');
        focusSoon('r-code');
      } catch (err) { showErr('r2-err', errText(err)); }
    };
    return shell(progress,
      h('h1', { tabindex: -1 }, t('st.reg.t2')),
      h('p', { class: 'lead' }, t('st.reg.l2')),
      h('form', { class: 'form', onsubmit: submit, novalidate: true },
        field(t('st.reg.me'), input('r-me', { required: true, maxlength: 80, autocomplete: 'name', placeholder: t('st.f.namePh') })),
        field(t('st.reg.mphone'), input('r-mphone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'tel', placeholder: '0700 123 456' }), t('st.reg.mphoneH')),
        field(t('st.f.spec'), input('r-spec', { maxlength: 80, placeholder: t('st.f.specPh') })),
        checkbox('r-doc', t('st.reg.doc'), true, t('st.reg.docH')),
        errBox('r2-err'),
        h('div', { class: 'form-acts' },
          h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => { reg = { step: 1 }; go('#/register'); } }, icon('back'), t('pl.back')),
          h('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, t('st.reg.getCode')))));
  }
  const next = (e: Event) => {
    e.preventDefault();
    clearErr('r1-err');
    const f = regForm();
    if (!f.name.trim()) { showErr('r1-err', t('pl.err.required')); $('r-name')?.focus(); return; }
    if (!normPhone(f.phone)) { showErr('r1-err', t('pl.err.phone')); $('r-phone')?.focus(); return; }
    reg = { step: 2 };
    go('#/register');
    focusSoon('r-me');
  };
  return shell(progress,
    h('h1', { tabindex: -1 }, t('st.reg.t1')),
    h('p', { class: 'lead' }, t('st.reg.l1')),
    h('form', { class: 'form', onsubmit: next, novalidate: true },
      field(t('st.f.cname'), input('r-name', { required: true, maxlength: 80, autocomplete: 'organization' })),
      h('div', { class: 'row2' },
        field(t('st.f.city'), select('r-city', cities(lang()))),
        field(t('st.f.cphone'), input('r-phone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, placeholder: '0312 00 00 00' }))),
      field(t('st.f.addr'), input('r-addr', { maxlength: 120, autocomplete: 'street-address' })),
      field(t('st.f.hours'), input('r-hours', { maxlength: 120, placeholder: t('st.f.hoursPh') })),
      field(t('st.f.lic'), input('r-lic', { maxlength: 80 }), t('st.f.licH')),
      errBox('r1-err'),
      h('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, t('st.reg.next'))),
    h('p', { class: 'auth-alt' }, t('st.reg.have'), ' ', h('a', { href: '#/login' }, t('st.reg.signIn'))));
}
