// «Документы»: всё, что врач написал человеку, — заключения и рекомендации после приёма, — плюс
// карточка пациента и снимок. Каждый документ можно открыть, распечатать или сохранить файлом.
// Файлы собираются здесь же, в браузере: никуда не отправляются.
import { t } from '../shared/i18n';
import { $, day, h, when } from '../platform/dom';
import { icon } from '../platform/icons';
import { dx as dxName, status, symptom, toothName, urgency } from '../platform/labels';
import { DEMO_STUDY, fmtPhone, localDate, normCode, type Actor, type Msg } from '../platform/store';
import { afterCard, dxCard, preview, type AfterMsg, type DxMsg } from '../platform/thread';
import { L, download, openDialog } from '../platform/ui';
import { doctorLine, place, store } from './ctx';

const isDx = (m: Msg): m is DxMsg => m.kind === 'diagnosis';
const isAfter = (m: Msg): m is AfterMsg => m.kind === 'aftercare';

/** Код карточки на экране — не целиком: экран могут видеть рядом */
export const maskedCode = (code: string) => { const n = normCode(code) ?? ''; return `JV-${n.slice(0, 4)}-••••`; };

/** Шапка документа: кто, где, когда — и в файле, и на печати */
function head(a: Actor, title: string, at?: number) {
  const { p, c, d } = store.patientMe(a);
  return [
    title,
    `${t('pt.profile.name')}: ${L(p.name)}`,
    `${t('pt.clinic.title')}: ${[L(c.name), place(c)].filter(Boolean).join(', ')}, ${fmtPhone(c.phone)}`,
    d ? `${t('pt.doc.title')}: ${doctorLine(d)}` : '',
    at ? `${t('pt.docs.date')}: ${when(at)}` : '',
  ].filter(Boolean);
}
const dxText = (m: DxMsg) => [
  `${t('pl.dxWord')}: ${dxName(m.dx)}`,
  m.teeth.length ? `${t('pt.docs.teeth')}: ${m.teeth.map(toothName).join('; ')}` : '',
  `${t('pt.docs.urgency')}: ${urgency(m.urgency)}`,
  m.plan ? `${t('pl.plan')}: ${L(m.plan)}` : '',
].filter(Boolean);
const afterText = (m: AfterMsg) => [
  m.done ? `${t('pl.after.done')}: ${L(m.done)}` : '',
  m.recs ? `${t('pl.after.recs')}: ${L(m.recs)}` : '',
  m.next ? t('pl.after.next', { d: day(m.next) }) : '',
].filter(Boolean);
const FOOT = () => t('pt.docs.foot');
const save = (name: string, lines: string[]) => download(`${name}-${localDate(Date.now())}.txt`, `﻿${[...lines, '', FOOT()].join('\r\n')}`);

/**
 * Печать одного документа: на время печати страница показывает только его. Окно с документом
 * закрывается — иначе браузер печатает поверх.
 */
function printDoc(title: string, body: Node[]) {
  document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach((x) => x.close());
  $('print')?.remove();
  const box = h('div', { id: 'print', class: 'print' }, h('p', { class: 'print-brand' }, 'Jawview'), h('h1', {}, title), ...body, h('p', { class: 'print-foot' }, FOOT()));
  document.body.append(box);
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); box.remove(); removeEventListener('afterprint', done); };
  addEventListener('afterprint', done);
  print();
  // браузеры без afterprint (и тесты): убрать чуть позже
  setTimeout(() => { if (box.isConnected && !matchMedia('print').matches) done(); }, 1500);
}

function openDoc(a: Actor, o: { title: string; k: string; card: () => Node; lines: () => string[]; file: string; at?: number }) {
  openDialog({
    title: o.title, cls: 'doc-dlg',
    body: (close) => {
      const meta = head(a, o.title, o.at).slice(1);
      return [
        h('dl', { class: 'doc-meta' }, meta.map((x) => { const i = x.indexOf(': '); return h('div', {}, h('dt', {}, x.slice(0, i)), h('dd', {}, x.slice(i + 2))); })),
        o.card(),
        h('div', { class: 'dlg-acts' },
          h('button', { type: 'button', class: 'btn btn-quiet', 'data-k': `dl-${o.k}`, onclick: () => save(o.file, [...head(a, o.title, o.at), '', ...o.lines()]) }, icon('download'), t('pt.docs.save')),
          h('button', { type: 'button', class: 'btn btn-primary', 'data-k': `pr-${o.k}`, onclick: () => { close(); printDoc(o.title, [h('dl', { class: 'doc-meta' }, meta.map((x) => { const i = x.indexOf(': '); return h('div', {}, h('dt', {}, x.slice(0, i)), h('dd', {}, x.slice(i + 2))); })), o.card()]); } }, icon('print'), t('pt.docs.print'))),
      ];
    },
  });
}

