// Кабинет по номеру телефона: сам владелец номера и дети (у кого в клинике записан этот номер),
// у каждого — свои лечения. Из шапки — «чей кабинет открыть»; в профиле — список лечений: открыть
// или убрать. Переход к другому лечению меняет сеанс: черновики прежнего не переходят.
import { t } from '../shared/i18n';
import { h } from '../platform/dom';
import { icon } from '../platform/icons';
import { L, avatar, confirmDialog, errText, firstName, langPicker, openDialog, toast } from '../platform/ui';
import { ctx, go, openCard, people, phone, session, store } from './ctx';

const badge = (n: number) => (n ? h('span', { class: 'badge' }, h('span', { 'aria-hidden': 'true' }, String(n)), h('span', { class: 'sr' }, t('pl.newN', { n }))) : null);

/** Перейти к лечению из кабинета (с подтверждением для экранного диктора) */
export function switchTo(pid: string) {
  const s = session();
  if (!s || pid === s.pid) return;
  if (!openCard(pid)) { toast(t('pl.err.denied'), { kind: 'err' }); ctx.render(); return; }
  const me = store.patientMe({ t: 'patient', id: pid }).p;
  toast(t('pt.fam.switched', { n: L(me.name) }), { kind: 'ok' });
}

/** Окно «Чей кабинет открыть» — из шапки: люди кабинета, добавить клинику, профиль, выход */
export function whoDialog() {
  const cur = session()?.pid ?? '';
  const list = people();
  openDialog({
    title: list.length ? t('pt.fam.who') : t('pt.fam.whoEmpty'), cls: 'who-dlg',
    body: (close) => [
      list.length ? h('ul', { class: 'fam' }, list.map((m) => {
        const on = m.items.some((x) => x.pid === cur);
        const first = on ? cur : m.items[0].pid;
        const sub = m.items.length > 1 ? t('pt.fam.treatments', { n: m.items.length }) : [L(m.items[0].clinic.name), m.items[0].doctor ? L(m.items[0].doctor.name) : ''].filter(Boolean).join(', ');
        return h('li', {}, h('button', {
          type: 'button', class: `fam-b${on ? ' on' : ''}`, 'data-k': `fam-${m.items[0].pid}`, 'aria-current': on ? 'true' : undefined,
          onclick: () => { close(); if (!on) switchTo(first); },
        }, avatar(m.name, 'lg'), h('span', { class: 'fam-n' }, h('b', {}, L(m.name)), h('span', {}, sub)), badge(m.unread), on ? icon('check', 'fam-on') : null));
      })) : h('p', { class: 'dlg-text' }, t('pt.fam.phone', { phone: phone().replace(/^\+996(\d{3})\d{4}(\d{2})$/, '0$1 ••• •$2') })),
      h('div', { class: 'who-acts' },
        h('a', { class: 'btn btn-quiet', href: '#/add', 'data-k': 'fam-add', onclick: close }, icon('plus'), t('pt.add.cta')),
        list.length ? h('a', { class: 'btn btn-quiet', href: '#/profile', 'data-k': 'who-profile', onclick: close }, icon('user'), t('pt.fam.profile')) : null,
        h('button', { type: 'button', class: 'btn btn-text', 'data-k': 'who-out', onclick: () => { close(); ctx.logout(); } }, icon('logout'), t('pt.profile.logout'))),
      // на узком телефоне язык в шапке не помещается — он здесь
      h('div', { class: 'who-lang' }, langPicker()),
    ],
  });
}

/** Раздел профиля «Кабинет»: все лечения по людям — открыть или убрать */
export function familySection() {
  const cur = session()?.pid ?? '';
  return h('div', { class: 'card flat fam-sec' },
    h('p', {}, t('pt.fam.text')),
    people().map((m) => h('div', { class: 'fam-p' },
      h('p', { class: 'fam-pn' }, avatar(m.name, 'sm'), h('b', {}, L(m.name))),
      h('ul', { class: 'fam' }, m.items.map((x) => {
        const on = x.pid === cur;
        return h('li', { class: `fam-r${on ? ' on' : ''}` },
          h('span', { class: 'fam-n' }, h('b', {}, x.doctor ? L(x.doctor.name) : L(x.clinic.name)),
            h('span', {}, on ? t('pt.fam.current') : [x.doctor?.area ? t(`pl.area.${x.doctor.area}`) : '', L(x.clinic.name)].filter(Boolean).join(', '))),
          h('span', { class: 'fam-acts' },
            on ? null : h('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'data-k': `fam-go-${x.pid}`, onclick: () => switchTo(x.pid) }, t('pt.fam.open')),
            h('button', {
              type: 'button', class: 'btn btn-text btn-sm', 'data-k': `fam-rm-${x.pid}`, onclick: () => confirmDialog({
                title: t('pt.fam.rmTitle', { n: x.doctor ? L(x.doctor.name) : firstName(m.name) }), text: t('pt.fam.rmText'), ok: t('pt.fam.rm'),
                onOk: () => {
                  try { store.unlinkCard(phone(), x.pid); toast(t('pt.fam.removed'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); }
                  if (on) go('#/'); else ctx.render();
                },
              }),
            }, t('pt.fam.rm'))));
      })))),
    h('a', { class: 'btn btn-quiet', href: '#/add', 'data-k': 'fam-add2' }, icon('plus'), t('pt.add.cta')));
}
