// Команда клиники и данные клиники. Права проверяет «сервер» (store.ts): кнопки здесь — для
// удобства, а не защита. Изменения доступны администратору; остальные видят то же без кнопок.
import { lang, t } from '../shared/i18n';
import { h } from '../platform/dom';
import { icon } from '../platform/icons';
import { areaName } from '../platform/labels';
import { AREAS, fmtPhone, type Actor, type Clinic, type Staff, type StaffForm } from '../platform/store';
import { cities } from '../platform/strings';
import { L, area, avatar, clearDrafts, clearErr, confirmDialog, copy, errBox, errText, field, input, openDialog, opt, select, showErr, toast } from '../platform/ui';
import { ctx, pageHead, store } from './ctx';
import { waCfg, waConnect, waDisconnect, waLiveOn } from './wa-live';

const cancelBtn = (close: () => void) => h('button', { type: 'button', class: 'btn btn-quiet', onclick: close }, t('pl.cancel'));
export const accountUrl = () => new URL('../account.html', location.href).href;

// ---------- Проверка клиники ----------
export function reviewBanner(a: Actor, s: Staff) {
  return h('div', { class: 'status-card review', role: 'status' },
    icon('clock'),
    h('div', {},
      h('p', { class: 'sc-t' }, t('st.review.title')),
      h('p', {}, t(s.admin ? 'st.review.text' : 'st.review.textStaff')),
      s.admin ? h('button', {
        class: 'btn btn-quiet btn-sm', type: 'button', 'data-k': 'approve',
        onclick: () => { try { store.devApprove(a); toast(t('st.review.done'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); } ctx.render(); },
      }, t('st.review.approve')) : null));
}

// ---------- Команда ----------
function roleBox(id: string, label: string, hint: string, init: boolean) {
  const box = h('input', { id, type: 'checkbox', 'aria-describedby': `${id}-h` });
  box.checked = init;
  return { box, el: h('div', { class: 'chk' }, box, h('label', { for: id }, label), h('small', { id: `${id}-h`, class: 'fld-h' }, hint)) };
}
function staffDialog(a: Actor, x?: Staff) {
  openDialog({
    title: x ? t('st.team.editTitle', { n: L(x.name) }) : t('st.team.addTitle'),
    body: (close) => {
      const name = h('input', { id: 'sf-name', required: true, maxlength: 80, autocomplete: 'off' });
      name.value = x?.name ?? '';
      // по номеру входят: номер коллеги не меняется (иначе администратор вошёл бы под ним)
      const other = !!x && x.id !== a.id;
      const phone = h('input', { id: 'sf-phone', type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'off', placeholder: '0700 123 456', readonly: other || undefined });
      phone.value = x ? fmtPhone(x.phone) : '';
      const spec = h('input', { id: 'sf-spec', maxlength: 80, placeholder: t('st.team.signPh') });
      spec.value = x?.spec ?? '';
      // специальность из списка: по ней пациенты находят врача, клиника — к кому направить
      const ar = select('sf-area', [['', t('st.team.areaNone')], ...AREAS.map((v): [string, string] => [v, areaName(v)])], x?.area ?? '');
      const arBox = field(t('st.team.area'), ar, t('st.team.areaH'));
      const doc = roleBox('sf-doc', t('st.team.isDoctor'), t('st.team.isDoctorH'), x ? x.doctor : true);
      const syncArea = () => { arBox.hidden = !doc.box.checked; };
      doc.box.addEventListener('change', syncArea);
      syncArea();
      const adm = roleBox('sf-adm', t('st.team.isAdmin'), t('st.team.isAdminH'), x ? x.admin : false);
      const save = (e: Event) => {
        e.preventDefault();
        clearErr('sf-err');
        const f: StaffForm = { name: name.value, phone: phone.value, spec: spec.value, doctor: doc.box.checked, admin: adm.box.checked, area: doc.box.checked ? ar.value : '' };
        try {
          if (x) store.updateStaff(a, x.id, f); else store.addStaff(a, f);
          close();
          toast(t(x ? 'st.team.saved' : 'st.team.added', { n: f.name.trim() }), { kind: 'ok' });
          ctx.render();
        } catch (err) { showErr('sf-err', errText(err)); }
      };
      return h('form', { class: 'form', onsubmit: save, novalidate: true },
        x ? null : h('p', { class: 'dlg-text' }, t('st.team.addText')),
        field(t('st.f.name'), name),
        field(t('st.f.phone'), phone, t(other ? 'st.team.phoneOwnH' : 'st.team.phoneH')),
        h('fieldset', { class: 'roles' }, h('legend', {}, t('st.team.roles')), doc.el, adm.el),
        h('div', { class: 'row2' }, arBox, field(opt(t('st.team.sign')), spec, t('st.team.signH'))),
        errBox('sf-err'),
        h('div', { class: 'dlg-acts' }, cancelBtn(close), h('button', { type: 'submit', class: 'btn btn-primary' }, t(x ? 'st.save' : 'st.team.addBtn'))));
    },
    onClose: () => clearErr('sf-err'),
  });
}
/** Передать всех пациентов врача другому. why — зачем (перед отключением доступа) */
function reassignDialog(a: Actor, from: Staff, n: number, why?: string) {
  const docs = store.doctors(a).filter((d) => d.id !== from.id);
  openDialog({
    title: t('st.move.title', { n: L(from.name) }),
    body: (close) => {
      if (!docs.length) {
        return [
          h('p', { class: 'dlg-text' }, why ?? '', why ? ' ' : '', t('st.move.none')),
          h('div', { class: 'dlg-acts' }, cancelBtn(close),
            h('button', { class: 'btn btn-primary', type: 'button', onclick: () => { close(); staffDialog(a); } }, icon('plus'), t('st.team.add'))),
        ];
      }
      const sel = h('select', { id: 'mv-to' }, docs.map((d) => h('option', { value: d.id }, `${L(d.name)}${d.spec ? `, ${L(d.spec)}` : ''}`)));
      const move = () => {
        try {
          const k = store.reassignAll(a, from.id, sel.value);
          const to = docs.find((d) => d.id === sel.value);
          close();
          toast(t('st.move.done', { n: k, d: L(to?.name ?? '') }), { kind: 'ok' });
          ctx.render();
        } catch (e) { showErr('mv-err', errText(e)); }
      };
      return [
        why ? h('p', { class: 'note' }, icon('alert'), why) : null,
        h('p', { class: 'dlg-text' }, t('st.move.text', { n })),
        field(t('st.move.to'), sel),
        errBox('mv-err'),
        h('div', { class: 'dlg-acts' }, cancelBtn(close), h('button', { class: 'btn btn-primary', type: 'button', onclick: move }, icon('swap'), t('st.move.ok'))),
      ];
    },
    onClose: () => clearErr('mv-err'),
  });
}
function setActive(a: Actor, x: Staff, on: boolean) {
  const done = (key: string) => { toast(t(key, { n: L(x.name) }), { kind: 'ok' }); ctx.render(); };
  if (on) { try { store.setStaffActive(a, x.id, true); done('st.team.enabled'); } catch (e) { toast(errText(e), { kind: 'err' }); } return; }
  // у врача есть пациенты — сначала передать их, иначе они останутся без врача
  const n = x.doctor ? store.patientCount(a, x.id) : 0;
  if (n) { reassignDialog(a, x, n, t('st.team.moveFirst')); return; }
  confirmDialog({
    title: t('st.team.disableTitle', { n: L(x.name) }), text: t('st.team.disableText'), ok: t('st.team.disable'), danger: true,
    onOk: () => { try { store.setStaffActive(a, x.id, false); done('st.team.disabled'); } catch (e) { toast(errText(e), { kind: 'err' }); ctx.render(); } },
  });
}
function member(a: Actor, me: Staff, x: Staff) {
  const n = x.doctor ? store.patientCount(a, x.id) : 0;
  const self = x.id === me.id;
  const btn = (k: string, cls: string, label: string, f: () => void, ic?: Parameters<typeof icon>[0]) =>
    h('button', { class: `btn ${cls} btn-sm`, type: 'button', 'data-k': `${k}-${x.id}`, onclick: f }, ic ? icon(ic) : null, label);
  return h('li', { class: `card member${x.active ? '' : ' off'}` },
    h('div', { class: 'm-top' },
      avatar(x.name, 'lg'),
      h('div', { class: 'm-id' },
        h('p', { class: 'm-n' }, L(x.name), self ? h('span', { class: 'you' }, t('st.you')) : null),
        h('p', { class: 'muted small' }, x.spec ? L(x.spec) : x.doctor && x.area ? areaName(x.area) : t(x.doctor ? 'pl.role.doctor' : 'pl.role.admin')))),
    h('div', { class: 'pills' },
      x.doctor ? h('span', { class: 'pill' }, t('st.team.doctor')) : null,
      x.admin ? h('span', { class: 'pill' }, t('st.team.admin')) : null,
      x.active ? null : h('span', { class: 'pill pill-off' }, t('st.team.off'))),
    h('dl', { class: 'm-kv' },
      h('div', {}, h('dt', {}, t('st.f.phone')), h('dd', {}, me.admin ? h('a', { href: `tel:${x.phone}` }, fmtPhone(x.phone)) : x.phone)),
      x.doctor ? h('div', {}, h('dt', {}, t('st.team.patients')), h('dd', {}, String(n))) : null),
    me.admin ? h('div', { class: 'm-acts' },
      btn('se', 'btn-quiet', t('st.team.edit'), () => staffDialog(a, x), 'edit'),
      x.doctor && n ? btn('sr', 'btn-quiet', t('st.team.move'), () => reassignDialog(a, x, n), 'swap') : null,
      self ? null : btn('so', 'btn-text', t(x.active ? 'st.team.disable' : 'st.team.enable'), () => setActive(a, x, !x.active))) : null);
}
export function teamView(a: Actor) {
  const { s, c } = store.staffMe(a);
  const canAdd = s.admin && c.status === 'active';
  const team = store.team(a);
  const active = team.filter((x) => x.active);
  return h('div', { class: 'page team' },
    pageHead(t('st.nav.team'), t('st.team.sub', { n: active.length, d: active.filter((x) => x.doctor).length }),
      canAdd ? h('button', { class: 'btn btn-primary', type: 'button', 'data-k': 'add-staff', onclick: () => staffDialog(a) }, icon('plus'), t('st.team.add')) : null),
    s.admin ? (canAdd ? null : h('p', { class: 'note' }, icon('lock'), t('st.team.afterReview'))) : h('p', { class: 'note' }, icon('lock'), t('st.team.viewOnly')),
    h('ul', { class: 'team-l' }, team.map((x) => member(a, s, x))),
    h('p', { class: 'muted small foot-note' }, t('st.team.rights')));
}

// ---------- Клиника ----------
function clinicForm(a: Actor, c: Clinic) {
  const ids = ['c-name', 'c-city', 'c-addr', 'c-phone', 'c-hours', 'c-lic'];
  const v = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? '';
  const save = (e: Event) => {
    e.preventDefault();
    clearErr('c-err');
    try {
      store.updateClinic(a, { name: v('c-name'), city: v('c-city'), address: v('c-addr'), phone: v('c-phone'), hours: v('c-hours'), license: c.status === 'review' ? v('c-lic') : undefined });
      clearDrafts(...ids);
      toast(t('st.clinic.saved'), { kind: 'ok' });
      ctx.render();
    } catch (err) { showErr('c-err', errText(err)); }
  };
  const lic = input('c-lic', { maxlength: 80, ...(c.status === 'active' ? { readonly: true } : {}) }, c.license);
  return h('form', { class: 'card form', onsubmit: save, novalidate: true },
    field(t('st.f.cname'), input('c-name', { required: true, maxlength: 80, autocomplete: 'organization' }, c.name)),
    h('div', { class: 'row2' },
      field(t('st.f.city'), select('c-city', cities(lang()), c.city)),
      field(t('st.f.cphone'), input('c-phone', { required: true, type: 'tel', inputmode: 'tel', maxlength: 20 }, fmtPhone(c.phone)))),
    field(opt(t('st.f.addr')), input('c-addr', { maxlength: 120, autocomplete: 'street-address' }, c.address)),
    field(opt(t('st.f.hours')), input('c-hours', { maxlength: 120, placeholder: t('st.f.hoursPh') }, c.hours)),
    field(t('st.f.lic'), lic, t(c.status === 'active' ? 'st.clinic.licLocked' : 'st.f.licH')),
    errBox('c-err'),
    h('div', { class: 'form-acts' }, h('button', { class: 'btn btn-primary', type: 'submit' }, t('st.save'))));
}
function clinicRead(c: Clinic) {
  const kv = (k: string, v: string) => h('div', { class: 'kv' }, h('dt', {}, k), h('dd', {}, v || '—'));
  return h('dl', { class: 'card kvs' },
    kv(t('st.f.cname'), L(c.name)), kv(t('st.f.city'), L(c.city)), kv(t('st.f.addr'), L(c.address)),
    kv(t('st.f.cphone'), fmtPhone(c.phone)), kv(t('st.f.hours'), L(c.hours)), kv(t('st.f.lic'), c.license));
}
// ---------- WhatsApp клиники ----------
/**
 * Прототип: подключение условное, сообщения никуда не уходят. Настоящее — WhatsApp Business
 * Platform через сервер: номер клиники остаётся и в приложении WhatsApp Business, переписка
 * видна в обоих местах (см. README).
 */
function waBlock(a: Actor, s: Staff, c: Clinic) {
  const on = c.wa;
  const off = () => confirmDialog({
    title: t('st.wa.offT'), text: t('st.wa.offText'), ok: t('st.wa.off'), danger: true,
    onOk: () => { try { store.disconnectWhatsApp(a); toast(t('st.wa.offDone'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); } ctx.render(); },
  });
  const connect = (e: Event) => {
    e.preventDefault();
    clearErr('wa-err');
    const v = (document.getElementById('wa-phone') as HTMLInputElement | null)?.value ?? '';
    try { store.connectWhatsApp(a, v); clearDrafts('wa-phone'); toast(t('st.wa.onDone'), { kind: 'ok' }); ctx.render(); } catch (err) { showErr('wa-err', errText(err)); }
  };
  return h('section', { class: 'blk wa' }, h('div', { class: 'blk-h' }, h('h2', {}, t('st.wa.title'))),
    h('div', { class: 'card' },
      on
        ? [
          h('p', { class: 'wa-st on' }, icon('check'), h('span', {}, h('b', {}, t('st.wa.on', { p: fmtPhone(on.phone) })), h('small', {}, t('st.wa.onText')))),
          h('ul', { class: 'ticks' }, h('li', {}, t('st.wa.how1')), h('li', {}, t('st.wa.how2')), h('li', {}, t('st.wa.how3'))),
          waTry(a, c),
          waLive(),
          s.admin ? h('button', { class: 'btn btn-text', type: 'button', 'data-k': 'wa-off', onclick: off }, t('st.wa.off')) : null,
        ]
        : [
          h('p', {}, t('st.wa.lead')),
          s.admin && c.status === 'active'
            ? h('form', { class: 'form wa-f', onsubmit: connect, novalidate: true },
              field(t('st.wa.phone'), input('wa-phone', { type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'off' }, fmtPhone(c.phone)), t('st.wa.phoneH')),
              errBox('wa-err'),
              h('div', { class: 'form-acts' }, h('button', { class: 'btn btn-primary', type: 'submit', 'data-k': 'wa-on' }, icon('chat'), t('st.wa.connect'))))
            : h('p', { class: 'note' }, icon('lock'), t(s.admin ? 'st.team.afterReview' : 'st.wa.adminOnly')),
        ],
      h('p', { class: 'muted small' }, t('st.wa.proto'))));
}

/** Настоящий WhatsApp на тестовом номере Meta: включается паролем сервера в этой вкладке */
function waLive() {
  const on = waLiveOn();
  const connect = async (e: Event) => {
    e.preventDefault();
    clearErr('wl-err');
    const el = document.getElementById('wl-key') as HTMLInputElement | null, btn = document.getElementById('wl-on') as HTMLButtonElement | null;
    const v = el?.value.trim() ?? '';
    if (!v) { showErr('wl-err', t('pl.err.required')); el?.focus(); return; }
    if (btn) btn.disabled = true;
    const err = await waConnect(v);
    if (btn) btn.disabled = false;
    if (err) { showErr('wl-err', t(`st.wl.e.${err}`)); return; }
    if (el) el.value = '';
    ctx.render();
  };
  const miss = waCfg ? (['token', 'phone', 'secret', 'verify', 'store'] as const).filter((k) => !waCfg![k]) : [];
  const names = { token: 'WA_TOKEN', phone: 'WA_PHONE_ID', secret: 'WA_APP_SECRET', verify: 'WA_VERIFY_TOKEN', store: 'Blob' };
  return h('details', { class: 'wa-try wa-live', open: on || undefined },
    h('summary', { 'data-k': 'wl' }, t('st.wl.title')),
    h('div', { class: 'form' },
      h('p', { class: 'muted small' }, t('st.wl.lead')),
      on
        ? [
          h('p', { class: 'wa-st on' }, icon('check'), h('span', {}, h('b', {}, t('st.wl.onNow')), h('small', {}, t('st.wl.onText')))),
          miss.length ? h('p', { class: 'note' }, icon('alert'), t('st.wl.cfg', { k: miss.map((k) => names[k]).join(', ') })) : null,
          h('p', { class: 'muted small' }, t('st.wl.test')),
          h('div', { class: 'form-acts' }, h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'wl-off', onclick: () => { waDisconnect(); ctx.render(); } }, t('st.wl.off'))),
        ]
        : h('form', { class: 'form', onsubmit: connect, novalidate: true },
          field(t('st.wl.key'), input('wl-key', { type: 'password', autocomplete: 'off', maxlength: 200 }), t('st.wl.keyH')),
          errBox('wl-err'),
          h('div', { class: 'form-acts' }, h('button', { class: 'btn btn-quiet', type: 'submit', id: 'wl-on', 'data-k': 'wl-on' }, icon('chat'), t('st.wl.on'))))));
}

