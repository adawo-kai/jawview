// Пациент в приложении клиники: карточка (данные, код для флешки, приёмы), переписка с
// лечащим врачом и окна: новый пациент, изменить, карточка с кодом.
// Права проверяет «сервер»: администратор видит карточку, но не переписку и не отметки.
import { t } from '../shared/i18n';
import { $, day, h, weekdayShort, when } from '../platform/dom';
import { icon } from '../platform/icons';
import { dx as dxName, specOf, urgency, visitStatus } from '../platform/labels';
import {
  DEMO_STUDY, DIAGNOSES, URGENCIES, fmtPhone, localDate, type Actor, type Appt, type Diagnosis, type Mark, type MarkStatus, type Patient, type Urgency,
} from '../platform/store';
import { miniJaw, toothChart } from '../platform/teeth';
import { afterCard, dxCard, marksList, threadView, visitCard, type VisitMsg } from '../platform/thread';
import {
  L, area, avatar, clearDrafts, clearErr, confirmDialog, copy, draft, drafts, empty, errBox, errText, field, input, openDialog, select, showErr, toast,
} from '../platform/ui';
import { ctx, iconBtn, lockNote, pageHead, stageChip, store } from './ctx';

const focusSoon = (id: string) => requestAnimationFrame(() => $(id)?.focus());
/** Значение поля: из страницы, а если его там нет — из черновика */
const val = (id: string) => ($(id) as HTMLInputElement | HTMLSelectElement | null)?.value ?? draft(id);
/** Демо-снимок открывается в просмотрщике сам; настоящий — с диска клиники */
export const viewerUrl = (p: Patient) => (p.studyUid === DEMO_STUDY ? '../viewer.html?demo=2' : '../viewer.html');
const accountUrl = () => new URL('../account.html', location.href).href;

// ---------- Направление к коллеге ----------
/** Направить пациента к другому врачу клиники: второе лечение со своей перепиской, снимок тот же */
export function referDialog(a: Actor, pid: string) {
  const p = store.patient(a, pid);
  const taken = new Set(store.line(a, pid).map((x) => x.doctor?.id));
  const docs = store.doctors(a).filter((d) => !taken.has(d.id));
  openDialog({
    title: t('st.ref.title', { n: L(p.name) }),
    body: (close) => {
      const cancel = h('button', { type: 'button', class: 'btn btn-quiet', onclick: close }, t('pl.cancel'));
      if (!docs.length) return [h('p', { class: 'dlg-text' }, t('st.ref.none')), h('div', { class: 'dlg-acts' }, cancel)];
      const sel = select('rf-doc', docs.map((d): [string, string] => [d.id, [L(d.name), specOf(d)].filter(Boolean).join(', ')]));
      const ok = () => {
        clearErr('rf-err');
        try {
          store.refer(a, pid, sel.value);
          const d = docs.find((x) => x.id === sel.value);
          close();
          toast(t('st.ref.done', { d: L(d?.name ?? '') }), { kind: 'ok' });
          ctx.render();
        } catch (e) { showErr('rf-err', errText(e)); }
      };
      return [
        h('p', { class: 'dlg-text' }, t('st.ref.text')),
        field(t('st.ref.to'), sel),
        h('p', { class: 'note' }, icon('lock'), t('st.ref.privacy')),
        errBox('rf-err'),
        h('div', { class: 'dlg-acts' }, cancel, h('button', { type: 'button', class: 'btn btn-primary', 'data-k': 'rf-ok', onclick: ok }, icon('refer'), t('st.ref.ok'))),
      ];
    },
    onClose: () => clearErr('rf-err'),
  });
}
/** Другие лечения этого человека в клинике: «Ещё лечит: Нурия Абдыкадырова, хирург» */
function otherCare(a: Actor, pid: string, canOpen: boolean) {
  const others = store.line(a, pid).filter((x) => x.id !== pid && x.doctor);
  if (!others.length) return null;
  return h('p', { class: 'care' }, icon('refer'), h('span', {}, t('st.ref.also'), ' ',
    others.map((x, i) => {
      const label = [L(x.doctor!.name), specOf(x.doctor!)].filter(Boolean).join(', ');
      return [i ? '; ' : '', canOpen ? h('a', { href: `#/p/${x.id}` }, label) : label];
    })));
}

