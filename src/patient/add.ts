// «Добавить клинику или врача». Свою клинику человек находит одним из трёх путей:
// ссылка-приглашение от клиники (в WhatsApp или SMS) — карточка добавляется сама после входа;
// код с карточки к снимку; поиск — по городу и специальности, затем заявка: что беспокоит.
// Клиника отвечает на заявку — назначает врача, и лечение появляется в кабинете само.
import { t } from '../shared/i18n';
import { day, h } from '../platform/dom';
import { icon } from '../platform/icons';
import { AREAS, fmtPhone, localDate, type Area, type PublicClinic, type Req } from '../platform/store';
import { L, avatar, clearDrafts, clearErr, confirmDialog, drafts, errBox, errText, field, input, area as textarea, select, showErr, toast } from '../platform/ui';
import { ctx, focusSoon, go, openCard, people, personOf, phone, session, store, val } from './ctx';

// ---------- заявки ----------
const REQ_CHIP = { new: 'chip-wait', accepted: 'chip-ok', declined: 'chip-no', cancelled: 'chip-off' } as const;
/** Заявки этого телефона: куда, к кому, что ответили. compact — только то, что ещё важно */
export function requestsList(ph: string, o: { compact?: boolean }) {
  if (!ph) return null;
  const now = Date.now();
  const all = store.myRequests(ph);
  const list = o.compact
    ? all.filter((r) => r.status === 'new' || (r.status === 'declined' && now - (r.upd ?? r.at) < 14 * 86_400_000) || (r.status === 'accepted' && now - (r.upd ?? r.at) < 3 * 86_400_000))
    : all.filter((r) => r.status !== 'cancelled').slice(0, 10);
  if (!list.length) return null;
  return h('section', { class: 'pt-sec reqs', 'aria-labelledby': 'reqs-h' },
    h('h2', { id: 'reqs-h' }, t('pt.req.title')),
    h('ul', { class: 'req-l' }, list.map((r) => h('li', { class: 'req' },
      h('div', { class: 'req-b' },
        h('p', { class: 'req-c' }, h('b', {}, L(r.clinic)), h('span', { class: `chip ${REQ_CHIP[r.status]}` }, t(`pt.req.st.${r.status}`))),
        h('p', { class: 'req-s' }, [r.doctor ? L(r.doctor) : r.area ? t(`pl.area.${r.area}`) : t('pt.req.anyDoctor'), L(r.name), day(localDate(r.at))].filter(Boolean).join(', ')),
        h('p', { class: 'req-t' }, L(r.text)),
        r.status === 'declined' && r.note ? h('p', { class: 'req-n' }, icon('chat'), t('pt.req.answer', { n: L(r.note) })) : null),
      reqAction(ph, r)))));
}
function reqAction(ph: string, r: Req) {
  if (r.status === 'new') {
    return h('button', {
      type: 'button', class: 'btn btn-text btn-sm', 'data-k': `rq-x-${r.id}`,
      onclick: () => confirmDialog({
        title: t('pt.req.cancelQ'), text: t('pt.req.cancelText', { c: L(store.myRequests(ph).find((x) => x.id === r.id)?.clinic ?? '') }), ok: t('pt.req.cancel'),
        onOk: () => { try { store.cancelRequest(ph, r.id); toast(t('pt.req.cancelled'), { kind: 'ok' }); } catch (e) { toast(errText(e), { kind: 'err' }); } ctx.render(); },
      }),
    }, t('pt.req.cancel'));
  }
  const pid = r.pid;
  if (r.status === 'accepted' && pid && people().some((m) => m.items.some((x) => x.pid === pid))) {
    return h('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'data-k': `rq-go-${r.id}`, onclick: () => openCard(pid) }, t('pt.req.open'));
  }
  return null;
}

// ---------- выбор пути ----------
function ways() {
  const way = (href: string, k: string, ic: Parameters<typeof icon>[0], title: string, sub: string) =>
    h('a', { class: 'way', href, 'data-k': k }, h('span', { class: 'way-ic' }, icon(ic)), h('span', { class: 'way-b' }, h('b', {}, title), h('span', {}, sub)), icon('next'));
  return h('div', { class: 'ways' },
    way('#/add/code', 'way-code', 'key', t('pt.add.codeT'), t('pt.add.codeS')),
    way('#/add/find', 'way-find', 'search', t('pt.add.findT'), t('pt.add.findS')));
}
function back(href: string) { return h('a', { class: 'back', href }, icon('back'), t('pl.back')); }

// ---------- код с карточки ----------
function codeView() {
  const submit = (e: Event) => {
    e.preventDefault();
    clearErr('a-err');
    const r = store.linkCode(phone(), val('a-code'));
    if (!r.ok) {
      showErr('a-err', r.reason === 'already' ? t('pt.add.errHave') : r.reason === 'full' ? t('pt.add.errFull')
        : r.reason === 'format' ? t('pt.fam.errFormat') : r.reason === 'locked' ? t('pt.err.locked', { s: r.wait ?? 60 }) : t('pt.add.errWrong'));
      return;
    }
    clearDrafts('a-code');
    const p = store.patientMe({ t: 'patient', id: r.patientId });
    toast(t('pt.add.added', { c: L(p.c.name) }), { kind: 'ok' });
    openCard(r.patientId);
  };
  return h('div', { class: 'pt-page pt-add' },
    back('#/add'),
    h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, t('pt.add.codeT')), h('p', { class: 'pt-sub' }, t('pt.add.codeLead'))),
    h('form', { class: 'form card add-code', onsubmit: submit, novalidate: true },
      field(t('pt.login.code'), input('a-code', { required: true, maxlength: 20, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, placeholder: 'JV-XXXX-XXXX', class: 'code-in' }),
        t('pt.add.codeH', { phone: fmtPhone(phone()).replace(/ /g, '\u00a0') })),
      errBox('a-err'),
      h('button', { class: 'btn btn-primary btn-lg', id: 'a-submit', type: 'submit' }, t('pt.add.codeBtn'))),
    h('p', { class: 'muted' }, t('pt.where.lost')));
}