/** Мои данные одним файлом: кто я, клиника, врач, вся переписка — человеку на руки */
export function exportData(a: Actor) {
  const { p, c, d } = store.patientMe(a);
  const line = (m: Msg) => {
    const who = m.from === 'patient' ? t('pl.you') : L(store.person(a, m.by)?.name ?? t('pl.doctorWord'));
    const hd = `${when(m.at)}, ${who}: `;
    switch (m.kind) {
      case 'text': return hd + L(m.text);
      case 'marks': return hd + m.marks.map((k) => `${toothName(k.fdi)}: ${status(k.status)}${k.sym.length ? ` (${k.sym.map(symptom).join(', ')})` : ''}${k.text ? ` «${L(k.text)}»` : ''}`).join('; ');
      case 'diagnosis': return hd + dxText(m).join('. ');
      case 'visit': return hd + preview(m, 'patient') + (m.note ? `. ${t('pl.visit.reason')} ${m.note}` : '');
      case 'aftercare': return hd + `${t('pl.after.title')}. ${afterText(m).join('. ')}`;
      case 'event': return `${when(m.at)}: ${t(m.event === 'referred' ? 'pl.ev.ref' : 'pl.ev.toYou', { name: L(store.person(a, m.to)?.name ?? '') })}`;
    }
  };
  const text = [
    t('pt.export.title'), t('pt.export.made', { d: when(Date.now()) }), '',
    `${t('pt.profile.name')}: ${L(p.name)}`, `${t('pt.profile.phone')}: ${fmtPhone(p.phone)}`,
    `${t('pt.clinic.title')}: ${[L(c.name), L(c.city), L(c.address)].filter(Boolean).join(', ')}, ${fmtPhone(c.phone)}`,
    d ? `${t('pt.doc.title')}: ${doctorLine(d)}` : '',
    `${t('pt.profile.scan')}: ${day(p.scanDate)}`, '',
    t('pt.export.chat'), ...store.thread(a, p.id).map(line), '',
    t('pt.export.foot'),
  ].join('\r\n');
  download(`jawview-${localDate(Date.now())}.txt`, `﻿${text}`);
}

export function docsView(a: Actor) {
  const { p, c } = store.patientMe(a);
  const th = store.thread(a, p.id);
  const items: { at: number; node: Node }[] = [];
  const row = (k: string, ic: Parameters<typeof icon>[0], title: string, sub: string, onOpen: () => void, extra?: string) => h('li', {},
    h('button', { type: 'button', class: 'doc', 'data-k': `doc-${k}`, onclick: onOpen },
      h('span', { class: `doc-ic${extra ? ` ${extra}` : ''}` }, icon(ic)),
      h('span', { class: 'doc-b' }, h('span', { class: 'doc-t' }, title), h('span', { class: 'doc-s' }, sub)),
      icon('next', 'doc-go')));
  for (const m of th.filter(isAfter)) {
    items.push({
      at: m.at, node: row(`a-${m.id}`, 'check', t('pt.docs.after'), when(m.at), () => openDoc(a, {
        k: m.id, title: t('pt.docs.after'), at: m.at, file: 'jawview-recommendations', card: () => afterCard(m, { title: t('pl.after.title') }), lines: () => afterText(m),
      }), 'after'),
    });
  }
  for (const m of th.filter(isDx)) {
    items.push({
      at: m.at, node: row(`d-${m.id}`, 'shield', t('pt.docs.dx', { dx: dxName(m.dx) }), when(m.at), () => openDoc(a, {
        k: m.id, title: t('pt.docs.dxTitle'), at: m.at, file: 'jawview-conclusion', card: () => dxCard(m), lines: () => dxText(m),
      }), 'dx'),
    });
  }
  items.sort((x, y) => y.at - x.at);
  const demo = p.studyUid === DEMO_STUDY;
  const cardLines = () => [
    `${t('pt.profile.code')}: ${maskedCode(p.code)}`,
    `${t('pt.profile.phone')}: ${fmtPhone(p.phone)}`,
    `${t('pt.profile.scan')}: ${day(p.scanDate)}`,
  ];
  return h('div', { class: 'pt-page pt-docs' },
    h('header', { class: 'pt-hero' }, h('h1', { tabindex: -1 }, t('pt.docs.title')), h('p', { class: 'pt-sub' }, t('pt.docs.lead'))),
    section2(t('pt.docs.fromDoc'), items.length ? h('ul', { class: 'docs' }, items.map((x) => x.node))
      : h('p', { class: 'muted docs-none' }, t('pt.docs.none'))),
    section2(t('pt.docs.mine'), h('ul', { class: 'docs' },
      row('card', 'key', t('pt.docs.card'), `${maskedCode(p.code)}, ${L(c.name)}`, () => openDoc(a, {
        k: 'card', title: t('pt.docs.card'), file: 'jawview-card',
        card: () => h('dl', { class: 'card kvs' }, cardLines().map((x) => { const i = x.indexOf(': '); return h('div', { class: 'kv' }, h('dt', {}, x.slice(0, i)), h('dd', {}, x.slice(i + 2))); })),
        lines: cardLines,
      })),
      h('li', {}, h('a', { class: 'doc', href: demo ? './viewer.html?demo=2' : './viewer.html', target: '_blank', rel: 'noopener', 'data-k': 'doc-scan' },
        h('span', { class: 'doc-ic' }, icon('scan')),
        h('span', { class: 'doc-b' }, h('span', { class: 'doc-t' }, t('pt.scan.date', { d: day(p.scanDate) })), h('span', { class: 'doc-s' }, t('pt.docs.scanSub'))),
        icon('next', 'doc-go'))),
      row('all', 'download', t('pt.docs.all'), t('pt.docs.allSub'), () => exportData(a)))),
    h('p', { class: 'privacy' }, icon('lock'), t('pt.docs.private')));
}
const section2 = (title: string, body: Node) => h('section', { class: 'pt-sec' }, h('h2', {}, title), body);