// ---------- Карточка пациента ----------
export function patientView(a: Actor, pid: string) {
  const { s } = store.staffMe(a);
  let p: Patient;
  try { p = store.patient(a, pid); } catch { return notFound(); }
  const now = Date.now();
  const st = store.stage(a, pid);
  const chat = store.canChat(a, pid);
  const doc = store.person(a, p.doctorId);
  const appts = store.appointments(a, { patientId: pid }).reverse();
  const marks = chat ? store.latest(a, pid, 'marks') : undefined;
  const dxm = chat ? store.latest(a, pid, 'diagnosis') : undefined;
  const kv = (k: string, v: Node | string) => h('div', { class: 'kv' }, h('dt', {}, k), h('dd', {}, v));
  return h('div', { class: 'page pc' },
    h('a', { class: 'back', href: '#/patients' }, icon('back'), t('st.p.back')),
    h('header', { class: 'pc-h' },
      avatar(p.name, 'xl'),
      h('div', { class: 'pc-ht' },
        h('h1', { tabindex: -1 }, L(p.name)),
        h('div', { class: 'pc-meta' }, stageChip(st.stage, st.waitSince, now), h('span', {}, doc ? t('st.p.doctor', { d: L(doc.name) }) : '')),
        otherCare(a, pid, s.admin)),
      h('div', { class: 'pc-acts' },
        chat ? h('a', { class: 'btn btn-primary', href: `#/inbox/${p.id}` }, icon('chat'), t('st.p.chat')) : null,
        chat || s.admin ? h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'p-refer', onclick: () => referDialog(a, p.id) }, icon('refer'), t('st.ref.btn')) : null,
        h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'p-card', onclick: () => cardDialog(a, p.id) }, icon('key'), t('st.p.card')),
        h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'p-edit', onclick: () => editDialog(a, p.id) }, icon('edit'), t('st.p.edit')))),
    h('div', { class: 'pc-grid' },
      h('div', { class: 'pc-main' },
        chat
          ? [
            h('section', { class: 'blk' }, h('h2', {}, t('st.p.marks')),
              marks ? h('div', { class: 'card' },
                toothChart({ label: t('pl.marksOf'), marks: new Map(marks.marks.map((m) => [m.fdi, m.status])) }),
                marksList(marks.marks),
                h('p', { class: 'muted small' }, t('st.p.marksAt', { d: when(marks.at, now) })))
                : empty(t('st.p.noMarks'), t('st.p.noMarksText'))),
            h('section', { class: 'blk' }, h('h2', {}, t('st.p.dx')),
              dxm ? dxCard(dxm) : empty(t('st.p.noDx'), undefined, h('a', { class: 'btn btn-quiet', href: `#/inbox/${p.id}` }, icon('shield'), t('st.p.giveDx')))),
          ]
          : h('section', { class: 'blk' }, h('div', { class: 'card privacy-card' },
            icon('lock'),
            h('div', {},
              h('h2', {}, t('st.p.private')),
              h('p', {}, t('st.p.privateText', { d: L(doc?.name ?? '—') })),
              s.admin ? h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => editDialog(a, p.id, true) }, icon('swap'), t('st.p.reassign')) : null))),
        h('section', { class: 'blk' }, h('h2', {}, t('st.p.visits')),
          appts.length ? h('ul', { class: 'appts card' }, appts.map((x) => apptLine(x, now))) : empty(t('st.p.noVisits'), chat ? t('st.p.noVisitsText') : undefined))),
      h('aside', { class: 'pc-side' },
        h('dl', { class: 'card kvs' },
          kv(t('st.f.pphone'), h('a', { href: `tel:${p.phone}` }, fmtPhone(p.phone))),
          kv(t('st.f.doctor'), doc ? L(doc.name) : '—'),
          kv(t('st.f.date'), p.studyUid ? day(p.scanDate) : t('st.p.noScan')),
          kv(t('st.p.joinedL'), p.joinedAt ? when(p.joinedAt, now) : t('st.p.notJoined')),
          kv(t('st.p.addedL'), day(localDate(p.createdAt))),
          p.studyUid ? kv(t('st.f.uid'), h('span', { class: 'mono small wrap' }, p.studyUid)) : null),
        chat && p.studyUid ? h('a', { class: 'btn btn-quiet wide', href: viewerUrl(p), target: '_blank', rel: 'noopener' }, icon('scan'), t('st.p.openScan')) : null,
        h('p', { class: 'muted small' }, t('st.p.scanNote')))));
}
function apptLine(x: Appt, now: number) {
  return h('li', { class: `appt vs-${x.status}${x.at < now ? ' past' : ''}` },
    h('span', { class: 'appt-d' }, day(localDate(x.at))), h('b', { class: 'appt-t' }, new Date(x.at).toTimeString().slice(0, 5)),
    h('span', { class: `vs vs-${x.status}` }, visitStatus(x.status)),
    x.note ? h('q', { class: 'appt-n' }, x.note) : null);
}
function notFound() {
  return h('div', { class: 'page' }, pageHead(t('st.p.notFound')), h('p', {}, t('st.p.notFoundText')), h('a', { class: 'btn btn-quiet', href: '#/patients' }, icon('back'), t('st.p.back')));
}