// ---------- поиск клиники ----------
let q = '', city = '', want: Area | '' = '';
function match(c: PublicClinic) {
  if (city && c.city !== city) return false;
  if (want && !c.areas.includes(want)) return false;
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [c.name, c.city, c.address, ...c.doctors.map((d) => d.name)].some((x) => x.toLowerCase().includes(s) || L(x).toLowerCase().includes(s));
}
function clinicRow(c: PublicClinic) {
  return h('li', {}, h('a', { class: 'cl', href: `#/add/c/${encodeURIComponent(c.id)}`, 'data-k': `cl-${c.id}` },
    h('span', { class: 'cl-b' },
      h('b', { class: 'cl-n' }, L(c.name)),
      h('span', { class: 'cl-p' }, [L(c.address), L(c.city)].filter(Boolean).join(', ')),
      c.areas.length ? h('span', { class: 'cl-a' }, c.areas.map((a) => h('span', { class: 'chip' }, t(`pl.area.${a}`)))) : null,
      c.wa ? h('span', { class: 'cl-wa' }, icon('chat'), t('pt.add.wa')) : null),
    icon('next')));
}
function findView() {
  const all = store.clinicsPublic();
  const cities = [...new Set(all.map((c) => c.city))];
  const areas = AREAS.filter((a) => all.some((c) => c.areas.includes(a)));
  const list = all.filter(match);
  const redraw = () => { ctx.render(); };
  const qIn = input('f-q', { type: 'search', maxlength: 60, placeholder: t('pt.add.findPh'), 'aria-label': t('pt.add.findPh'), autocomplete: 'off' }, q);
  qIn.addEventListener('input', () => { q = qIn.value; const ul = document.getElementById('cl-list'); if (ul) ul.replaceChildren(...all.filter(match).map(clinicRow)); });
  const citySel = select('f-city', [['', t('pt.add.anyCity')], ...cities.map((c): [string, string] => [c, L(c)])], city, { 'aria-label': t('pt.add.city') });
  citySel.addEventListener('change', () => { city = citySel.value; redraw(); });
  return h('div', { class: 'pt-page pt-add' },
    back('#/add'),
    h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, t('pt.add.findT')), h('p', { class: 'pt-sub' }, t('pt.add.findLead'))),
    h('div', { class: 'find' }, h('div', { class: 'find-r' }, qIn, citySel),
      h('div', { class: 'chips', role: 'group', 'aria-label': t('pt.add.area') },
        h('button', { type: 'button', class: 'chipb', 'aria-pressed': want ? 'false' : 'true', onclick: () => { want = ''; redraw(); } }, t('pt.add.anyArea')),
        areas.map((a) => h('button', { type: 'button', class: 'chipb', 'data-k': `ar-${a}`, 'aria-pressed': want === a ? 'true' : 'false', onclick: () => { want = want === a ? '' : a; redraw(); } }, t(`pl.area.${a}`))))),
    list.length ? h('ul', { class: 'cl-l', id: 'cl-list' }, list.map(clinicRow))
      : h('p', { class: 'note' }, icon('search'), t('pt.add.none')),
    h('p', { class: 'muted small' }, t('pt.add.notListed')));
}

