// Профиль: кто я, семья, как сообщать о новых ответах, язык, мои данные, безопасность и выход.
import { t } from '../shared/i18n';
import { day, h } from '../platform/dom';
import { icon } from '../platform/icons';
import { PATIENT_KEEP_MS } from '../platform/auth';
import { PATIENT_NOTIFY, fmtPhone, localDate, type Actor } from '../platform/store';
import { L, avatar, errText, langPicker, radios, toast } from '../platform/ui';
import { ctx, doctorLine, place, section, session, store } from './ctx';
import { exportData, maskedCode } from './docs';
import { familySection } from './family';

export function profileView(a: Actor) {
  const { p, c, d } = store.patientMe(a);
  const row = (k: string, v: Node | string) => h('div', { class: 'kv' }, h('dt', {}, k), h('dd', {}, v));
  const s = session();
  return h('div', { class: 'pt-page pt-profile' },
    h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, t('pt.profile.title')), h('p', { class: 'pt-sub' }, L(p.name))),
    section(t('pt.profile.me'), h('dl', { class: 'card kvs' },
      row(t('pt.profile.name'), L(p.name)),
      row(t('pt.profile.phone'), fmtPhone(p.phone)),
      row(t('pt.profile.code'), h('span', { class: 'mono' }, maskedCode(p.code))),
      row(t('pt.profile.scan'), day(p.scanDate)),
      row(t('pt.profile.since'), p.joinedAt ? day(localDate(p.joinedAt)) : '—'))),
    section(t('pt.fam.title'), familySection(a)),
    section(t('pt.profile.care'), h('div', { class: 'card flat care' },
      d ? h('div', { class: 'care-r' }, avatar(d.name, 'lg'), h('div', {}, h('p', { class: 'care-k' }, t('pt.doc.title')), h('p', { class: 'care-n' }, doctorLine(d)))) : null,
      h('div', { class: 'care-r' }, h('span', { class: 'care-ic' }, icon('clinic')), h('div', {},
        h('p', { class: 'care-k' }, t('pt.clinic.title')), h('p', { class: 'care-n' }, L(c.name)),
        place(c) ? h('p', {}, place(c)) : null, c.hours ? h('p', { class: 'muted' }, L(c.hours)) : null,
        h('a', { class: 'tel', href: `tel:${c.phone}` }, icon('phone'), fmtPhone(c.phone)))))),
    section(t('pt.profile.notify'), h('div', { class: 'card flat' },
      radios('notify', t('pt.profile.notifyQ'), PATIENT_NOTIFY.map((n) => [n, t(`pt.notify.${n}`), t(`pt.notify.${n}H`)] as [string, string, string]), p.notify, (v) => {
        try { store.updateProfile(a, { notify: v }); toast(t('pt.profile.saved'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); }
        ctx.render();
      }),
      h('p', { class: 'muted small' }, t('pt.profile.notifyProto')),
      h('p', { class: 'small' }, t('pt.profile.remindLink'), ' ', h('a', { href: '#/visits' }, t('pt.visits.title'))))),
    section(t('pt.profile.lang'), h('div', { class: 'card flat' }, langPicker())),
    section(t('pt.profile.data'), h('div', { class: 'card flat pt-data' },
      h('p', {}, t('pt.profile.dataText')),
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => exportData(a) }, icon('download'), t('pt.profile.export')))),
    section(t('pt.profile.safety'), h('div', { class: 'card flat pt-data' },
      h('p', {}, t('pt.profile.lost')),
      s?.keep ? h('p', { class: 'muted small' }, t('pt.profile.kept', { d: day(localDate(s.at + PATIENT_KEEP_MS)) })) : null,
      h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'logout', onclick: () => ctx.logout() }, icon('logout'), t('pt.profile.logout')))));
}