/** Прототип: ответить как пациент из WhatsApp — так сервер получил бы сообщение от Meta */
function waTry(a: Actor, c: Clinic) {
  const phones = [...new Map(store.rows(a).map((r) => [r.p.phone, r.p.name])).entries()];
  if (!phones.length) return null;
  const send = (e: Event) => {
    e.preventDefault();
    clearErr('wt-err');
    const from = (document.getElementById('wt-from') as HTMLSelectElement | null)?.value ?? '';
    const text = (document.getElementById('wt-text') as HTMLTextAreaElement | null)?.value ?? '';
    if (!text.trim()) { showErr('wt-err', t('pl.err.required')); return; }
    const pid = store.waInbound(c.id, from, text);
    if (!pid) { showErr('wt-err', t('st.wa.tryFail')); return; }
    clearDrafts('wt-text');
    const mine = store.rows(a, { mine: true }).some((r) => r.p.id === pid);
    toast(t('st.wa.tryDone'), { kind: 'ok', action: [t('st.open'), () => { location.hash = mine ? `#/inbox/${pid}` : `#/p/${pid}`; }] });
    ctx.render();
  };
  return h('details', { class: 'wa-try' },
    h('summary', { 'data-k': 'wa-try' }, t('st.wa.tryT')),
    h('form', { class: 'form', onsubmit: send, novalidate: true },
      h('p', { class: 'muted small' }, t('st.wa.tryText')),
      field(t('st.wa.tryFrom'), select('wt-from', phones.map(([ph, n]): [string, string] => [ph, `${L(n)}, ${fmtPhone(ph)}`]))),
      field(t('st.wa.tryMsg'), area('wt-text', { rows: 2, maxlength: 500 })),
      errBox('wt-err'),
      h('div', { class: 'form-acts' }, h('button', { class: 'btn btn-quiet', type: 'submit', 'data-k': 'wt-send' }, icon('send'), t('st.wa.trySend')))));
}