// ---------- клиника и заявка ----------
function clinicView(id: string) {
  const c = store.clinicsPublic().find((x) => x.id === id);
  if (!c) return h('div', { class: 'pt-page pt-add' }, back('#/add/find'), h('h1', { tabindex: -1 }, t('pt.add.gone')));
  const ph = phone();
  const me = session()?.pid ? personOf(session()!.pid) : undefined;
  if (!drafts.has('r-name') && me) drafts.set('r-name', L(me.name));
  const have = people().flatMap((m) => m.items).filter((x) => x.clinic.id === c.id);
  const submit = (e: Event) => {
    e.preventDefault();
    clearErr('r-err');
    try {
      store.requestClinic(ph, { clinicId: c.id, name: val('r-name'), text: val('r-text'), doctorId: val('r-doc') || undefined, area: val('r-area') || undefined });
    } catch (x) { showErr('r-err', errText(x)); return; }
    clearDrafts('r-name', 'r-text', 'r-doc', 'r-area');
    toast(t('pt.req.sent', { c: L(c.name) }), { kind: 'ok' });
    go('#/add');
  };
  return h('div', { class: 'pt-page pt-add' },
    back('#/add/find'),
    h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, L(c.name)), h('p', { class: 'pt-sub' }, [L(c.address), L(c.city)].filter(Boolean).join(', '))),
    h('dl', { class: 'card kvs cl-info' },
      c.hours ? h('div', { class: 'kv' }, h('dt', {}, t('pt.add.hours')), h('dd', {}, L(c.hours))) : null,
      h('div', { class: 'kv' }, h('dt', {}, t('pt.add.phone')), h('dd', {}, h('a', { class: 'tel', href: `tel:${c.phone}` }, icon('phone'), fmtPhone(c.phone)))),
      c.wa ? h('div', { class: 'kv' }, h('dt', {}, 'WhatsApp'), h('dd', {}, t('pt.add.waText'))) : null),
    c.doctors.length ? h('section', { class: 'pt-sec' }, h('h2', {}, t('pt.add.doctors')),
      h('ul', { class: 'drs' }, c.doctors.map((d) => h('li', {}, avatar(d.name, 'sm'),
        h('span', {}, h('b', {}, L(d.name)), h('span', {}, d.area ? t(`pl.area.${d.area}`) : L(d.spec))))))) : null,
    have.length ? h('p', { class: 'note' }, icon('check'), t('pt.add.have', { n: have.length })) : null,
    h('section', { class: 'pt-sec' }, h('h2', {}, t('pt.req.form')),
      h('form', { class: 'form card', onsubmit: submit, novalidate: true },
        field(t('pt.req.who'), input('r-name', { required: true, maxlength: 80, autocomplete: 'name' }), t('pt.req.whoH')),
        c.areas.length > 1 ? field(t('pt.req.area'), select('r-area', [['', t('pt.req.areaAny')], ...c.areas.map((a): [string, string] => [a, t(`pl.area.${a}`)])])) : null,
        c.doctors.length > 1 ? field(t('pt.req.doctor'), select('r-doc', [['', t('pt.req.anyDoctor')], ...c.doctors.map((d): [string, string] => [d.id, [L(d.name), d.area ? t(`pl.area.${d.area}`) : L(d.spec)].filter(Boolean).join(', ')])]), t('pt.req.doctorH')) : null,
        field(t('pt.req.text'), textarea('r-text', { required: true, rows: 4, maxlength: 2000, placeholder: t('pt.req.textPh') })),
        h('p', { class: 'privacy' }, icon('lock'), t('pt.req.privacy', { phone: fmtPhone(ph) })),
        errBox('r-err'),
        h('button', { class: 'btn btn-primary btn-lg', type: 'submit', id: 'r-submit' }, icon('send'), t('pt.req.send')))));
}

// ---------- экран ----------
export function addView(sub: string, arg: string) {
  if (sub === 'code') return codeView();
  if (sub === 'find') return findView();
  if (sub === 'c') return clinicView(arg);
  const empty = !people().length;
  return h('div', { class: 'pt-page pt-add' },
    empty ? null : back('#/'),
    h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, t('pt.add.title')), h('p', { class: 'pt-sub' }, t('pt.add.lead'))),
    ways(),
    h('p', { class: 'note' }, icon('chat'), t('pt.empty.invite')),
    requestsList(phone(), {}));
}
/** Ссылка-приглашение: код уже в поле, остаётся нажать «Добавить» */
export function prefillCode(code: string) { drafts.set('a-code', code); focusSoon('a-submit'); }
