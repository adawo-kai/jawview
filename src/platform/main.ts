// Прототип платформы «клиника — пациент» (решение Илима, 11.12.2026).
// Клиника регистрируется и заносит пациента → пациент получает флешку со снимком и код →
// открывает свою челюсть, отмечает, что беспокоит, и пишет врачу → врач отвечает, ставит
// диагноз, предлагает приём. Снимок никуда не загружается: у врача своя копия, а через
// «сервер» идут только сообщения и отметки по зубам. Здесь «сервер» — localStorage (store.ts).
import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import '../styles/base.css';
import '../styles/home.css';
import '../styles/platform.css';
import { $, day, dayTime, h, when } from './dom';
import { DX, STAGE, STATUS, SYMPTOM, URGENCY, toothName, toothShort } from './labels';
import {
  DB_KEY, DIAGNOSES, DEMO_STUDY, FormError, MARK_STATUSES, SESSION_KEY, SYMPTOMS, Store, URGENCIES, browserBackend, fmtPhone,
  marksFromViewerNotes, maskPhone, parseSession, viewerNotesKey,
  type Diagnosis, type Mark, type MarkStatus, type Msg, type Patient, type Role, type Session, type Symptom, type Urgency,
} from './store';
import { toothChart } from './teeth';

const store = new Store(browserBackend(localStorage));
// роль — своя у каждой вкладки: в одном окне пациент, в другом врач
let session: Session = parseSession(sessionStorage.getItem(SESSION_KEY)) ?? { role: 'clinic' };
const saveSession = () => sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));

const app = $('app')!;
/** Черновики полей ввода: переживают перерисовку (другое окно прислало сообщение) */
const drafts = new Map<string, string>();
const VIEWER = './viewer.html?demo=2';

// ---------- Маршруты ----------
type Route =
  | { v: 'hub' } | { v: 'join' } | { v: 'clinic'; tab: 'patients' | 'doctors' } | { v: 'card'; id: string }
  | { v: 'doctor'; id?: string } | { v: 'login' } | { v: 'patient' };