export function clinicView(a: Actor) {
  const { s, c } = store.staffMe(a);
  const url = accountUrl();
  return h('div', { class: 'page clinic' },
    pageHead(t('st.nav.clinic'), L(c.name)),
    c.status === 'review' ? reviewBanner(a, s)
      : h('div', { class: 'status-card ok' }, icon('check'), h('div', {}, h('p', { class: 'sc-t' }, t('st.clinic.active')), h('p', {}, t('st.clinic.activeText')))),
    h('div', { class: 'cols' },
      h('div', { class: 'col-main' },
        h('section', { class: 'blk' }, h('div', { class: 'blk-h' }, h('h2', {}, t('st.clinic.data'))),
          s.admin ? clinicForm(a, c) : [h('p', { class: 'note' }, icon('lock'), t('st.clinic.viewOnly')), clinicRead(c)]),
        waBlock(a, s, c)),
      h('aside', { class: 'col-side' },
        h('section', { class: 'blk' }, h('div', { class: 'blk-h' }, h('h2', {}, t('st.clinic.link'))),
          h('div', { class: 'card flat' },
            h('p', {}, t('st.clinic.linkText')),
            h('p', { class: 'url-box mono' }, url),
            h('button', { class: 'btn btn-quiet', type: 'button', 'data-k': 'copy-url', onclick: () => copy(url) }, icon('copy'), t('st.clinic.copy')))),
        h('section', { class: 'blk' }, h('div', { class: 'blk-h' }, h('h2', {}, t('st.clinic.privacy'))),
          h('div', { class: 'card flat' }, h('ul', { class: 'ticks' }, h('li', {}, t('st.clinic.p1')), h('li', {}, t('st.clinic.p2')), h('li', {}, t('st.clinic.p3'))))))));
}
