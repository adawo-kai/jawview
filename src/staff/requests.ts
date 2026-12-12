// «Заявки»: человек нашёл клинику в кабинете Jawview и написал, что беспокоит. Клиника принимает
// заявку и назначает врача (появляется карточка без снимка, первое сообщение — слова человека)
// или отказывает с коротким ответом. Права проверяет «сервер»: администратор видит все заявки,
// врач — к нему и ни к кому конкретно, и берёт пациента только себе.
import { t } from '../shared/i18n';
import { h } from '../platform/dom';
import { icon } from '../platform/icons';
import { areaName, specOf } from '../platform/labels';
import { LIMITS, fmtPhone, type Actor, type Req, type Staff } from '../platform/store';
import { L, ago, area, avatar, clearErr, empty, errBox, errText, field, openDialog, select, showErr, toast } from '../platform/ui';
import { go, pageHead, store } from './ctx';

export const newRequests = (a: Actor) => store.requests(a).filter((r) => r.status === 'new');

/** К кому просится человек: врач клиники, специальность или «к любому» */
function wish(a: Actor, r: Req) {
  const d = r.doctorId ? store.doctors(a).find((x) => x.id === r.doctorId) : undefined;
  return d ? t('st.rq.toDoctor', { d: L(d.name) }) : r.area ? t('st.rq.toArea', { a: areaName(r.area) }) : t('st.rq.toAny');
}
/** Кого предложить: просил конкретного — его, просил специальность — первого такого врача */
function pickDoctor(docs: Staff[], r: Req, s: Staff) {
  return docs.find((d) => d.id === r.doctorId)?.id ?? docs.find((d) => r.area && d.area === r.area)?.id ?? (s.doctor ? s.id : docs[0]?.id ?? '');
}

function acceptDialog(a: Actor, r: Req) {
  const { s } = store.staffMe(a);
  const docs = store.doctors(a);
  openDialog({
    title: t('st.rq.acceptT', { n: L(r.name) }),
    body: (close) => {
      const sel = s.admin ? select('rq-doc', docs.map((d): [string, string] => [d.id, [d.id === s.id ? `${L(d.name)} (${t('st.you')})` : L(d.name), specOf(d)].filter(Boolean).join(', ')]), pickDoctor(docs, r, s)) : null;
      const ok = () => {
        clearErr('rq-err');
        try {
          const p = store.acceptRequest(a, r.id, sel?.value ?? s.id);
          close();
          toast(t('st.rq.accepted', { n: L(r.name) }), { kind: 'ok' });
          go(p.doctorId === s.id ? `#/inbox/${p.id}` : `#/p/${p.id}`);
        } catch (e) { showErr('rq-err', errText(e)); }
      };
      return [
        h('p', { class: 'dlg-text' }, t(s.admin ? 'st.rq.acceptText' : 'st.rq.acceptSelf')),
        sel ? field(t('st.rq.doctor'), sel, t('st.rq.doctorH')) : null,
        h('p', { class: 'note' }, icon('scan'), t('st.rq.noScan')),
        errBox('rq-err'),
        h('div', { class: 'dlg-acts' },
          h('button', { type: 'button', class: 'btn btn-quiet', onclick: close }, t('pl.cancel')),
          h('button', { type: 'button', class: 'btn btn-primary', 'data-k': 'rq-accept', onclick: ok }, icon('check'), t('st.rq.accept'))),
      ];
    },
    onClose: () => clearErr('rq-err'),
  });
}
function declineDialog(a: Actor, r: Req) {
  openDialog({
    title: t('st.rq.declineT', { n: L(r.name) }),
    body: (close) => {
      const note = area('rq-note', { rows: 3, maxlength: LIMITS.note, placeholder: t('st.rq.notePh') });
      const ok = () => {
        clearErr('rq-err');
        if (!note.value.trim()) { showErr('rq-err', t('st.rq.noteNeed')); note.focus(); return; }
        try {
          store.declineRequest(a, r.id, note.value);
          close();
          toast(t('st.rq.declined'), { kind: 'ok' });
          go('#/requests');
        } catch (e) { showErr('rq-err', errText(e)); }
      };
      return [
        field(t('st.rq.note'), note, t('st.rq.noteH')),
        errBox('rq-err'),
        h('div', { class: 'dlg-acts' },
          h('button', { type: 'button', class: 'btn btn-quiet', onclick: close }, t('pl.cancel')),
          h('button', { type: 'button', class: 'btn btn-danger', 'data-k': 'rq-decline', onclick: ok }, t('st.rq.decline'))),
      ];
    },
    onClose: () => clearErr('rq-err'),
  });
}

function card(a: Actor, r: Req, now: number) {
  return h('li', { class: 'rq card' },
    h('div', { class: 'rq-h' },
      avatar(r.name),
      h('div', { class: 'rq-id' }, h('b', {}, L(r.name)), h('small', {}, `${fmtPhone(r.phone)}, ${ago(r.at, now)}`)),
      h('span', { class: 'chip chip-new' }, wish(a, r))),
    h('blockquote', { class: 'rq-q' }, L(r.text)),
    h('div', { class: 'rq-acts' },
      h('button', { type: 'button', class: 'btn btn-primary', 'data-k': `rq-ok-${r.id}`, onclick: () => acceptDialog(a, r) }, icon('check'), t('st.rq.accept')),
      h('button', { type: 'button', class: 'btn btn-quiet', 'data-k': `rq-no-${r.id}`, onclick: () => declineDialog(a, r) }, t('st.rq.decline'))));
}
function doneRow(r: Req, now: number) {
  const ok = r.status === 'accepted';
  return h('li', { class: 'rq-done' },
    h('span', { class: `chip ${ok ? 'chip-ok' : 'chip-off'}` }, t(ok ? 'st.rq.st.accepted' : 'st.rq.st.declined')),
    ok && r.pid ? h('a', { href: `#/p/${r.pid}` }, L(r.name)) : h('b', {}, L(r.name)),
    h('small', {}, [r.upd ? ago(r.upd, now) : '', !ok && r.note ? `«${L(r.note)}»` : ''].filter(Boolean).join(', ')));
}

export function requestsView(a: Actor) {
  const now = Date.now();
  const all = store.requests(a);
  const fresh = all.filter((r) => r.status === 'new');
  const done = all.filter((r) => r.status !== 'new').slice(0, 20);
  return h('div', { class: 'page reqs' },
    pageHead(t('st.nav.requests'), fresh.length ? t('st.rq.sub', { n: fresh.length }) : t('st.rq.subNone')),
    h('p', { class: 'muted rq-lead' }, t('st.rq.lead')),
    fresh.length ? h('ul', { class: 'rq-l' }, fresh.map((r) => card(a, r, now))) : empty(t('st.rq.none'), t('st.rq.noneText')),
    done.length ? h('section', { class: 'blk' }, h('div', { class: 'blk-h' }, h('h2', {}, t('st.rq.done'))), h('ul', { class: 'rq-dl card' }, done.map((r) => doneRow(r, now)))) : null);
}

/** На «Сегодня»: новые заявки одной строкой со ссылкой */
export function requestsBanner(a: Actor) {
  const n = newRequests(a).length;
  if (!n) return null;
  return h('a', { class: 'status-card rq-ban', href: '#/requests', 'data-k': 'today-req' },
    icon('inbox'), h('div', {}, h('p', { class: 'sc-t' }, t('st.rq.banT', { n })), h('p', {}, t('st.rq.banText'))), icon('next', 'chev'));
}