// ---------- Карточка к флешке: код и как войти ----------
function flashCard(clinic: string, name: string, code: string) {
  return h('article', { class: 'flash', 'aria-label': t('st.card.label') },
    h('div', { class: 'flash-top' },
      h('span', { class: 'wordmark', 'aria-hidden': 'true' }, 'Ja', h('b', {}, 'w'), 'iew'),
      h('span', { class: 'flash-c' }, L(clinic))),
    h('p', { class: 'flash-h' }, t('st.card.head')),
    h('p', { class: 'flash-n' }, L(name)),
    h('p', { class: 'flash-k' }, t('st.card.code')),
    h('p', { class: 'flash-code mono' }, code),
    h('ol', { class: 'flash-steps' },
      h('li', {}, t('st.card.s1')),
      h('li', {}, t('st.card.s2'), ' ', h('b', { class: 'url' }, accountUrl())),
      h('li', {}, t('st.card.s3'))),
    h('p', { class: 'flash-f' }, t('st.card.f')));
}
/** Напечатать только карточку: она кладётся в конверт вместе с флешкой */
function printCard(card: HTMLElement) {
  const holder = h('div', { id: 'print' }, card.cloneNode(true));
  document.body.append(holder);
  const done = () => { holder.remove(); removeEventListener('afterprint', done); };
  addEventListener('afterprint', done);
  print();
  setTimeout(done, 60_000);
}
export function cardDialog(a: Actor, pid: string, fresh = false) {
  const { c } = store.staffMe(a);
  const p = store.patient(a, pid);
  openDialog({
    title: t(fresh ? 'st.card.newTitle' : 'st.card.title'), wide: true, cls: 'dlg-card',
    body: (close) => {
      const card = flashCard(c.name, p.name, p.code);
      // ссылка с кодом: одна она не открывает кабинет — нужен номер с карточки и код из SMS
      const invite = `${accountUrl()}#/join/${p.code}`;
      return [
        fresh ? h('p', { class: 'dlg-ok' }, icon('check'), t('st.card.added', { n: L(p.name) })) : null,
        h('section', { class: 'invite' },
          h('h3', {}, t('st.card.inviteT')),
          h('p', {}, t(c.wa ? 'st.card.inviteWa' : 'st.card.invite')),
          h('div', { class: 'invite-r' },
            h('p', { class: 'url-box mono' }, invite),
            h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'copy-invite', onclick: () => copy(invite) }, icon('copy'), t('st.card.copy')))),
        h('p', { class: 'dlg-text' }, t('st.card.text')),
        card,
        h('div', { class: 'dlg-acts' },
          h('button', { class: 'btn btn-text', type: 'button', onclick: () => { close(); reissue(a, pid); } }, icon('key'), t('st.card.reissue')),
          h('button', { class: 'btn btn-primary', type: 'button', 'data-k': 'print', onclick: () => printCard(card) }, icon('print'), t('st.card.print'))),
      ];
    },
  });
}
function reissue(a: Actor, pid: string) {
  confirmDialog({
    title: t('st.reissue.title'), text: t('st.reissue.text'), ok: t('st.reissue.ok'), danger: true,
    onOk: () => {
      try { store.reissueCode(a, pid); toast(t('st.reissue.done'), { kind: 'ok' }); ctx.render(); cardDialog(a, pid); } catch (e) { toast(errText(e), { kind: 'err' }); }
    },
  });
}

