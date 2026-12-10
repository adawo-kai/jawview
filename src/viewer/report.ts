// Отчёт для врача: печатается или сохраняется в PDF средствами браузера.
import type { Viewer } from './core';
import { t, lang } from '../shared/i18n';
import type { Clinic } from '../shared/clinic';
import { archSvg } from './archchart';

// «Первый моляр, внизу справа»: пациенту понятнее, чем номер
const toothName = (fdi: number) => { const k = t(`fdiN.${fdi % 10}`); return `${k.charAt(0).toUpperCase()}${k.slice(1)}, ${t(`tn.where.${Math.floor(fdi / 10)}`)}`; };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
// дата из файла снимка (DICOM DA, ГГГГММДД) — это чужой текст: экранируем, как и всё остальное из файла
const fmtDate = (d?: string) => esc(d && d.length === 8 ? `${d.slice(6, 8)}.${d.slice(4, 6)}.${d.slice(0, 4)}` : d ?? '—');

export function buildReport(
  v: Viewer,
  shots: { axial: string; coronal: string; sagittal: string; d3: string | null; pano: string | null },
  includeName: boolean,
  clinic: Clinic | null = null,
  seen: Map<number, string[]> = new Map(),
  absent: Set<number> = new Set(),
): string {
  const vol = v.vol!;
  const m = vol.meta;
  const today = new Date().toLocaleDateString(lang() === 'en' ? 'en-GB' : 'ru-RU');
  // отметка «этот зуб такой-то» без статуса и текста врачу не нужна
  const notes = [...v.notes.values()].filter((n) => !(n.status === 'note' && !n.text.trim() && !n.sym?.length)).sort((a, b) => a.fdi - b.fdi);
  const questions = notes.filter((n) => n.status === 'question' || n.status === 'pain');
  const others = notes.filter((n) => !(n.status === 'question' || n.status === 'pain'));

  const measures = v.measurements.map((mm, i) => {
    let val: string;
    if (mm.type === 'ruler') val = `${Math.hypot(mm.pts[1][0] - mm.pts[0][0], mm.pts[1][1] - mm.pts[0][1]).toFixed(1)} ${t('mm')}`;
    else {
      const a = Math.atan2(mm.pts[0][1] - mm.pts[1][1], mm.pts[0][0] - mm.pts[1][0]);
      const b = Math.atan2(mm.pts[2][1] - mm.pts[1][1], mm.pts[2][0] - mm.pts[1][0]);
      let d = Math.abs(((a - b) * 180) / Math.PI);
      if (d > 180) d = 360 - d;
      val = `${d.toFixed(1)}°`;
    }
    return `<tr><td>${i + 1}</td><td>${t(mm.type === 'ruler' ? 'tool.ruler' : 'tool.angle')}</td><td>${t(`plane.${mm.plane}`)}, ${t('slice')} ${mm.slice + 1}</td><td class="num">${val}</td></tr>`;
  }).join('');

  const noteRow = (n: (typeof notes)[number]) =>
    `<li><b>${n.fdi}</b><span class="st st-${esc(n.status)}">${esc(t(`ts.${n.status}`))}</span><p><span class="r-tn">${esc(toothName(n.fdi))}</span>${absent.has(n.fdi) ? ` (${t('w.absentCap')})` : ''}${n.sym?.length ? ` — ${esc(n.sym.map((k) => t(`sym.${k}`)).join(', '))}` : ''}${n.text.trim() ? ` — ${esc(n.text.trim())}` : ''}${seen.get(n.fdi)?.length ? `<small class="r-seen">${t('report.seen')}: ${seen.get(n.fdi)!.map((k) => t(`f.${k}.s`)).join(', ')}</small>` : ''}</p></li>`;

  // зубная формула картинкой: верхняя дуга передними вниз, нижняя — передними вверх, цвет — отметка
  const status = (fdi: number) => notes.find((x) => x.fdi === fdi)?.status;
  const sides = { r: t('report.right'), f: '', l: t('report.left') };
  const arches = `<div class="r-arches">
      <figure>${archSvg({ upper: true, mode: 'static', numbers: true, status, sides })}<figcaption>${t('report.upperJaw')}</figcaption></figure>
      <figure>${archSvg({ upper: false, mode: 'static', numbers: true, flip: true, status })}<figcaption>${t('report.lowerJaw')}</figcaption></figure>
    </div>`;
  const used = ['pain', 'question', 'treated', 'planned', 'missing', 'note'].filter((k) => notes.some((n) => n.status === k));
  const legend = used.length ? `<ul class="r-legend">${used.map((k) => `<li><i class="st-${k}"></i>${t(`ts.${k}`)}</li>`).join('')}</ul>` : '';

  return `
  <header class="r-head">
    <div class="r-brand"><span class="wordmark" role="img" aria-label="Jawview"><span aria-hidden="true">Ja<b>w</b>iew</span></span></div>
    ${clinic ? `<div class="r-clinic">${clinic.logo ? `<img src="${clinic.logo}" alt=""/>` : ''}<div><b>${esc(clinic.name)}</b>${clinic.contact ? `<span>${esc(clinic.contact)}</span>` : ''}</div></div>` : ''}
    <div class="r-title">
      <h1 id="repTitle">${t('report.title')}</h1>
      <p>${t('report.made')} ${today}</p>
      <p class="r-for">${t('report.for')}</p>
    </div>
  </header>
  <section class="r-meta">
    <dl>
      ${m.synthetic ? `<dt>${t('meta.source')}</dt><dd>${t('demo.source')}</dd>` : ''}${m.sample ? `<dt>${t('meta.source')}</dt><dd>STS-3D-Tooth (Wang et al., Scientific Data, 2025), CC BY 4.0</dd>` : ''}
      ${!m.synthetic && !m.sample ? `<dt>${t('meta.patient')}</dt><dd>${includeName && m.patientName ? esc(m.patientName) : '____________________'}</dd>` : ''}
      ${!m.synthetic && !m.sample && includeName && m.birthDate ? `<dt>${t('meta.birth')}</dt><dd>${fmtDate(m.birthDate)}</dd>` : ''}
      ${!m.synthetic && !m.sample ? `<dt>${t('meta.date')}</dt><dd>${fmtDate(m.studyDate)}</dd>` : ''}
      ${!m.synthetic && !m.sample && (m.manufacturer || m.model) ? `<dt>${t('meta.device')}</dt><dd>${esc([m.manufacturer, m.model].filter(Boolean).join(' '))}</dd>` : ''}
      <dt>${t('meta.voxel')}</dt><dd>${vol.spacing.map((s) => s.toFixed(2)).join(' × ')} ${t('mm')}</dd>
    </dl>
  </section>
  <section class="r-images">
    <figure><img src="${shots.axial}" alt=""/><figcaption>${t('plane.axial')}</figcaption></figure>
    <figure><img src="${shots.coronal}" alt=""/><figcaption>${t('plane.coronal')}</figcaption></figure>
    <figure><img src="${shots.sagittal}" alt=""/><figcaption>${t('plane.sagittal')}</figcaption></figure>
    ${shots.d3 ? `<figure class="r-3d"><img src="${shots.d3}" alt=""/><figcaption>3D</figcaption></figure>` : ''}
    ${shots.pano ? `<figure class="r-pano"><img src="${shots.pano}" alt=""/><figcaption>${t('layout.pano')}</figcaption></figure>` : ''}
  </section>
  ${questions.length ? `<section class="r-block"><h2>${t('report.questions')}</h2><ul class="r-notes">${questions.map(noteRow).join('')}</ul></section>` : ''}
  <section class="r-block">
    <h2>${t('report.chart')}</h2>
    <div class="r-chartrow">${arches}${legend}</div>
    ${others.length ? `<ul class="r-notes">${others.map(noteRow).join('')}</ul>` : notes.length ? '' : `<p class="r-empty">${t('report.noNotes')}</p>`}
  </section>
  ${measures ? `<section class="r-block"><h2>${t('side.measure')}</h2><table class="r-table"><tbody>${measures}</tbody></table></section>` : ''}
  <section class="r-block r-doctor">
    <h2>${t('report.doctor')}</h2>
    <div class="r-lines"><span></span><span></span><span></span><span></span></div>
  </section>
  <footer class="r-foot">${t('report.disclaimer')}</footer>`;
}