function route(): Route {
  const [a, b, c] = location.hash.replace(/^#\/?/, '').split('/');
  if (a === 'clinic' && b === 'join') return { v: 'join' };
  if (a === 'clinic' && b === 'p' && c) return { v: 'card', id: c };
  if (a === 'clinic') return { v: 'clinic', tab: b === 'doctors' ? 'doctors' : 'patients' };
  if (a === 'doctor') return { v: 'doctor', id: b || undefined };
  if (a === 'patient' && b === 'login') return { v: 'login' };
  if (a === 'patient') return { v: 'patient' };
  return { v: 'hub' };
}
const go = (hash: string) => { if (location.hash === hash) render(); else location.hash = hash; };

// ---------- Общие куски ----------
const field = (label: string, input: HTMLElement, hint?: string) => h('label', { class: 'pf' }, h('span', { class: 'pf-l' }, label), input, hint ? h('small', { class: 'pf-h' }, hint) : null);
function input(id: string, attrs: Record<string, string | number | boolean> = {}) {
  const el = h('input', { id, ...attrs });
  el.value = drafts.get(id) ?? String(attrs.value ?? '');
  el.addEventListener('input', () => drafts.set(id, el.value));
  return el;
}
function area(id: string, attrs: Record<string, string | number | boolean> = {}) {
  const el = h('textarea', { id, ...attrs });
  el.value = drafts.get(id) ?? '';
  el.addEventListener('input', () => drafts.set(id, el.value));
  return el;
}
function select<T extends string>(id: string, options: [T, string][], value?: T) {
  const el = h('select', { id }, options.map(([v, l]) => h('option', { value: v }, l)));
  el.value = drafts.get(id) ?? value ?? options[0]?.[0] ?? '';
  el.addEventListener('change', () => drafts.set(id, el.value));
  return el;
}
const clearDrafts = (...ids: string[]) => ids.forEach((i) => drafts.delete(i));
const PATIENT_FIELDS = ['ptText', 'ptNote', 'lCode', 'lPhone', 'lSms'];
const DOCTOR_FIELDS = ['dText', 'dxPlan', 'dxN', 'dxU', 'vWhen'];
/**
 * Забыть всё, что вкладка помнит о пациенте: черновики, неотправленные отметки, незаконченный
 * вход. Вызывается при выходе, смене роли и сбросе — иначе на общем компьютере следующий
 * человек увидел бы чужой текст или чужой шаг SMS.
 */
function forgetPatient() {
  clearDrafts(...PATIENT_FIELDS);
  markDraft.clear(); draftFor = ''; pickFdi = 0;
  smsFor = ''; smsCode = ''; smsTries = 0;
}
const errBox = (id: string) => h('p', { class: 'perr', id, role: 'alert', hidden: true });
function showErr(id: string, text: string) { const e = $(id); if (e) { e.textContent = text; e.hidden = false; } }
const FORM_ERR: Record<FormError['code'], string> = {
  required: 'Заполните обязательные поля.', phone: 'Телефон — номер Кыргызстана, например 0700 123 456.',
  doctor: 'Выберите врача этой клиники.', clinic: 'Клиника ещё не проверена.', full: 'В прототипе больше не поместится.',
  patient: 'Пациент не найден.', message: 'Сообщение пустое или слишком длинное.',
  storage: 'Хранилище браузера переполнено — изменение не сохранено. Нажмите «Сбросить демо».',
  study: 'Номер исследования — из DICOM-файла снимка (цифры и точки), и у каждого пациента клиники свой.',
  sms: 'Слишком много SMS-кодов. Попробуйте позже.',
};
const formErr = (e: unknown) => (e instanceof FormError ? FORM_ERR[e.code] : 'Что-то пошло не так. Попробуйте ещё раз.');

function stageChip(p: Patient) { const s = store.stage(p); return h('span', { class: `chip chip-${s}` }, STAGE[s]); }
const avatar = (name: string) => h('span', { class: 'ava', 'aria-hidden': 'true' }, name.trim().charAt(0).toUpperCase() || '?');

function marksList(marks: Mark[]) {
  return h('ul', { class: 'marks' }, marks.map((m) => h('li', {},
    h('b', { class: `st st-${m.status}` }, STATUS[m.status]),
    h('span', { class: 'mk-t' }, h('strong', {}, String(m.fdi)), ' ', toothShort(m.fdi)),
    m.sym.length ? h('span', { class: 'mk-s' }, m.sym.map((s) => SYMPTOM[s]).join(', ')) : null,
    m.text ? h('q', {}, m.text) : null)));
}

/** Переписка: одинаковая у врача и пациента, «свои» сообщения справа */
function thread(p: Patient, me: 'doctor' | 'patient') {
  const doc = store.doctor(p.doctorId);
  const items = store.thread(p.id).map((m) => {
    const mine = m.from === me;
    const who = m.from === 'doctor' ? doc?.name ?? 'Врач' : p.name;
    return h('li', { class: `msg ${mine ? 'mine' : 'theirs'} k-${m.kind}` },
      h('div', { class: 'msg-h' }, h('span', {}, mine ? 'Вы' : who), h('time', {}, when(m.at))),
      msgBody(m, p, me));
  });
  return h('ol', { class: 'thread', 'aria-live': 'polite' }, items.length ? items : h('li', { class: 'empty' }, me === 'doctor' ? 'Пациент ещё ничего не писал.' : 'Здесь появятся ответы врача.'));
}
function msgBody(m: Msg, p: Patient, me: 'doctor' | 'patient') {
  switch (m.kind) {
    case 'text': return h('p', { class: 'msg-t' }, m.text);
    case 'marks': return h('div', { class: 'card-marks' },
      h('p', { class: 'card-k' }, `Отметки на снимке: ${m.marks.length}`),
      // у врача карта отметок уже вверху переписки — здесь только список
      me === 'patient' ? toothChart({ label: 'Отмеченные зубы', marks: new Map(m.marks.map((k) => [k.fdi, k.status])) }) : null,
      marksList(m.marks));
    case 'diagnosis': return h('div', { class: `card-dx u-${m.urgency}` },
      h('p', { class: 'card-k' }, 'Диагноз'),
      h('p', { class: 'dx-n' }, DX[m.dx]),
      m.teeth.length ? h('p', { class: 'dx-teeth' }, m.teeth.map(toothName).join('; ')) : null,
      h('p', { class: 'dx-u' }, URGENCY[m.urgency]),
      m.plan ? h('p', { class: 'dx-plan' }, h('span', {}, 'План: '), m.plan) : null);
    case 'visit': return h('div', { class: `card-visit ${m.status}` },
      h('p', { class: 'card-k' }, m.status === 'confirmed' ? 'Приём подтверждён' : 'Врач предлагает приём'),
      h('p', { class: 'visit-w' }, dayTime(m.when)),
      m.status === 'proposed' && me === 'patient'
        ? h('button', { class: 'btn btn-sun', type: 'button', onclick: () => { try { store.confirmVisit(m.id, p.id); } catch { /* показано ниже */ } render(); } }, 'Подтвердить')
        : m.status === 'proposed' ? h('p', { class: 'muted' }, 'Ждём ответа пациента') : null);
  }
}

// ---------- Главная прототипа ----------
function hub() {
  const steps: [string, string, string][] = [
    ['Клиника регистрируется', 'Название, лицензия, первый врач. Jawview проверяет клинику.', '#/clinic/join'],
    ['Заносит пациента после КЛКТ', 'Имя и телефон. Получает код — он печатается на карточку к флешке.', '#/clinic'],
    ['Пациент входит по коду', 'Код с карточки и свой телефон. Клиника и врач уже на месте.', '#/patient/login'],
    ['Отмечает, что беспокоит', 'Прямо на своём 3D-снимке или на карте зубов — и отправляет врачу.', '#/patient'],
    ['Врач отвечает', 'Видит отметки на своей копии снимка, ставит диагноз, предлагает приём.', '#/doctor'],
  ];
  return h('div', { class: 'hub' },
    h('section', { class: 'hub-hero' },
      h('div', { class: 'wrap' },
        h('h1', {}, 'Клиника и пациент — на одном снимке'),
        h('p', { class: 'lead' }, 'Пациент получает флешку со снимком, открывает свою челюсть и пишет врачу прямо по зубам. Врач отвечает, ставит диагноз, зовёт на приём. Сам снимок никуда не загружается: у врача своя копия, через Jawview идут только сообщения и отметки.'),
        h('div', { class: 'roles' },
          roleCard('clinic', 'Я клиника', 'Пациенты, коды для флешек, врачи'),
          roleCard('doctor', 'Я врач', 'Вопросы пациентов, диагнозы, приёмы'),
          roleCard('patient', 'Я пациент', 'Мой снимок, мои зубы, мой врач')))),
    h('section', { class: 'hub-steps' },
      h('div', { class: 'wrap' },
        h('h2', {}, 'Пройдите весь путь за пять минут'),
        h('ol', { class: 'path' }, steps.map(([t, d, href]) => h('li', {}, h('a', { href }, h('b', {}, t), h('span', {}, d))))),
        h('div', { class: 'tip' },
          h('p', {}, 'Откройте врача и пациента в двух окнах рядом — сообщения приходят сразу.'),
          h('button', { class: 'btn btn-ink', type: 'button', onclick: () => window.open('./platform.html#/doctor/demo-p-2', '_blank', 'noopener') }, 'Открыть окно врача')))));
}
function roleCard(r: Role, title: string, text: string) {
  return h('button', { class: `role role-${r}`, type: 'button', onclick: () => enter(r) }, h('b', {}, title), h('span', {}, text));
}
function enter(r: Role) {
  if (r !== 'patient' || !session.patientId) forgetPatient();
  if (r === 'patient') { session = session.patientId ? { ...session, role: r } : { role: r }; saveSession(); go(session.patientId ? '#/patient' : '#/patient/login'); return; }
  session = { ...session, role: r, clinicId: session.clinicId ?? 'demo-clinic' };
  if (r === 'doctor') session.doctorId = store.doctor(session.doctorId)?.clinicId === session.clinicId ? session.doctorId : store.doctorsOf(session.clinicId!)[0]?.id;
  saveSession();
  go(r === 'clinic' ? '#/clinic' : '#/doctor');
}

// ---------- Клиника ----------
function join() {
  const done = (e: Event) => {
    e.preventDefault();
    const v = (id: string) => ($(id) as HTMLInputElement).value;
    try {
      const c = store.registerClinic({ name: v('jName'), city: v('jCity'), address: v('jAddr'), phone: v('jPhone'), license: v('jLic'), doctor: v('jDoc'), spec: v('jSpec') });
      clearDrafts('jName', 'jCity', 'jAddr', 'jPhone', 'jLic', 'jDoc', 'jSpec');
      session = { role: 'clinic', clinicId: c.id };
      saveSession();
      go('#/clinic');
    } catch (err) { showErr('jErr', formErr(err)); }
  };
  return h('div', { class: 'paper' }, h('div', { class: 'wrap narrow' },
    h('a', { class: 'back', href: '#/' }, '← К началу'),
    h('h1', {}, 'Регистрация клиники'),
    h('p', { class: 'lead' }, 'После проверки клиника сможет заносить пациентов. Пациенты увидят название клиники и своего врача.'),
    h('form', { class: 'pform', onsubmit: done, novalidate: true },
      field('Название клиники *', input('jName', { required: true, maxlength: 80, autocomplete: 'organization' })),
      h('div', { class: 'pf-row' },
        field('Город', select('jCity', ['Бишкек', 'Ош', 'Джалал-Абад', 'Каракол', 'Токмок', 'Нарын', 'Талас', 'Баткен', 'Другой'].map((c) => [c, c] as [string, string]))),
        field('Телефон клиники *', input('jPhone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, placeholder: '0312 00 00 00', autocomplete: 'tel' }))),
      field('Адрес', input('jAddr', { maxlength: 120, autocomplete: 'street-address' })),
      field('Номер лицензии', input('jLic', { maxlength: 80 }), 'По нему Jawview проверяет клинику'),
      h('div', { class: 'pf-row' },
        field('Первый врач *', input('jDoc', { required: true, maxlength: 80, placeholder: 'Имя и фамилия' })),
        field('Специальность', input('jSpec', { maxlength: 80, placeholder: 'стоматолог-терапевт' }))),
      errBox('jErr'),
      h('button', { class: 'btn btn-sun btn-lg', type: 'submit' }, 'Отправить на проверку'))));
}

function clinicShell(tab: 'patients' | 'doctors', body: HTMLElement) {
  const c = store.clinic(session.clinicId)!;
  return h('div', { class: 'paper' }, h('div', { class: 'wrap' },
    h('header', { class: 'cab-h' },
      h('div', {}, h('p', { class: 'muted' }, `${c.city}${c.address ? `, ${c.address}` : ''}`), h('h1', {}, c.name)),
      h('span', { class: `chip ${c.status === 'active' ? 'chip-ok' : 'chip-review'}` }, c.status === 'active' ? 'Проверена' : 'На проверке')),
    c.status === 'review' ? h('div', { class: 'banner' },
      h('p', {}, 'Клиника на проверке: Jawview сверяет лицензию, обычно в течение дня. Пока нельзя заносить пациентов.'),
      h('button', { class: 'btn btn-ink', type: 'button', onclick: () => { store.approveClinic(c.id); render(); } }, 'Прототип: одобрить сразу')) : null,
    h('nav', { class: 'tabs', 'aria-label': 'Разделы клиники' },
      h('a', { href: '#/clinic', 'aria-current': tab === 'patients' ? 'page' : undefined }, 'Пациенты'),
      h('a', { href: '#/clinic/doctors', 'aria-current': tab === 'doctors' ? 'page' : undefined }, 'Врачи')),
    body));
}

function clinicPatients() {
  const c = store.clinic(session.clinicId)!;
  const docs = store.doctorsOf(c.id);
  const list = store.patientsOf(c.id);
  const add = (e: Event) => {
    e.preventDefault();
    const v = (id: string) => ($(id) as HTMLInputElement).value;
    try {
      const p = store.addPatient(c.id, { name: v('pName'), phone: v('pPhone'), doctorId: v('pDoc'), scanDate: v('pDate'), studyUid: v('pUid') });
      clearDrafts('pName', 'pPhone', 'pDoc', 'pDate', 'pUid');
      go(`#/clinic/p/${p.id}`);
    } catch (err) { showErr('pErr', formErr(err)); }
  };
  return clinicShell('patients', h('div', { class: 'cols' },
    h('section', { class: 'col-main' },
      list.length ? h('table', { class: 'ptable' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Пациент'), h('th', {}, 'Снимок'), h('th', {}, 'Врач'), h('th', {}, 'Статус'))),
        h('tbody', {}, list.map((p) => h('tr', {},
          h('td', {}, h('a', { href: `#/clinic/p/${p.id}` }, p.name), h('small', {}, maskPhone(p.phone))),
          h('td', {}, day(p.scanDate)),
          h('td', {}, store.doctor(p.doctorId)?.name ?? '—'),
          h('td', {}, stageChip(p))))))
        : h('p', { class: 'empty' }, 'Пациентов пока нет. Занесите первого — справа.')),
    h('aside', { class: 'col-side' },
      h('form', { class: 'pform card', onsubmit: add, novalidate: true },
        h('h2', {}, 'Новый пациент'),
        h('p', { class: 'muted' }, 'После КЛКТ: пациент получит код на карточке вместе с флешкой.'),
        field('Имя и фамилия *', input('pName', { required: true, maxlength: 80, autocomplete: 'off' })),
        field('Телефон *', input('pPhone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, placeholder: '0700 123 456', autocomplete: 'off' }), 'По нему пациент войдёт вместе с кодом'),
        field('Врач', select('pDoc', docs.map((d) => [d.id, d.name] as [string, string]))),
        field('Дата снимка', input('pDate', { type: 'date', value: new Date().toISOString().slice(0, 10) })),
        field('Номер исследования *', input('pUid', { required: true, maxlength: 128, spellcheck: false, autocomplete: 'off', placeholder: '1.2.840…' }), 'StudyInstanceUID из DICOM-файла: по нему отметки пациента лягут на вашу копию снимка. В настоящей версии Jawview прочитает его со снимка сам.'),
        h('button', { class: 'btn-link small', type: 'button', onclick: () => { drafts.set('pUid', DEMO_STUDY); const el = $('pUid') as HTMLInputElement | null; if (el) el.value = DEMO_STUDY; } }, 'Прототип: номер демо-снимка из просмотрщика'),
        errBox('pErr'),
        h('button', { class: 'btn btn-sun btn-lg', type: 'submit', disabled: c.status !== 'active' }, 'Занести и получить код')))));
}

function clinicDoctors() {
  const c = store.clinic(session.clinicId)!;
  const add = (e: Event) => {
    e.preventDefault();
    try {
      store.addDoctor(c.id, { name: ($('dName') as HTMLInputElement).value, spec: ($('dSpec') as HTMLInputElement).value });
      clearDrafts('dName', 'dSpec');
      render();
    } catch (err) { showErr('dErr', formErr(err)); }
  };
  return clinicShell('doctors', h('div', { class: 'cols' },
    h('section', { class: 'col-main' }, h('ul', { class: 'docs' }, store.doctorsOf(c.id).map((d) => {
      const pts = store.db.patients.filter((p) => p.doctorId === d.id);
      const waiting = pts.filter((p) => store.unread(p.id, 'doctor') > 0).length;
      return h('li', {}, avatar(d.name), h('div', {}, h('b', {}, d.name), h('span', {}, d.spec || '—')),
        h('span', { class: 'muted' }, `пациентов: ${pts.length}${waiting ? `, ждут ответа: ${waiting}` : ''}`));
    }))),
    h('aside', { class: 'col-side' }, h('form', { class: 'pform card', onsubmit: add, novalidate: true },
      h('h2', {}, 'Добавить врача'),
      field('Имя и фамилия *', input('dName', { required: true, maxlength: 80 })),
      field('Специальность', input('dSpec', { maxlength: 80 })),
      errBox('dErr'),
      h('button', { class: 'btn btn-ink', type: 'submit' }, 'Добавить')))));
}

function patientCard(id: string) {
  const p = store.patient(id);
  if (!p || p.clinicId !== session.clinicId) return notFound('#/clinic');
  const c = store.clinic(p.clinicId)!, d = store.doctor(p.doctorId)!;
  const url = `${location.origin}${location.pathname}`;
  return h('div', { class: 'paper' }, h('div', { class: 'wrap' },
    h('a', { class: 'back', href: '#/clinic' }, '← Все пациенты'),
    h('div', { class: 'cols' },
      h('section', { class: 'col-main' },
        h('header', { class: 'cab-h' }, h('div', {}, h('p', { class: 'muted' }, `${fmtPhone(p.phone)} · снимок ${day(p.scanDate)}`), h('h1', {}, p.name)), stageChip(p)),
        h('dl', { class: 'facts' },
          h('dt', {}, 'Врач'), h('dd', {}, `${d.name}${d.spec ? `, ${d.spec}` : ''}`),
          h('dt', {}, 'Вошёл в Jawview'), h('dd', {}, p.joinedAt ? when(p.joinedAt) : 'ещё нет'),
          h('dt', {}, 'Сообщений'), h('dd', {}, String(store.thread(p.id).length))),
        h('div', { class: 'acts' },
          h('button', { class: 'btn btn-ink', type: 'button', onclick: () => { session = { ...session, role: 'doctor', doctorId: p.doctorId }; saveSession(); go(`#/doctor/${p.id}`); } }, 'Открыть переписку как врач'),
          h('button', { class: 'btn btn-glass-l', type: 'button', onclick: () => print() }, 'Распечатать карточку'))),
      h('aside', { class: 'col-side' },
        // карточка, которую кладут вместе с флешкой
        h('article', { class: 'flash', 'aria-label': 'Карточка для пациента' },
          h('p', { class: 'flash-c' }, c.name),
          h('h2', {}, 'Ваш снимок и связь с врачом'),
          h('p', { class: 'flash-n' }, p.name),
          h('p', { class: 'flash-k' }, 'Код'),
          h('p', { class: 'code' }, p.code),
          h('ol', {},
            h('li', {}, 'Откройте снимок с флешки: файл «Открыть снимок — Jawview».'),
            h('li', {}, 'Нажмите «Написать врачу» или откройте ', h('span', { class: 'url' }, `${url}#/patient/login`), '.'),
            h('li', {}, 'Введите код и свой телефон.')),
          h('p', { class: 'flash-f' }, 'Снимок не загружается в интернет: врач смотрит свою копию.')),
        h('p', { class: 'muted small' }, 'Прототип: войти как этот пациент — ',
          h('button', { class: 'btn-link', type: 'button', onclick: () => { drafts.set('lCode', p.code); drafts.set('lPhone', fmtPhone(p.phone)); session = { role: 'patient' }; saveSession(); go('#/patient/login'); } }, 'подставить код и телефон'))))));
}

// ---------- Врач ----------
function doctorView(pid?: string) {
  const d = store.doctor(session.doctorId);
  if (!d) return notFound('#/');
  const pts = store.db.patients.filter((p) => p.doctorId === d.id)
    .sort((a, b) => (store.thread(b.id).at(-1)?.at ?? b.createdAt) - (store.thread(a.id).at(-1)?.at ?? a.createdAt));
  const cur = pts.find((p) => p.id === pid);
  if (cur && store.unread(cur.id, 'doctor')) store.markRead(cur.id, 'doctor');
  const others = store.doctorsOf(d.clinicId);
  return h('div', { class: 'paper' }, h('div', { class: 'wrap wide' },
    h('header', { class: 'cab-h' },
      h('div', {}, h('p', { class: 'muted' }, store.clinic(d.clinicId)?.name ?? ''), h('h1', {}, 'Кабинет врача')),
      others.length > 1 ? h('label', { class: 'who' }, h('span', {}, 'Вы:'), (() => {
        const s = h('select', { onchange: (e: Event) => { session = { ...session, doctorId: (e.target as HTMLSelectElement).value }; saveSession(); go('#/doctor'); } },
          others.map((o) => h('option', { value: o.id }, o.name)));
        s.value = d.id;
        return s;
      })()) : h('p', {}, d.name)),
    h('div', { class: `inbox${cur ? ' has-cur' : ''}` },
      h('nav', { class: 'plist', 'aria-label': 'Пациенты' }, pts.length ? pts.map((p) => {
        const last = store.thread(p.id).at(-1);
        const n = store.unread(p.id, 'doctor');
        return h('a', { href: `#/doctor/${p.id}`, class: p.id === pid ? 'on' : '', 'aria-current': p.id === pid ? 'true' : undefined },
          avatar(p.name),
          h('span', { class: 'pl-b' }, h('b', {}, p.name), h('small', {}, last ? preview(last) : STAGE[store.stage(p)])),
          n ? h('span', { class: 'badge', 'aria-label': `новых: ${n}` }, String(n)) : null);
      }) : h('p', { class: 'empty' }, 'Клиника ещё не назначила вам пациентов.')),
      cur ? doctorThread(cur) : h('section', { class: 'pane empty-pane' }, h('p', {}, 'Выберите пациента слева.')))));
}
function preview(m: Msg) {
  const who = m.from === 'doctor' ? 'Вы: ' : '';
  switch (m.kind) {
    case 'text': return who + (m.text.length > 60 ? `${m.text.slice(0, 60)}…` : m.text);
    case 'marks': return `${who}отметки на снимке: ${m.marks.length}`;
    case 'diagnosis': return `${who}диагноз — ${DX[m.dx].toLowerCase()}`;
    case 'visit': return `${who}приём ${dayTime(m.when)}`;
  }
}
let composeMode: 'text' | 'dx' | 'visit' = 'text';
const dxTeeth = new Set<number>();
let dxFor = '';
function doctorThread(p: Patient) {
  if (dxFor !== p.id) { dxTeeth.clear(); clearDrafts(...DOCTOR_FIELDS); composeMode = 'text'; dxFor = p.id; }
  const marks = [...store.thread(p.id)].reverse().find((m) => m.kind === 'marks');
  const sendText = (e: Event) => {
    e.preventDefault();
    const text = (drafts.get('dText') ?? '').trim();
    if (!text) return;
    try { store.send(p.id, 'doctor', { kind: 'text', text }); clearDrafts('dText'); render(); focusLater('dText'); } catch (err) { showErr('cErr', formErr(err)); }
  };
  const sendDx = (e: Event) => {
    e.preventDefault();
    try {
      store.send(p.id, 'doctor', { kind: 'diagnosis', teeth: [...dxTeeth], dx: (drafts.get('dxN') ?? 'caries') as Diagnosis, plan: drafts.get('dxPlan') ?? '', urgency: (drafts.get('dxU') ?? 'soon') as Urgency });
      clearDrafts('dxN', 'dxPlan', 'dxU'); dxTeeth.clear(); composeMode = 'text'; render();
    } catch (err) { showErr('cErr', formErr(err)); }
  };
  const sendVisit = (e: Event) => {
    e.preventDefault();
    const w = drafts.get('vWhen') ?? '';
    if (!w || Number.isNaN(Date.parse(w))) { showErr('cErr', 'Выберите дату и время.'); return; }
    try { store.send(p.id, 'doctor', { kind: 'visit', when: w, status: 'proposed' }); clearDrafts('vWhen'); composeMode = 'text'; render(); } catch (err) { showErr('cErr', formErr(err)); }
  };
  const modeBtn = (m: typeof composeMode, label: string) => h('button', { type: 'button', role: 'tab', 'data-k': `cm-${m}`, 'aria-selected': composeMode === m ? 'true' : 'false', onclick: () => { composeMode = m; render(); } }, label);
  if (!drafts.has('dxU')) drafts.set('dxU', 'soon');
  return h('section', { class: 'pane' },
    h('header', { class: 'pane-h' },
      h('a', { class: 'back only-narrow', href: '#/doctor' }, '← Пациенты'),
      h('div', {}, h('h2', {}, p.name), h('p', { class: 'muted' }, `${maskPhone(p.phone)} · снимок ${day(p.scanDate)}`)),
      h('a', { class: 'btn btn-ink', href: VIEWER, target: '_blank', rel: 'noopener' }, 'Открыть снимок')),
    marks?.kind === 'marks' ? h('div', { class: 'pane-marks' }, h('p', { class: 'card-k' }, `Последние отметки пациента · ${when(marks.at)}`),
      toothChart({ label: 'Отметки пациента', marks: new Map(marks.marks.map((k) => [k.fdi, k.status])) })) : null,
    thread(p, 'doctor'),
    h('div', { class: 'compose' },
      h('div', { class: 'ctabs', role: 'tablist' }, modeBtn('text', 'Сообщение'), modeBtn('dx', 'Диагноз'), modeBtn('visit', 'Позвать на приём')),
      composeMode === 'text' ? h('form', { class: 'crow', onsubmit: sendText },
        area('dText', { rows: 2, maxlength: 2000, placeholder: 'Ответ пациенту', 'aria-label': 'Ответ пациенту' }),
        h('button', { class: 'btn btn-sun', type: 'submit' }, 'Отправить'))
      : composeMode === 'dx' ? h('form', { class: 'cdx', onsubmit: sendDx },
        h('p', { class: 'muted' }, dxTeeth.size ? `Зубы: ${[...dxTeeth].sort((a, b) => a - b).join(', ')}` : 'Нажмите на зубы, к которым относится диагноз'),
        toothChart({ label: 'Зубы для диагноза', selected: dxTeeth, marks: marks?.kind === 'marks' ? new Map(marks.marks.map((k) => [k.fdi, k.status])) : undefined, onPick: (f) => { if (dxTeeth.has(f)) dxTeeth.delete(f); else dxTeeth.add(f); render(); } }),
        h('div', { class: 'pf-row' },
          field('Диагноз', select('dxN', DIAGNOSES.map((k) => [k, DX[k]] as [Diagnosis, string]))),
          field('Срочность', select('dxU', URGENCIES.map((k) => [k, URGENCY[k]] as [Urgency, string]), 'soon'))),
        field('План лечения', area('dxPlan', { rows: 3, maxlength: 1000, placeholder: 'Что делаем, сколько визитов, что до визита' })),
        h('button', { class: 'btn btn-sun', type: 'submit' }, 'Поставить диагноз'))
      : h('form', { class: 'crow', onsubmit: sendVisit },
        field('Дата и время', input('vWhen', { type: 'datetime-local', min: new Date().toISOString().slice(0, 16) })),
        h('button', { class: 'btn btn-sun', type: 'submit' }, 'Предложить')),
      errBox('cErr')));
}

// ---------- Пациент ----------
let smsCode = '', smsFor = '', smsTries = 0;
function login() {
  if (smsFor && store.patient(smsFor)) return smsStep();
  const submit = (e: Event) => {
    e.preventDefault();
    const r = store.checkLogin(drafts.get('lCode') ?? '', drafts.get('lPhone') ?? '');
    if (!r.ok) {
      showErr('lErr', r.reason === 'format' ? 'Код — 8 знаков с карточки (например JV-7K3M-Q9XA), телефон — номер Кыргызстана.'
        : r.reason === 'locked' ? `Слишком много попыток. Попробуйте через ${r.wait} с.` : 'Код или телефон не подходят. Проверьте карточку из клиники.');
      return;
    }
    // настоящий сервер отправил бы SMS; в прототипе показываем код на экране
    let sms;
    try { sms = store.requestSms(r.patient.id); } catch (err) { showErr('lErr', formErr(err)); return; }
    if (!sms.ok) { showErr('lErr', `Слишком много SMS-кодов. Попробуйте через ${Math.ceil(sms.wait / 60)} мин.`); return; }
    smsCode = String(crypto.getRandomValues(new Uint32Array(1))[0] % 9000 + 1000);
    smsFor = r.patient.id; smsTries = 0;
    render();
  };
  return h('div', { class: 'phone-page' }, h('div', { class: 'phone' },
    h('a', { class: 'back', href: '#/' }, '← К началу'),
    h('h1', {}, 'Вход к своему врачу'),
    h('p', { class: 'lead' }, 'Код — на карточке, которую клиника дала вместе с флешкой.'),
    h('form', { class: 'pform', onsubmit: submit, novalidate: true },
      field('Код с карточки', input('lCode', { required: true, maxlength: 20, autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: false, placeholder: 'JV-XXXX-XXXX' })),
      field('Ваш телефон', input('lPhone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'tel', placeholder: '0700 123 456' })),
      errBox('lErr'),
      h('button', { class: 'btn btn-sun btn-lg', type: 'submit' }, 'Получить SMS-код')),
    h('p', { class: 'muted small' }, 'Прототип: попробуйте код JV-7K3M-Q9XA и телефон 0700 000 001.')));
}
function smsStep() {
  const p = store.patient(smsFor)!;
  const submit = (e: Event) => {
    e.preventDefault();
    if ((drafts.get('lSms') ?? '').trim() !== smsCode) {
      smsTries++;
      if (smsTries >= 3) { smsFor = ''; smsCode = ''; clearDrafts('lSms'); render(); showErr('lErr', 'Код не подошёл три раза. Запросите новый.'); return; }
      showErr('sErr', 'Код не подходит.');
      return;
    }
    store.join(p.id);
    session = { role: 'patient', patientId: p.id, clinicId: p.clinicId };
    saveSession();
    smsFor = ''; smsCode = ''; clearDrafts('lSms', 'lCode', 'lPhone');
    go('#/patient');
  };
  return h('div', { class: 'phone-page' }, h('div', { class: 'phone' },
    h('h1', {}, 'Код из SMS'),
    h('p', { class: 'lead' }, `Отправили на ${maskPhone(p.phone)}.`),
    h('p', { class: 'sms', role: 'status' }, h('span', {}, 'Прототип: SMS не отправляется. Код — '), h('b', {}, smsCode)),
    h('form', { class: 'pform', onsubmit: submit, novalidate: true },
      field('Код', input('lSms', { required: true, inputmode: 'numeric', maxlength: 4, autocomplete: 'one-time-code', pattern: '[0-9]{4}' })),
      errBox('sErr'),
      h('button', { class: 'btn btn-sun btn-lg', type: 'submit' }, 'Войти')),
    h('button', { class: 'btn-link', type: 'button', onclick: () => { smsFor = ''; smsCode = ''; render(); } }, 'Изменить код или телефон')));
}

/** Черновик отметок пациента: что он ещё не отправил врачу */
const markDraft = new Map<number, Mark>();
let draftFor = '', pickFdi = 0;
function patientView() {
  const p = store.patient(session.patientId);
  if (!p) { session = { role: 'patient' }; saveSession(); go('#/patient/login'); return h('div'); }
  if (draftFor !== p.id) { markDraft.clear(); clearDrafts('ptText', 'ptNote'); draftFor = p.id; pickFdi = 0; }
  if (store.unread(p.id, 'patient')) store.markRead(p.id, 'patient');
  const c = store.clinic(p.clinicId)!, d = store.doctor(p.doctorId)!;
  let fromViewer: Mark[] = [];
  try { fromViewer = marksFromViewerNotes(localStorage.getItem(viewerNotesKey(p.studyUid))); } catch { /* хранилище недоступно */ }
  const sent = [...store.thread(p.id)].reverse().find((m) => m.from === 'patient' && m.kind === 'marks');
  const same = (a: Mark | undefined, b: Mark) => !!a && a.status === b.status && a.text === b.text && a.sym.join() === b.sym.join();
  const newFromViewer = fromViewer.filter((m) => !same(markDraft.get(m.fdi), m) && !(sent?.kind === 'marks' && same(sent.marks.find((x) => x.fdi === m.fdi), m)));
  const send = () => {
    try {
      store.send(p.id, 'patient', { kind: 'marks', marks: [...markDraft.values()].sort((a, b) => a.fdi - b.fdi) });
      const text = (drafts.get('ptNote') ?? '').trim();
      if (text) store.send(p.id, 'patient', { kind: 'text', text });
      markDraft.clear(); pickFdi = 0; clearDrafts('ptNote'); render();
    } catch (err) { showErr('mErr', formErr(err)); }
  };
  const sendText = (e: Event) => {
    e.preventDefault();
    const text = (drafts.get('ptText') ?? '').trim();
    if (!text) return;
    try { store.send(p.id, 'patient', { kind: 'text', text }); clearDrafts('ptText'); render(); focusLater('ptText'); } catch (err) { showErr('tErr', formErr(err)); }
  };
  return h('div', { class: 'phone-page' }, h('div', { class: 'phone' },
    h('header', { class: 'pt-h' },
      h('div', {}, h('p', { class: 'muted' }, c.name), h('h1', {}, `Здравствуйте, ${p.name.split(' ')[0]}`)),
      h('button', { class: 'btn-link', type: 'button', onclick: () => { forgetPatient(); session = { role: 'patient' }; saveSession(); go('#/patient/login'); } }, 'Выйти')),
    h('div', { class: 'doc' }, avatar(d.name), h('div', {}, h('b', {}, d.name), h('span', {}, d.spec ? `${d.spec}, ваш врач` : 'ваш врач'))),
    h('section', { class: 'scan' },
      h('h2', {}, 'Мой снимок'),
      h('p', {}, `КЛКТ от ${day(p.scanDate)}. Снимок у вас на флешке — откройте его, покрутите челюсть и отметьте зубы, которые беспокоят.`),
      h('a', { class: 'btn btn-sun btn-lg', href: VIEWER, target: '_blank', rel: 'noopener' }, 'Открыть снимок'),
      h('p', { class: 'pt-privacy' }, 'Снимок не загружается в интернет. Врач смотрит свою копию в клинике, вы отправляете только отметки и сообщения.')),
    h('section', { class: 'tell' },
      h('h2', {}, 'Что беспокоит'),
      newFromViewer.length ? h('div', { class: 'import' },
        h('p', {}, `На вашем снимке (КЛКТ от ${day(p.scanDate)}) есть новые отметки: ${newFromViewer.length}.`),
        h('button', { class: 'btn btn-ink', type: 'button', onclick: () => { newFromViewer.forEach((m) => markDraft.set(m.fdi, m)); render(); } }, 'Взять отметки со снимка')) : null,
      h('p', { class: 'muted' }, 'Или нажмите на зуб здесь:'),
      toothChart({ label: 'Ваши зубы', marks: new Map([...markDraft.values()].map((m) => [m.fdi, m.status])), selected: pickFdi ? new Set([pickFdi]) : undefined, onPick: (f) => { pickFdi = pickFdi === f ? 0 : f; render(); } }),
      pickFdi ? markEditor(pickFdi) : null,
      markDraft.size ? h('div', { class: 'draft' },
        marksList([...markDraft.values()].sort((a, b) => a.fdi - b.fdi)),
        field('Добавить к отметкам', area('ptNote', { rows: 2, maxlength: 2000, placeholder: 'Например: болит третий день, ночью сильнее' })),
        errBox('mErr'),
        h('button', { class: 'btn btn-sun btn-lg', type: 'button', onclick: send }, `Отправить врачу (${markDraft.size})`)) : null),
    h('section', { class: 'talk' },
      h('h2', {}, 'Переписка с врачом'),
      thread(p, 'patient'),
      h('form', { class: 'crow', onsubmit: sendText },
        area('ptText', { rows: 2, maxlength: 2000, placeholder: 'Вопрос врачу', 'aria-label': 'Вопрос врачу' }),
        h('button', { class: 'btn btn-sun', type: 'submit' }, 'Отправить')),
      errBox('tErr'))));
}
function markEditor(fdi: number) {
  const cur = markDraft.get(fdi) ?? { fdi, status: 'pain' as MarkStatus, sym: [] as Symptom[], text: '' };
  const put = (m: Mark) => { markDraft.set(fdi, m); render(); };
  return h('div', { class: 'medit', role: 'group', 'aria-label': `Зуб ${fdi}` },
    h('p', { class: 'medit-t' }, toothName(fdi)),
    h('div', { class: 'chips' }, MARK_STATUSES.filter((s) => s !== 'note').map((s) =>
      h('button', { type: 'button', 'data-k': `ms-${s}`, class: `chipb st-${s}`, 'aria-pressed': markDraft.get(fdi)?.status === s ? 'true' : 'false', onclick: () => put({ ...cur, status: s }) }, STATUS[s]))),
    markDraft.has(fdi) && cur.status === 'pain' ? h('div', { class: 'chips' }, h('span', { class: 'muted' }, 'Когда:'), SYMPTOMS.map((s) =>
      h('button', { type: 'button', 'data-k': `sy-${s}`, class: 'chipb', 'aria-pressed': cur.sym.includes(s) ? 'true' : 'false', onclick: () => put({ ...cur, sym: cur.sym.includes(s) ? cur.sym.filter((x) => x !== s) : [...cur.sym, s] }) }, SYMPTOM[s]))) : null,
    markDraft.has(fdi) ? h('button', { class: 'btn-link', type: 'button', onclick: () => { markDraft.delete(fdi); pickFdi = 0; render(); } }, 'Убрать отметку') : null);
}

function notFound(back: string) {
  return h('div', { class: 'paper' }, h('div', { class: 'wrap narrow' }, h('h1', {}, 'Не найдено'), h('a', { class: 'btn btn-ink', href: back }, 'Назад')));
}

// ---------- Отрисовка ----------
function focusLater(id: string) { requestAnimationFrame(() => $(id)?.focus()); }
function render() {
  const r = route();
  // доступ по ролям: кабинет клиники — только клинике, переписка — только её врачу
  if ((r.v === 'clinic' || r.v === 'card') && !store.clinic(session.clinicId)) { session = { role: 'clinic', clinicId: 'demo-clinic' }; saveSession(); }
  if ((r.v === 'clinic' || r.v === 'card') && session.role !== 'clinic') { session = { ...session, role: 'clinic' }; saveSession(); }
  if (r.v === 'doctor') {
    // ссылка на переписку («Открыть окно врача») — входим врачом этого пациента
    const p = r.id ? store.patient(r.id) : undefined;
    const clinicId = p?.clinicId ?? (store.clinic(session.clinicId) ? session.clinicId! : 'demo-clinic');
    let doctorId = p?.doctorId ?? session.doctorId;
    if (store.doctor(doctorId)?.clinicId !== clinicId) doctorId = store.doctorsOf(clinicId)[0]?.id;
    if (session.role !== 'doctor' || session.doctorId !== doctorId || session.clinicId !== clinicId) { session = { ...session, role: 'doctor', clinicId, doctorId }; saveSession(); }
  }
  if (r.v === 'patient' && (session.role !== 'patient' || !session.patientId)) { go('#/patient/login'); return; }

  const active = document.activeElement as HTMLInputElement | null;
  const keep = active?.id ? { id: active.id, s: active.selectionStart, e: active.selectionEnd } : null;
  const keepK = !keep ? active?.getAttribute?.('data-k') : null;
  const view = r.v === 'hub' ? hub() : r.v === 'join' ? join() : r.v === 'clinic' ? (r.tab === 'doctors' ? clinicDoctors() : clinicPatients())
    : r.v === 'card' ? patientCard(r.id) : r.v === 'doctor' ? doctorView(r.id) : r.v === 'login' ? login() : patientView();
  app.replaceChildren(view);
  renderNav(r);
  // переписка — к последнему сообщению
  app.querySelectorAll('.thread').forEach((t) => { t.scrollTop = t.scrollHeight; });
  if (keepK) (app.querySelector(`[data-k="${CSS.escape(keepK)}"]`) as HTMLElement | SVGElement | null)?.focus({ preventScroll: true });
  if (keep) {
    const el = $(keep.id) as HTMLInputElement | null;
    if (el) { el.focus({ preventScroll: true }); try { if (keep.s !== null) el.setSelectionRange(keep.s, keep.e); } catch { /* type=date и т. п. */ } }
  }
  document.title = `${TITLES[r.v]} — Jawview, прототип`;
}
const TITLES: Record<Route['v'], string> = { hub: 'Клиника и пациент', join: 'Регистрация клиники', clinic: 'Кабинет клиники', card: 'Пациент', doctor: 'Кабинет врача', login: 'Вход пациента', patient: 'Мой снимок' };

function renderNav(r: Route) {
  const nav = $('roleNav')!;
  const cur = r.v === 'hub' ? '' : r.v === 'doctor' ? 'doctor' : r.v === 'login' || r.v === 'patient' ? 'patient' : 'clinic';
  const unread = (who: 'doctor' | 'patient') => {
    if (who === 'doctor') { const d = session.doctorId ?? store.doctorsOf(session.clinicId ?? 'demo-clinic')[0]?.id; return store.db.patients.filter((p) => p.doctorId === d).reduce((s, p) => s + store.unread(p.id, 'doctor'), 0); }
    return session.patientId ? store.unread(session.patientId, 'patient') : 0;
  };
  nav.replaceChildren(...(['clinic', 'doctor', 'patient'] as Role[]).map((role) => {
    const n = role === 'clinic' ? 0 : unread(role);
    return h('button', { type: 'button', 'aria-current': cur === role ? 'page' : undefined, onclick: () => enter(role) },
      { clinic: 'Клиника', doctor: 'Врач', patient: 'Пациент' }[role], n && cur !== role ? h('span', { class: 'badge', 'aria-label': `новых: ${n}` }, String(n)) : null);
  }));
}

$('resetDemo')!.addEventListener('click', () => {
  try { store.reset(); } catch { /* переполнено: removeItem ниже освободит место, база перечитается */ }
  try { localStorage.removeItem(viewerNotesKey(DEMO_STUDY)); } catch { /* ignore */ }
  drafts.clear(); dxTeeth.clear(); forgetPatient();
  try { if (!localStorage.getItem(DB_KEY)) store.reset(); } catch { /* ignore */ }
  session = { role: 'clinic' }; saveSession();
  go('#/');
});
addEventListener('hashchange', () => { if (route().v !== 'login' && smsFor) { smsFor = ''; smsCode = ''; smsTries = 0; clearDrafts('lSms'); } render(); });
// другое окно (пациент / врач) что-то изменило — перерисовываем, черновики и фокус сохраняются
addEventListener('storage', (e) => {
  if (e.key === DB_KEY || e.key === null) { store.reload(); render(); }
  else if (e.key?.startsWith('tish:notes:') && route().v === 'patient') render();
});
// вернулись из просмотрщика с новыми отметками
addEventListener('focus', () => { if (route().v === 'patient') render(); });
render();