// ---------- Новый пациент и изменить ----------
/** Прототип: номер исследования, как в DICOM (OID из случайного UUID) — у каждого свой */
function demoUid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return `2.25.${b.reduce((n, x) => n * 256n + BigInt(x), 0n).toString()}`;
}
export function newPatientDialog(a: Actor) {
  const { s, c } = store.staffMe(a);
  if (c.status !== 'active') { toast(t('pl.err.clinic'), { kind: 'err' }); return; }
  const docs = store.doctors(a);
  const today = localDate(Date.now());
  openDialog({
    title: t('st.new.title'),
    body: (close) => {
      if (s.admin && !docs.length) {
        // пациента ведёт врач: без врачей в команде заносить некого и не к кому
        return [
          h('p', { class: 'dlg-text' }, t('st.new.noDocs')),
          h('div', { class: 'dlg-acts' },
            h('button', { type: 'button', class: 'btn btn-quiet', onclick: close }, t('pl.cancel')),
            h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { close(); location.hash = '#/team'; } }, icon('team'), t('st.new.toTeam'))),
        ];
      }
      const save = (e: Event) => {
        e.preventDefault();
        clearErr('n-err');
        const v = (id: string) => ($(id) as HTMLInputElement | null)?.value ?? '';
        try {
          const p = store.addPatient(a, { name: v('n-name'), phone: v('n-phone'), doctorId: s.admin ? v('n-doc') : s.id, scanDate: v('n-date'), studyUid: v('n-uid') });
          clearDrafts('n-name', 'n-phone', 'n-date', 'n-doc', 'n-uid');
          close();
          ctx.render();
          cardDialog(a, p.id, true);
        } catch (err) { showErr('n-err', errText(err)); }
      };
      const uid = input('n-uid', { maxlength: 128, spellcheck: false, autocomplete: 'off', placeholder: '1.2.840.…', class: 'mono' });
      return h('form', { class: 'form', onsubmit: save, novalidate: true },
        h('p', { class: 'dlg-text' }, t('st.new.lead')),
        field(t('st.f.pname'), input('n-name', { required: true, maxlength: 80, autocomplete: 'off' })),
        h('div', { class: 'row2' },
          field(t('st.f.pphone'), input('n-phone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'off', placeholder: '0700 123 456' }), t('st.f.pphoneH')),
          field(t('st.f.date'), input('n-date', { type: 'date', max: today }, today))),
        s.admin && docs.length
          ? field(t('st.f.doctor'), select('n-doc', docs.map((d) => [d.id, `${L(d.name)}${d.spec ? `, ${L(d.spec)}` : ''}`] as [string, string]), s.doctor ? s.id : undefined))
          : h('p', { class: 'muted small' }, icon('user'), ' ', t('st.new.self')),
        field(t('st.f.uid'), uid, t('st.f.uidH'),
          h('button', { type: 'button', class: 'btn btn-text btn-sm', onclick: () => { uid.value = demoUid(); drafts.set('n-uid', uid.value); } }, t('st.new.demoUid'))),
        errBox('n-err'),
        h('div', { class: 'dlg-acts' },
          h('button', { type: 'button', class: 'btn btn-quiet', onclick: close }, t('pl.cancel')),
          h('button', { type: 'submit', class: 'btn btn-primary' }, t('st.new.submit'))));
    },
    onClose: () => clearErr('n-err'),
  });
}
export function editDialog(a: Actor, pid: string, focusDoctor = false) {
  const { s } = store.staffMe(a);
  const p = store.patient(a, pid);
  const docs = store.doctors(a);
  openDialog({
    title: t('st.edit.title', { n: L(p.name) }),
    body: (close) => {
      const name = h('input', { id: 'e-name', required: true, maxlength: 80, autocomplete: 'off' }); name.value = p.name;
      const phone = h('input', { id: 'e-phone', type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'off' }); phone.value = fmtPhone(p.phone);
      const date = h('input', { id: 'e-date', type: 'date', max: localDate(Date.now()) }); date.value = p.scanDate;
      const doctor = s.admin ? h('select', { id: 'e-doc' }, docs.map((d) => h('option', { value: d.id }, `${L(d.name)}${d.spec ? `, ${L(d.spec)}` : ''}`))) : null;
      if (doctor) doctor.value = p.doctorId;
      const save = (e: Event) => {
        e.preventDefault();
        clearErr('e-err');
        try {
          const to = doctor && doctor.value !== p.doctorId ? docs.find((d) => d.id === doctor.value) : undefined;
          store.updatePatient(a, pid, { name: name.value, phone: phone.value, scanDate: date.value, doctorId: doctor?.value });
          close();
          toast(to ? t('st.edit.moved', { d: L(to.name) }) : t('st.edit.saved'), { kind: 'ok' });
          ctx.render();
        } catch (err) { showErr('e-err', errText(err)); }
      };
      return h('form', { class: 'form', onsubmit: save, novalidate: true },
        field(t('st.f.pname'), name),
        h('div', { class: 'row2' }, field(t('st.f.pphone'), phone, t('st.f.pphoneH')), field(t('st.f.date'), date)),
        doctor ? field(t('st.f.doctor'), doctor, t('st.edit.docH')) : null,
        errBox('e-err'),
        h('div', { class: 'dlg-acts' },
          h('button', { type: 'button', class: 'btn btn-quiet', onclick: close }, t('pl.cancel')),
          h('button', { type: 'submit', class: 'btn btn-primary' }, t('st.save'))));
    },
    onClose: () => clearErr('e-err'),
  });
  if (focusDoctor) $('e-doc')?.focus();
}

