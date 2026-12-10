// Данные клиники, вшитые в офлайн-файл страницей «Для клиник» (clinics.html).
// Хранятся в <meta name="tish-clinic" content="{JSON}"> — это данные, не код: CSP не мешает,
// сборщик тег не трогает, а клиника получает готовый файл без сервера.
export interface Clinic {
  name: string;
  contact?: string;
  /** логотип как data:image/... (PNG, JPEG, WebP или SVG до ~150 КБ) */
  logo?: string;
}

const META = 'tish-clinic';

export function readClinic(): Clinic | null {
  try {
    const raw = document.querySelector<HTMLMetaElement>(`meta[name="${META}"]`)?.content?.trim();
    if (!raw) return null;
    const c = JSON.parse(raw) as Clinic;
    if (!c || typeof c.name !== 'string' || !c.name.trim()) return null;
    c.name = c.name.slice(0, 60);
    if (typeof c.contact !== 'string') delete c.contact; else c.contact = c.contact.slice(0, 60);
    if (c.logo && !/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(c.logo)) delete c.logo;
    return c;
  } catch {
    return null;
  }
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Вставить данные клиники в HTML офлайн-файла */
export function injectClinic(html: string, c: Clinic): string {
  // литерал: в шаблонной строке «\s» теряет обратную косую черту
  const re = /<meta name="tish-clinic" content="[^"]*"[^>]*>/;
  if (!re.test(html)) throw new Error('clinic tag not found');
  return html.replace(re, () => `<meta name="${META}" content="${attr(JSON.stringify(c))}">`);
}
