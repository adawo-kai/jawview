// Семья в одном кабинете: дети и родственники, у которых в клинике записан ваш номер. Каждого
// добавляют кодом с его карточки — одного номера мало. Переход между членами семьи меняет сеанс:
// черновики и недоделанные отметки прежнего не переходят к следующему.
import { t } from '../shared/i18n';
import { h } from '../platform/dom';
import { icon } from '../platform/icons';
import type { Actor } from '../platform/store';
import { L, avatar, clearDrafts, clearErr, confirmDialog, errBox, errText, field, firstName, input, openDialog, showErr, toast } from '../platform/ui';
import { cards, ctx, forget, go, session, setSession, store, val } from './ctx';

/** Перейти в кабинет члена семьи */
export function switchTo(a: Actor, pid: string) {
  const s = session();
  if (!s || pid === a.id) return;
  const cv = store.cardVersion(s.phone, pid);
  if (cv === undefined) { toast(t('pl.err.denied'), { kind: 'err' }); ctx.render(); return; }
  forget();
  setSession({ ...s, pid, cv });
  store.join({ t: 'patient', id: pid });
  const me = store.patientMe({ t: 'patient', id: pid }).p;
  toast(t('pt.fam.switched', { n: L(me.name) }), { kind: 'ok' });
  go('#/');
}

/** Окно «Чей кабинет открыть» — из шапки */
export function whoDialog(a: Actor) {
  const fam = cards();
  openDialog({
    title: t('pt.fam.who'), cls: 'who-dlg',
    body: (close) => [
      h('ul', { class: 'fam' }, fam.map((m) => h('li', {}, h('button', {
        type: 'button', class: `fam-b${m.current ? ' on' : ''}`, 'data-k': `fam-${m.id}`, 'aria-current': m.current ? 'true' : undefined,
        onclick: () => { close(); switchTo(a, m.id); },
      }, avatar(m.name, 'lg'),
        h('span', { class: 'fam-n' }, h('b', {}, L(m.name)), h('span', {}, [L(m.clinic), L(m.doctor)].filter(Boolean).join(', '))),
        m.unread ? h('span', { class: 'badge' }, h('span', { 'aria-hidden': 'true' }, String(m.unread)), h('span', { class: 'sr' }, t('pl.newN', { n: m.unread }))) : null,
        m.current ? icon('check', 'fam-on') : null)))),
      h('button', { type: 'button', class: 'btn btn-quiet fam-add', 'data-k': 'fam-add', onclick: () => { close(); addDialog(a); } }, icon('plus'), t('pt.fam.add')),
    ],
  });
}

/** Добавить ребёнка или родственника: код с его карточки */
export function addDialog(a: Actor) {
  const { p } = store.patientMe(a);
  openDialog({
    title: t('pt.fam.addTitle'),
    body: (close) => {
      const submit = (e: Event) => {
        e.preventDefault();
        clearErr('f-err');
        const r = store.linkCode(session()?.phone ?? '', val('f-code'));
        if (!r.ok) {
          showErr('f-err', r.reason === 'already' ? t('pt.fam.errSelf') : r.reason === 'full' ? t('pt.fam.errFull')
            : r.reason === 'format' ? t('pt.fam.errFormat') : r.reason === 'locked' ? t('pt.err.locked', { s: r.wait ?? 60 }) : t('pt.fam.errWrong'));
          return;
        }
        clearDrafts('f-code');
        close();
        const added = cards().find((m) => m.id === r.patientId);
        toast(t('pt.fam.added', { n: L(added?.name ?? '') }), { kind: 'ok', action: [t('pt.fam.open'), () => switchTo(a, r.patientId)] });
        ctx.render();
      };
      return h('form', { class: 'form', onsubmit: submit, novalidate: true },
        h('p', { class: 'dlg-text' }, t('pt.fam.addText', { phone: p.phone.replace(/^\+996(\d{3})\d{4}(\d{2})$/, '0$1 ••• •$2') })),
        field(t('pt.fam.code'), input('f-code', { required: true, maxlength: 20, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, placeholder: 'JV-XXXX-XXXX', class: 'code-in' }), t('pt.fam.codeH')),
        errBox('f-err'),
        h('div', { class: 'dlg-acts' },
          h('button', { class: 'btn btn-quiet', type: 'button', onclick: close }, t('pl.cancel')),
          h('button', { class: 'btn btn-primary', type: 'submit', id: 'f-submit' }, t('pt.fam.addBtn'))));
    },
    onClose: () => clearErr('f-err'),
  });
}

/** Раздел профиля «Семья» */
export function familySection(a: Actor) {
  const fam = cards();
  return h('div', { class: 'card flat fam-sec' },
    h('p', {}, t('pt.fam.text')),
    h('ul', { class: 'fam' }, fam.map((m) => h('li', { class: `fam-r${m.current ? ' on' : ''}` },
      avatar(m.name),
      h('span', { class: 'fam-n' }, h('b', {}, L(m.name)), h('span', {}, m.current ? t('pt.fam.current') : L(m.clinic))),
      m.current ? null : h('span', { class: 'fam-acts' },
        h('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'data-k': `fam-go-${m.id}`, onclick: () => switchTo(a, m.id) }, t('pt.fam.open')),
        h('button', {
          type: 'button', class: 'btn btn-text btn-sm', 'data-k': `fam-rm-${m.id}`, onclick: () => confirmDialog({
            title: t('pt.fam.rmTitle', { n: firstName(m.name) }), text: t('pt.fam.rmText'), ok: t('pt.fam.rm'),
            onOk: () => { try { store.unlinkCard(session()?.phone ?? '', m.id); toast(t('pt.fam.removed'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); } ctx.render(); },
          }),
        }, t('pt.fam.rm')))))),
    h('button', { type: 'button', class: 'btn btn-quiet', 'data-k': 'fam-add2', onclick: () => addDialog(a) }, icon('plus'), t('pt.fam.add')));
}