// ---------- Переписка ----------
interface Compose { pid: string; mode: 'text' | 'dx' | 'visit' | 'after'; teeth: Set<number>; replaces?: string }
let comp: Compose = { pid: '', mode: 'text', teeth: new Set() };
/** Черта «Новые» стоит, пока врач в этой переписке */
let since: { pid: string; at: number } | null = null;
export const leaveConversation = () => { since = null; };
/** Открыли переписку: запомнить, что было прочитано до этого, — раньше, чем она отметится прочитанной */
export function enterConversation(a: Actor, pid: string) { if (!since || since.pid !== pid) since = { pid, at: store.readSince(a, pid) }; }
/** Выход: забыть, кому что писали */
export function resetCompose() { comp = { pid: '', mode: 'text', teeth: new Set() }; since = null; }

const isVisit = (m: { kind: string }): m is VisitMsg => m.kind === 'visit';
function upcoming(a: Actor, pid: string, now: number) {
  return store.thread(a, pid).filter(isVisit)
    .filter((m) => (m.status === 'proposed' || m.status === 'confirmed') && Date.parse(m.when) > now)
    .sort((x, y) => Date.parse(x.when) - Date.parse(y.when))[0];
}
function cancelVisit(a: Actor, m: VisitMsg) {
  confirmDialog({
    title: t('st.visit.cancelTitle'), text: t('st.visit.cancelText'), ok: t('st.visit.cancelOk'), danger: true,
    onOk: () => { try { store.cancelVisit(a, m.id); toast(t('st.visit.cancelled'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); } ctx.render(); },
  });
}
const moveVisit = (m: VisitMsg) => { comp.mode = 'visit'; comp.replaces = m.id; ctx.render(); focusSoon('cv-when'); };

/** Сводка о пациенте рядом с перепиской: что беспокоит, заключение, приём */
function summary(a: Actor, p: Patient, now: number) {
  const marks = store.latest(a, p.id, 'marks');
  const dxm = store.latest(a, p.id, 'diagnosis');
  const after = store.latest(a, p.id, 'aftercare');
  const next = upcoming(a, p.id, now);
  return [
    h('section', { class: 'sum' }, h('h3', {}, t('st.p.marks')),
      marks ? [toothChart({ label: t('pl.marksOf'), marks: new Map(marks.marks.map((m) => [m.fdi, m.status])) }), marksList(marks.marks),
        h('p', { class: 'muted small' }, t('st.p.marksAt', { d: when(marks.at, now) }))]
        : h('p', { class: 'muted' }, t('st.p.noMarks'))),
    h('section', { class: 'sum' }, h('h3', {}, t('st.p.dx')), dxm ? dxCard(dxm) : h('p', { class: 'muted' }, t('st.p.noDx'))),
    after ? h('section', { class: 'sum' }, h('h3', {}, t('st.p.after')), afterCard(after, { title: t('st.p.afterAt', { d: when(after.at, now) }) })) : null,
    h('section', { class: 'sum' }, h('h3', {}, t('st.conv.next')),
      next ? visitCard(next, { me: 'doctor', now, actions: { reschedule: moveVisit, cancel: (m) => cancelVisit(a, m) } }) : h('p', { class: 'muted' }, t('st.conv.noNext'))),
  ];
}

export function conversation(a: Actor, pid: string) {
  const { s } = store.staffMe(a);
  const p = store.patient(a, pid);
  if (!store.canChat(a, pid)) {
    const doc = store.person(a, p.doctorId);
    return h('section', { class: 'conv conv-empty' }, lockNote(t('st.p.privateText', { d: L(doc?.name ?? '—') })));
  }
  if (comp.pid !== pid) comp = { pid, mode: 'text', teeth: new Set() };
  if (!since || since.pid !== pid) since = { pid, at: store.readSince(a, pid) };
  const now = Date.now();
  const st = store.stage(a, pid);
  const th = store.thread(a, pid);
  return h('section', { class: 'conv', 'aria-label': t('st.conv.label', { n: L(p.name) }) },
    h('header', { class: 'conv-h' },
      h('a', { class: 'icon-btn only-narrow', href: '#/inbox', 'aria-label': t('st.inbox.back') }, icon('back')),
      avatar(p.name),
      h('div', { class: 'conv-ht' },
        h('h2', {}, h('a', { href: `#/p/${p.id}` }, L(p.name))),
        h('p', {}, stageChip(st.stage, st.waitSince, now), h('span', { class: 'muted conv-scan' }, p.studyUid ? t('st.p.scan', { d: day(p.scanDate) }) : t('st.p.noScan'))),
        otherCare(a, pid, s.admin)),
      h('div', { class: 'conv-acts' },
        h('button', { type: 'button', class: 'btn btn-quiet btn-sm only-mid', 'data-k': 'sum', 'aria-label': t('st.conv.summary'), onclick: () => openDialog({ title: L(p.name), wide: true, body: () => summary(a, p, Date.now()) }) }, icon('tooth'), h('span', { class: 'lbl' }, t('st.conv.summary'))),
        p.studyUid ? h('a', { class: 'btn btn-quiet btn-sm', href: viewerUrl(p), target: '_blank', rel: 'noopener', 'aria-label': t('st.p.openScan') }, icon('scan'), h('span', { class: 'lbl' }, t('st.p.openScan'))) : null,
        iconBtn('refer', t('st.ref.btn'), () => referDialog(a, pid), 'c-refer'),
        iconBtn('key', t('st.p.card'), () => cardDialog(a, pid), 'c-card'))),
    h('div', { class: 'conv-body' },
      h('div', { class: 'conv-main' },
        h('div', { class: 'conv-thread', 'data-scroll': `th-${pid}`, 'data-stick': '', tabindex: 0, 'aria-label': t('pl.threadLabel') },
          th.length ? threadView({
            store, actor: a, pid, me: 'doctor', patientName: p.name, selfId: s.id, readSince: since.at, now,
            visit: { reschedule: moveVisit, cancel: (m) => cancelVisit(a, m) },
          }) : empty(t('st.conv.empty'), t('st.conv.emptyText'))),
        composer(a, p, now)),
      h('aside', { class: 'conv-side', 'aria-label': t('st.conv.summary') }, summary(a, p, now))));
}

function composer(a: Actor, p: Patient, now: number) {
  const { s } = store.staffMe(a);
  const pid = p.id, errId = `ce-${pid}`;
  const marks = store.latest(a, pid, 'marks');
  const MODES = [['text', 'chat'], ['dx', 'shield'], ['visit', 'calendar'], ['after', 'check']] as const;
  const seg = h('div', { class: 'seg', role: 'tablist', 'aria-label': t('st.conv.mode') }, MODES.map(([m, ic]) => h('button', {
    type: 'button', role: 'tab', 'aria-selected': comp.mode === m ? 'true' : 'false', 'data-k': `cm-${m}`,
    onclick: () => {
      comp.mode = m;
      // диагноз обычно о том зубе, что болит: отметки пациента предлагаются сразу
      if (m === 'dx' && !comp.teeth.size && marks) marks.marks.filter((k: Mark) => k.status === 'pain').forEach((k: Mark) => comp.teeth.add(k.fdi));
      clearErr(errId);
      ctx.render();
    },
  }, icon(ic), h('span', {}, t(`st.conv.m.${m}`)))));
  const done = (msg: string) => { clearErr(errId); since = { pid, at: Date.now() }; toast(msg, { kind: 'ok' }); ctx.render(); };

  if (comp.mode === 'dx') {
    const send = (e: Event) => {
      e.preventDefault();
      try {
        store.send(a, pid, { kind: 'diagnosis', teeth: [...comp.teeth], dx: val(`cd-${pid}`) as Diagnosis, plan: val(`cp-${pid}`), urgency: val(`cu-${pid}`) as Urgency });
        clearDrafts(`cd-${pid}`, `cp-${pid}`, `cu-${pid}`);
        comp.teeth.clear(); comp.mode = 'text';
        done(t('st.conv.dxSent'));
      } catch (err) { showErr(errId, errText(err)); }
    };
    return h('div', { class: 'composer cmp-dx' }, seg,
      h('form', { class: 'form', onsubmit: send, novalidate: true },
        h('p', { class: 'muted' }, comp.teeth.size ? t('st.conv.teeth', { list: [...comp.teeth].sort((x, y) => x - y).join(', ') }) : t('st.conv.pickTeeth')),
        toothChart({
          label: t('st.conv.dxTeeth'), selected: comp.teeth, marks: marks ? new Map(marks.marks.map((k) => [k.fdi, k.status])) : undefined,
          onPick: (f) => { if (comp.teeth.has(f)) comp.teeth.delete(f); else comp.teeth.add(f); ctx.render(); },
        }),
        h('div', { class: 'row2' },
          field(t('pl.dxWord'), select(`cd-${pid}`, DIAGNOSES.map((k) => [k, dxName(k)] as [string, string]))),
          field(t('st.conv.urg'), select(`cu-${pid}`, URGENCIES.map((k) => [k, urgency(k)] as [string, string]), 'soon'))),
        field(t('st.conv.plan'), area(`cp-${pid}`, { rows: 3, maxlength: 1000, placeholder: t('st.conv.planPh') })),
        errBox(errId),
        h('div', { class: 'cmp-acts' },
          h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => { comp.mode = 'text'; ctx.render(); } }, t('pl.cancel')),
          h('button', { class: 'btn btn-primary', type: 'submit' }, icon('send'), t('st.conv.dxSend')))));
  }
  if (comp.mode === 'visit') {
    const min = `${localDate(now)}T${new Date(now).toTimeString().slice(0, 5)}`;
    const quick = (days: number, hh: number) => {
      const v = `${localDate(now + days * 86_400_000)}T${String(hh).padStart(2, '0')}:00`;
      const at = Date.parse(v);
      return h('button', { type: 'button', class: 'chipb', 'data-k': `vq-${days}-${hh}`, onclick: () => { drafts.set('cv-when', v); ctx.render(); focusSoon('cv-submit'); } },
        `${days === 1 ? t('pl.day.tomorrow') : weekdayShort(at)} ${String(hh).padStart(2, '0')}:00`);
    };
    const old = comp.replaces ? store.thread(a, pid).find((m) => m.id === comp.replaces) : undefined;
    const send = (e: Event) => {
      e.preventDefault();
      const v = ($('cv-when') as HTMLInputElement | null)?.value ?? '';
      try {
        store.send(a, pid, { kind: 'visit', when: v, ...(old && isVisit(old) ? { replaces: old.id } : {}) });
        clearDrafts('cv-when');
        comp.mode = 'text'; comp.replaces = undefined;
        done(t(old ? 'st.conv.moved' : 'st.conv.visitSent'));
      } catch (err) { showErr(errId, errText(err)); }
    };
    return h('div', { class: 'composer cmp-visit' }, seg,
      h('form', { class: 'form', onsubmit: send, novalidate: true },
        old && isVisit(old) ? h('p', { class: 'note' }, icon('swap'), t('st.conv.moving', { w: `${day(localDate(Date.parse(old.when)))} ${old.when.slice(11)}` })) : null,
        h('div', { class: 'row-when' },
          field(t('st.conv.when'), input('cv-when', { type: 'datetime-local', min, step: 300 })),
          h('div', { class: 'chips', role: 'group', 'aria-label': t('st.conv.quick') }, quick(1, 10), quick(1, 15), quick(2, 10), quick(3, 15))),
        h('p', { class: 'muted small' }, t('st.conv.visitHint')),
        errBox(errId),
        h('div', { class: 'cmp-acts' },
          h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => { comp.mode = 'text'; comp.replaces = undefined; ctx.render(); } }, t('pl.cancel')),
          h('button', { class: 'btn btn-primary', id: 'cv-submit', type: 'submit' }, icon('send'), t(old ? 'st.conv.move' : 'st.conv.offer')))));
  }
  if (comp.mode === 'after') {
    const today = localDate(now);
    const plus = (months: number) => { const d = new Date(now); d.setMonth(d.getMonth() + months); return localDate(d.getTime()); };
    const pick = (v: string, label: string, k: string) => h('button', {
      type: 'button', class: 'chipb', 'data-k': `an-${k}`, 'aria-pressed': (drafts.get(`ca-n-${pid}`) ?? '') === v ? 'true' : 'false',
      onclick: () => { drafts.set(`ca-n-${pid}`, v); ctx.render(); },
    }, label);
    const send = (e: Event) => {
      e.preventDefault();
      const next = (($(`ca-n-${pid}`) as HTMLInputElement | null)?.value ?? '').trim();
      try {
        store.send(a, pid, { kind: 'aftercare', done: val(`ca-d-${pid}`), recs: val(`ca-r-${pid}`), ...(next ? { next } : {}) });
        clearDrafts(`ca-d-${pid}`, `ca-r-${pid}`, `ca-n-${pid}`);
        comp.mode = 'text';
        done(t('st.conv.afterSent'));
      } catch (err) { showErr(errId, errText(err)); }
    };
    return h('div', { class: 'composer cmp-after' }, seg,
      h('form', { class: 'form', onsubmit: send, novalidate: true },
        field(t('st.conv.done'), area(`ca-d-${pid}`, { rows: 2, maxlength: 1000, placeholder: t('st.conv.donePh') })),
        field(t('st.conv.recs'), area(`ca-r-${pid}`, { rows: 3, maxlength: 1000, placeholder: t('st.conv.recsPh') })),
        h('div', { class: 'row-when' },
          field(t('st.conv.checkup'), input(`ca-n-${pid}`, { type: 'date', min: today, max: localDate(now + 730 * 86_400_000) })),
          h('div', { class: 'chips', role: 'group', 'aria-label': t('st.conv.checkup') }, pick(plus(6), t('st.conv.n6'), '6'), pick(plus(12), t('st.conv.n12'), '12'), pick('', t('st.conv.nNone'), '0'))),
        h('p', { class: 'muted small' }, t('st.conv.afterHint')),
        errBox(errId),
        h('div', { class: 'cmp-acts' },
          h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => { comp.mode = 'text'; ctx.render(); } }, t('pl.cancel')),
          h('button', { class: 'btn btn-primary', id: 'ca-submit', type: 'submit' }, icon('send'), t('st.conv.afterSend')))));
  }
  const id = `ct-${pid}`;
  const send = (e?: Event) => {
    e?.preventDefault();
    const text = val(id).trim();
    if (!text) { $(id)?.focus(); return; }
    try {
      store.send(a, pid, { kind: 'text', text });
      clearDrafts(id); clearErr(errId);
      since = { pid, at: Date.now() };
      ctx.render();
      focusSoon(id);
    } catch (err) { showErr(errId, errText(err)); }
  };
  const ta = area(id, { rows: 2, maxlength: 2000, placeholder: t('st.conv.ph'), 'aria-label': t('st.conv.ph') });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); });
  return h('div', { class: 'composer' }, seg,
    s.templates.length ? h('div', { class: 'chips tpl', role: 'group', 'aria-label': t('st.conv.templates') }, s.templates.map((x, i) => h('button', {
      type: 'button', class: 'chipb', 'data-k': `tpl-${i}`, title: L(x),
      onclick: () => { const cur = draft(id).trim(); drafts.set(id, cur ? `${cur}\n${L(x)}` : L(x)); ctx.render(); focusSoon(id); },
    }, L(x).length > 42 ? `${L(x).slice(0, 40)}…` : L(x)))) : null,
    h('form', { class: 'cmp-row', onsubmit: send }, ta, h('button', { class: 'btn btn-primary send', type: 'submit', 'aria-label': t('pl.send'), 'data-k': 'c-send' }, icon('send'))),
    h('p', { class: 'composer-h' }, t('st.conv.hint')),
    errBox(errId));
}

/** Строка пациента: мини-челюсть с отметками — только у лечащего врача */
export function jawOf(m?: Map<number, MarkStatus>) {
  return m && m.size ? miniJaw({ marks: m, label: t('st.list.jaw', { list: [...m.keys()].join(', ') }) }) : null;
}
